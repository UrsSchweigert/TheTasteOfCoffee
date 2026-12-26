// Curated coffee entries, makers and trusted contributors' submissions (ADR 0060, ADR 0069; docs/05-system-design.md, Data model). The only
// module that builds the keys of `CURATED_MAKERS`, `CURATED_ENTRIES` and
// `CONTRIBUTION#` and the only one (with `repository.ts` for the read side of
// the bean item) that writes the bean's `curated` group. It shares nothing with
// the CoffeeDB store and reads nothing from the bean's `open_food_facts` group
// or from CoffeeDB data to build an entry (ADR 0061; proposal, Licences): an
// entry is made of what an admin typed and ids, and of nothing else.
//
// What is stored, and where:
// - a maker: `CURATED_MAKERS` / `<makerId>` (`name`, `updatedAt`);
// - an entry (the draft and the revision counter): `CURATED_ENTRIES` / `<beanId>`
//   (`makerId`, `name`, `vocabularyVersion`, `attributes`, `barcode`, `imageId`,
//   `revision`, `publishedRevision` while published, `updatedAt`);
// - the published group on the bean: `BEAN#<beanId>` / `META`, attribute
//   `curated` (`name`, `makerId`, `maker`, `imageId`, `revision`), next to
//   `operatorAttributes`, which publishing fills from the draft's properties;
// - a submission: `CONTRIBUTION#<id>` / `META` (state, contributor code, the
//   typed text, the picks, the photo ids; `gsi1` by state, oldest first) and
//   one `CONTRIBUTION#<id>` / `PHOTO#<photoId>` item per stored photo.
//   no app route writes submissions yet (newContributionItems builds the items; the
//   tests seed with it); the operator's routes read and decide them.
// None of these holds a user id. A published entry stays when its contributor
// deletes the account (ADR 0069 point 8).
//
// The revision (ADR 0069 points 1 and 7). One counter per entry, `revision`,
// raised by one by every write of the entry: a save, a publish, an unpublish,
// and a rename of its maker while it is published. It never goes down. Every
// write is conditional on the revision it read, so a stale write is refused (a
// second admin, or a retry after a lost answer). `publishedRevision` is the
// revision that was published; `Bean.curated.revision` and the shelf entry's
// `curated_revision` carry it.
//
// A write is a plan: the items of ONE TransactWriteItems, built from what was
// read, each conditional on what it read, plus a fingerprint of those versions.
// The admin write repository adds the confirmation and the audit record to the
// same transaction (all or nothing). A plan never writes by itself; `commit`
// is for the standalone use (tests, tooling).
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { z } from 'zod';
import { BarcodeSchema, CuratedAttributesSchema, IdSchema, VocabularyVersionSchema } from '../generated/admin.ts';
import type { AdminContribution, AdminCuratedEntry, AdminCuratedMaker, CuratedAttributes, Effect } from '../generated/admin.ts';
import type { AuditDecision } from '../generated/audit.ts';
import { newUlid } from '../ids/ulid.ts';
import { conformsToVocabulary } from '../vocabulary/check.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError, InvalidCursorError, InvalidValuesError } from './errors.ts';
import { CuratedTextError, curatedMakerName, curatedName } from './curated-text.ts';
import {
  PREFIX,
  adminCoffeeKey,
  barcodeKey,
  beanMetaKey,
  canonicalBarcode,
  contributionKey,
  contributionPartition,
  contributionPhotoIndexKey,
  contributionPhotoKey,
  contributionIndexKey,
  contributionQueuePartition,
  curatedEntryKey,
  curatedMakerKey,
  parseContributionPk,
  parseReviewQueueSortKey,
  photoLookupPartition,
  utcOf,
} from './keys.ts';
import type { ContributionStateKey, Key } from './keys.ts';
import { BeanItem, beanOf, ITEM_TYPE } from './repository.ts';
import type { BeanRecord } from './repository.ts';

type Item = Record<string, unknown>;

/** The highest revision (contract `Revision`). A write that would pass it is refused as invalid. */
export const MAX_REVISION = 1000000;
/** A published maker is renamed in one transaction: its published entries (two items each) must fit with the confirmation and the audit record. */
export const MAX_PUBLISHED_PER_MAKER_RENAME = 40;
/** A decided submission's record expires this long after the decision (ADR 0069 point 8). */
export const DECIDED_CONTRIBUTION_TTL_SECONDS = 90 * 24 * 60 * 60;
/** DynamoDB's limit of one TransactWriteItems, less the confirmation's Delete and the audit record's items. */
const MAX_PLAN_ITEMS = 90;
const MAX_PAGE = 100;

// ---- stored shapes ----

const MakerItem = z.object({ pk: z.string(), sk: z.string(), makerId: IdSchema, name: z.string(), updatedAt: z.string() });
const EntryItem = z.object({
  pk: z.string(),
  sk: z.string(),
  beanId: IdSchema,
  makerId: IdSchema,
  name: z.string(),
  vocabularyVersion: VocabularyVersionSchema,
  attributes: CuratedAttributesSchema,
  barcode: BarcodeSchema.optional(),
  imageId: IdSchema.optional(),
  revision: z.number().int().min(1).max(MAX_REVISION),
  publishedRevision: z.number().int().min(1).max(MAX_REVISION).optional(),
  updatedAt: z.string(),
});
const ContributionItem = z.object({
  pk: z.string(),
  sk: z.string(),
  contributionId: IdSchema,
  state: z.enum(['pending', 'accepted', 'rejected']),
  createdAt: z.string(),
  contributorCode: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{10}$/),
  beanId: IdSchema.optional(),
  barcode: BarcodeSchema.optional(),
  name: z.string().optional(),
  maker: z.string().optional(),
  makerId: IdSchema.optional(),
  vocabularyVersion: VocabularyVersionSchema,
  attributes: CuratedAttributesSchema,
  photoIds: z.array(IdSchema).max(3),
});
const PhotoPointer = z.object({ pk: z.string(), sk: z.string(), photoId: IdSchema });

export interface MakerRecord {
  readonly makerId: string;
  readonly name: string;
  readonly updatedAt: string;
}

export interface EntryRecord {
  readonly beanId: string;
  readonly makerId: string;
  readonly name: string;
  readonly vocabularyVersion: number;
  readonly attributes: CuratedAttributes;
  readonly barcode?: string;
  readonly imageId?: string;
  readonly revision: number;
  readonly publishedRevision?: number;
  readonly updatedAt: string;
}

export interface ContributionRecord {
  readonly contributionId: string;
  readonly state: ContributionStateKey;
  readonly createdAt: string;
  readonly contributorCode: string;
  readonly beanId?: string;
  readonly barcode?: string;
  readonly name?: string;
  readonly maker?: string;
  readonly makerId?: string;
  readonly vocabularyVersion: number;
  readonly attributes: CuratedAttributes;
  readonly photoIds: readonly string[];
}

export interface CuratedPage<T> {
  readonly items: readonly T[];
  readonly nextCursor?: string;
}

/** What the write that applies a plan records in the audit log: ids only. */
export interface AuditPlan {
  readonly decision: AuditDecision;
  readonly subject: { readonly kind: 'bean' | 'curated_maker' | 'contribution' | 'user' | 'editorial_list'; readonly id: string };
}

export type Plan =
  | {
      readonly kind: 'ok';
      /** The items of one transaction, each conditional on the state that was read. */
      readonly items: readonly Item[];
      /** The versions the plan was built from, as text. A confirmation holds it; an apply that finds another is refused. */
      readonly fingerprint: string;
      readonly effect: Effect;
      /** The id of the bean or maker the write creates. */
      readonly createdId?: string;
      readonly audit: AuditPlan;
      /** A promoted photo to copy to `catalogue/` before the items are written; the entry names `imageId`. */
      readonly pictureCopy?: { readonly sourcePhotoId: string; readonly imageId: string; readonly jpeg: Uint8Array };
      /** Photos of a submission this write decides: their S3 objects are deleted after the transaction (ADR 0069 point 8). */
      readonly deletePhotoIds: readonly string[];
    }
  | { readonly kind: 'not_found' }
  /** The input cannot be valid (a text the rule refuses, a change that changes nothing, a revision out of range). API: 400. */
  | { readonly kind: 'invalid' }
  /** The stored state says no (stale revision, a barcode another bean has, a catalogue-coffee bean, a decided submission). API: 409. */
  | { readonly kind: 'refused' };

/** A plan that stops before any write: the input or the stored state says no. */
type Refusal = Exclude<Plan, { readonly kind: 'ok' }>;

function isRefusal(value: object): value is Refusal {
  return 'kind' in value;
}

/** What an entry save learns about the bean the draft is for (a new one or an existing one): its items, its versions, its entry. */
interface EntryTarget {
  readonly beanId: string;
  readonly createdId: string | undefined;
  readonly existingEntry: EntryRecord | undefined;
  readonly beanBarcode: string | undefined;
  readonly items: readonly Item[];
  readonly versions: readonly string[];
}

export interface EntrySaveInput {
  readonly beanId?: string | undefined;
  readonly barcode?: string | undefined;
  readonly makerId: string;
  readonly name: string;
  readonly vocabularyVersion: number;
  readonly attributes: CuratedAttributes;
  /** Only `true` removes the draft's picture. */
  readonly removePicture?: boolean | undefined;
  /**
   * A new picture: an id from `mintImageId`, never the draft's current one. A picture is never replaced under its id, so a cache
   * never shows an old one (ADR 0069 point 6); the promoted photo is copied under this id before the entry names it.
   */
  readonly imageId?: string | undefined;
  readonly contributionId?: string | undefined;
  /** The photo of `contributionId` the save promotes: it must be one of that submission's photos, and still be when the write applies. */
  readonly promotedPhotoId?: string | undefined;
  readonly expectedRevision?: number | undefined;
}

export interface MakerSaveInput {
  readonly makerId?: string | undefined;
  readonly name: string;
}

export interface PublicationInput {
  readonly beanId: string;
  readonly publish: boolean;
  readonly expectedRevision: number;
}

export interface CuratedStoreOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  readonly now?: () => Date;
}

/** True when a write failed because a condition did not hold (or a concurrent transaction met it). */
export function isCancelledByCondition(error: unknown): boolean {
  if (error instanceof ConditionalCheckFailedException) return true;
  return error instanceof TransactionCanceledException && (error.CancellationReasons ?? []).some((reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict');
}

/** The stored entry of a `CURATED_ENTRIES` item, or CorruptItemError. */
export function curatedEntryOf(item: Item, beanId: string): EntryRecord {
  const parsed = EntryItem.safeParse(item);
  if (!parsed.success || parsed.data.pk !== curatedEntryKey(beanId).pk || parsed.data.sk !== beanId) throw new CorruptItemError('stored curated entry is invalid');
  return entryRecordOf(parsed.data);
}

/** The id and name of a `CURATED_MAKERS` item, or CorruptItemError. */
export function curatedMakerOf(item: Item): { readonly makerId: string; readonly name: string } {
  const parsed = MakerItem.safeParse(item);
  if (!parsed.success || parsed.data.sk !== parsed.data.makerId) throw new CorruptItemError('stored maker is invalid');
  return { makerId: parsed.data.makerId, name: parsed.data.name };
}

/** An entry as the operator's routes answer it. */
export function adminEntryOf(entry: EntryRecord): AdminCuratedEntry {
  return {
    bean_id: entry.beanId,
    maker_id: entry.makerId,
    name: entry.name,
    revision: entry.revision,
    ...(entry.publishedRevision === undefined ? {} : { published_revision: entry.publishedRevision }),
    vocabulary_version: entry.vocabularyVersion,
    attributes: entry.attributes,
    ...(entry.barcode === undefined ? {} : { barcode: entry.barcode }),
    ...(entry.imageId === undefined ? {} : { image_id: entry.imageId }),
    updated_at: entry.updatedAt,
  };
}

function entryRecordOf(stored: z.infer<typeof EntryItem>): EntryRecord {
  return {
    beanId: stored.beanId,
    makerId: stored.makerId,
    name: stored.name,
    vocabularyVersion: stored.vocabularyVersion,
    attributes: stored.attributes,
    ...(stored.barcode === undefined ? {} : { barcode: stored.barcode }),
    ...(stored.imageId === undefined ? {} : { imageId: stored.imageId }),
    revision: stored.revision,
    ...(stored.publishedRevision === undefined ? {} : { publishedRevision: stored.publishedRevision }),
    updatedAt: stored.updatedAt,
  };
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A to Z by the locale-independent normalised name, then by id: the order of the admin lists and of the app's browse lists. */
export function byName<T extends { readonly name: string }>(idOf: (item: T) => string): (a: T, b: T) => number {
  const key = (name: string): string => name.normalize('NFC').toLocaleLowerCase('en');
  return (a, b) => {
    const left = key(a.name);
    const right = key(b.name);
    if (left !== right) return left < right ? -1 : 1;
    const x = idOf(a);
    const y = idOf(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
}

/** The page after `cursor` (a cursor holds the id of the last item of the previous page). */
function pageOf<T>(sorted: readonly T[], idOf: (item: T) => string, options: { readonly limit: number; readonly cursor?: string | undefined }): CuratedPage<T> {
  let start = 0;
  if (options.cursor !== undefined) {
    const after = decodeCursor(options.cursor, (value) => IdSchema.safeParse(value).success);
    const at = sorted.findIndex((item) => idOf(item) === after);
    // A cursor whose item is gone (deleted since, or never listed) is not one this list issued.
    if (at < 0) throw new InvalidCursorError('invalid cursor');
    start = at + 1;
  }
  const limit = Math.min(Math.max(options.limit, 1), MAX_PAGE);
  const items = sorted.slice(start, start + limit);
  const last = items.at(-1);
  return start + limit < sorted.length && last !== undefined ? { items, nextCursor: encodeCursor(idOf(last)) } : { items };
}

export class CuratedStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: CuratedStoreOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  // ---- reads (all strongly consistent: an admin reads what was just written) ----

  async #get(key: Key): Promise<Item | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return result.Item;
  }

  async #queryAll(input: Omit<QueryCommandInput, 'TableName'>): Promise<Item[]> {
    const items: Item[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const result = await this.#client.send(new QueryCommand({ ...input, TableName: this.#table, ...(start === undefined ? {} : { ExclusiveStartKey: start }) }));
      items.push(...(result.Items ?? []));
      start = result.LastEvaluatedKey;
    } while (start !== undefined);
    return items;
  }

  #decode<T extends { pk: string; sk: string }>(schema: z.ZodType<T>, item: Item, key: Key, what: string): T {
    const parsed = schema.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk || parsed.data.sk !== key.sk) throw new CorruptItemError(`stored ${what} is invalid`);
    return parsed.data;
  }

  public async getMaker(makerId: string): Promise<MakerRecord | undefined> {
    const key = curatedMakerKey(makerId);
    const item = await this.#get(key);
    if (item === undefined) return undefined;
    const stored = this.#decode(MakerItem, item, key, 'maker');
    return { makerId: stored.makerId, name: stored.name, updatedAt: stored.updatedAt };
  }

  public async getEntry(beanId: string): Promise<EntryRecord | undefined> {
    const key = curatedEntryKey(beanId);
    const item = await this.#get(key);
    return item === undefined ? undefined : entryRecordOf(this.#decode(EntryItem, item, key, 'curated entry'));
  }

  /** Every entry (the partition is small: the owner's 30 to 50 coffees). */
  public async listAllEntries(): Promise<EntryRecord[]> {
    const items = await this.#queryAll({ KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': PREFIX.curatedEntries }, ConsistentRead: true });
    return items.map((item) => entryRecordOf(this.#decode(EntryItem, item, { pk: PREFIX.curatedEntries, sk: textOf(item.sk) }, 'curated entry')));
  }

  public async listAllMakers(): Promise<MakerRecord[]> {
    const items = await this.#queryAll({ KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': PREFIX.curatedMakers }, ConsistentRead: true });
    return items.map((item) => {
      const stored = this.#decode(MakerItem, item, { pk: PREFIX.curatedMakers, sk: textOf(item.sk) }, 'maker');
      return { makerId: stored.makerId, name: stored.name, updatedAt: stored.updatedAt };
    });
  }

  /** Makers A to Z with their entry numbers (`GET /admin/curated_makers`). */
  public async listMakers(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<CuratedPage<AdminCuratedMaker>> {
    const [makers, entries] = await Promise.all([this.listAllMakers(), this.listAllEntries()]);
    const rows: AdminCuratedMaker[] = makers.map((maker) => {
      const own = entries.filter((entry) => entry.makerId === maker.makerId);
      return { maker_id: maker.makerId, name: maker.name, entries: own.length, published: own.filter((entry) => entry.publishedRevision !== undefined).length };
    });
    return pageOf(rows.sort(byName((row) => row.maker_id)), (row) => row.maker_id, options);
  }

  /** Entries A to Z by name, optionally of one maker (`GET /admin/curated_entries`). */
  public async listEntries(options: { readonly limit: number; readonly cursor?: string | undefined; readonly makerId?: string | undefined }): Promise<CuratedPage<AdminCuratedEntry>> {
    const entries = (await this.listAllEntries()).filter((entry) => options.makerId === undefined || entry.makerId === options.makerId);
    const rows = entries.map(adminEntryOf);
    return pageOf(rows.sort(byName((row) => row.bean_id)), (row) => row.bean_id, options);
  }

  /** The bean as the curation needs it: the record, the raw `updatedAt` the writes guard on, and whether it has a catalogue coffee. */
  async #bean(beanId: string): Promise<{ readonly record: BeanRecord; readonly updatedAt: string } | undefined> {
    const key = beanMetaKey(beanId);
    const item = await this.#get(key);
    if (item === undefined) return undefined;
    const parsed = BeanItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk) throw new CorruptItemError('stored bean is invalid');
    return { record: beanOf(parsed.data), updatedAt: textOf(item.updatedAt) };
  }

  /**
   * The Update that makes `imageId` the draft's picture and raises the revision by one (the package photo upload, ADR 0118
   * point 13), conditional on the revision `entry` was read at. The published group on the bean is not touched.
   */
  public draftPictureUpdate(entry: EntryRecord, imageId: string): Item {
    return {
      Update: {
        TableName: this.#table,
        Key: curatedEntryKey(entry.beanId),
        UpdateExpression: 'SET imageId = :image, #revision = :next, updatedAt = :now',
        ConditionExpression: '#revision = :read',
        ExpressionAttributeNames: { '#revision': 'revision' },
        ExpressionAttributeValues: { ':image': imageId, ':next': entry.revision + 1, ':now': utcOf(this.#now()), ':read': entry.revision },
      },
    };
  }

  // ---- submissions ----

  public async getContribution(contributionId: string): Promise<ContributionRecord | undefined> {
    const key = contributionKey(contributionId);
    const item = await this.#get(key);
    return item === undefined ? undefined : this.#contributionOf(this.#decode(ContributionItem, item, key, 'contribution'));
  }

  #contributionOf(stored: z.infer<typeof ContributionItem>): ContributionRecord {
    return {
      contributionId: stored.contributionId,
      state: stored.state,
      createdAt: stored.createdAt,
      contributorCode: stored.contributorCode,
      ...(stored.beanId === undefined ? {} : { beanId: stored.beanId }),
      ...(stored.barcode === undefined ? {} : { barcode: stored.barcode }),
      ...(stored.name === undefined ? {} : { name: stored.name }),
      ...(stored.maker === undefined ? {} : { maker: stored.maker }),
      ...(stored.makerId === undefined ? {} : { makerId: stored.makerId }),
      vocabularyVersion: stored.vocabularyVersion,
      attributes: stored.attributes,
      photoIds: stored.photoIds,
    };
  }

  /** Submissions in `state`, oldest first (`GET /admin/contributions`). */
  public async listContributions(options: { readonly state: ContributionStateKey; readonly limit: number; readonly cursor?: string | undefined }): Promise<CuratedPage<AdminContribution>> {
    const limit = Math.min(Math.max(options.limit, 1), MAX_PAGE);
    let start: Record<string, unknown> | undefined;
    if (options.cursor !== undefined) {
      const gsi1sk = decodeCursor(options.cursor, (value) => parseReviewQueueSortKey(value) !== undefined);
      const parsed = parseReviewQueueSortKey(gsi1sk);
      if (parsed === undefined) throw new CorruptItemError('invalid queue position');
      start = { ...contributionKey(parsed.beanId), gsi1pk: contributionQueuePartition(options.state), gsi1sk };
    }
    const result = await this.#client.send(
      new QueryCommand({
        TableName: this.#table,
        IndexName: 'gsi1',
        KeyConditionExpression: 'gsi1pk = :queue',
        ExpressionAttributeValues: { ':queue': contributionQueuePartition(options.state) },
        ScanIndexForward: true,
        Limit: limit,
        ...(start === undefined ? {} : { ExclusiveStartKey: start }),
      }),
    );
    const items = (result.Items ?? []).map((item) => {
      const contributionId = parseContributionPk(textOf(item.pk));
      if (contributionId === undefined) throw new CorruptItemError('queue item is not a submission');
      const stored = this.#decode(ContributionItem, item, contributionKey(contributionId), 'contribution');
      const record = this.#contributionOf(stored);
      const row: AdminContribution = {
        contribution_id: record.contributionId,
        state: record.state,
        created_at: record.createdAt,
        contributor_code: record.contributorCode,
        ...(record.beanId === undefined ? {} : { bean_id: record.beanId }),
        ...(record.barcode === undefined ? {} : { barcode: record.barcode }),
        ...(record.name === undefined ? {} : { name: record.name }),
        ...(record.maker === undefined ? {} : { maker: record.maker }),
        ...(record.makerId === undefined ? {} : { maker_id: record.makerId }),
        vocabulary_version: record.vocabularyVersion,
        attributes: record.attributes,
        photo_ids: [...record.photoIds],
      };
      return row;
    });
    const lastKey = result.LastEvaluatedKey;
    const lastSort = typeof lastKey?.gsi1sk === 'string' ? lastKey.gsi1sk : undefined;
    return lastSort !== undefined && items.length === limit ? { items, nextCursor: encodeCursor(lastSort) } : { items };
  }

  /**
   * What kind of stored photo `photoId` is, for the admin photo route: a photo of a submission still stored, a label photo of a bean
   * still in the review queue (ADR 0016 keeps these for the admins' private review) or the draft picture of an entry. A label photo of
   * a verified bean, a deleted photo and any other id are undefined.
   */
  public async findPhoto(photoId: string): Promise<{ readonly kind: 'contribution' | 'label' | 'curated' } | undefined> {
    if (!IdSchema.safeParse(photoId).success) return undefined;
    const contribution = await this.#client.send(
      new QueryCommand({ TableName: this.#table, IndexName: 'gsi1', KeyConditionExpression: 'gsi1pk = :p', ExpressionAttributeValues: { ':p': photoLookupPartition('contribution', photoId) }, Limit: 1 }),
    );
    const found = contribution.Items?.[0];
    if (found !== undefined) {
      const contributionId = parseContributionPk(textOf(found.pk));
      const parent = contributionId === undefined ? undefined : await this.getContribution(contributionId);
      if (parent?.photoIds.includes(photoId) === true) return { kind: 'contribution' };
    }
    const label = await this.#client.send(
      new QueryCommand({ TableName: this.#table, IndexName: 'gsi1', KeyConditionExpression: 'gsi1pk = :p', ExpressionAttributeValues: { ':p': photoLookupPartition('label', photoId) }, Limit: 1 }),
    );
    const labelItem = label.Items?.[0];
    if (labelItem !== undefined && textOf(labelItem.pk).startsWith(PREFIX.bean)) {
      const beanId = textOf(labelItem.pk).slice(PREFIX.bean.length);
      if (IdSchema.safeParse(beanId).success && (await this.#bean(beanId))?.record.status === 'unverified') return { kind: 'label' };
    }
    if ((await this.listAllEntries()).some((entry) => entry.imageId === photoId)) return { kind: 'curated' };
    return undefined;
  }

  // ---- plans ----

  #validAttributes(version: number, attributes: CuratedAttributes): boolean {
    return conformsToVocabulary('BeanCreate', { vocabulary_version: version, attributes }, version);
  }

  /** The text of `makerId`/`name` after the rule, or undefined. */
  static #text(rule: (raw: string) => string, raw: string): string | undefined {
    try {
      return rule(raw);
    } catch (error) {
      if (error instanceof CuratedTextError) return undefined;
      throw error;
    }
  }

  /** A fresh image id for a new curated picture: a new ULID every call, so no id is ever reused. */
  public mintImageId(): string {
    return newUlid(this.#now().getTime());
  }

  /** A maker is created (no `makerId`) or renamed (ADR 0069 point 1). A rename changes every published entry of the maker. */
  public async planMakerSave(input: MakerSaveInput): Promise<Plan> {
    const name = CuratedStore.#text(curatedMakerName, input.name);
    if (name === undefined) return { kind: 'invalid' };
    const now = this.#now();
    const at = utcOf(now);
    if (input.makerId === undefined) {
      const makerId = newUlid(now.getTime());
      return {
        kind: 'ok',
        items: [{ Put: { TableName: this.#table, Item: { ...curatedMakerKey(makerId), type: ITEM_TYPE.curatedMaker, makerId, name, updatedAt: at }, ConditionExpression: 'attribute_not_exists(pk)' } }],
        fingerprint: 'new',
        effect: { items_affected: 0 },
        createdId: makerId,
        audit: { decision: 'curated_maker_saved', subject: { kind: 'curated_maker', id: makerId } },
        deletePhotoIds: [],
      };
    }
    const maker = await this.getMaker(input.makerId);
    if (maker === undefined) return { kind: 'not_found' };
    if (maker.name === name) return { kind: 'invalid' };
    const published = (await this.listAllEntries()).filter((entry) => entry.makerId === maker.makerId && entry.publishedRevision !== undefined);
    if (published.length > MAX_PUBLISHED_PER_MAKER_RENAME) return { kind: 'invalid' };
    const items: Item[] = [
      {
        Update: {
          TableName: this.#table,
          Key: curatedMakerKey(maker.makerId),
          UpdateExpression: 'SET #name = :name, updatedAt = :now',
          ConditionExpression: 'attribute_exists(pk) AND updatedAt = :read',
          ExpressionAttributeNames: { '#name': 'name' },
          ExpressionAttributeValues: { ':name': name, ':now': at, ':read': maker.updatedAt },
        },
      },
    ];
    const versions: string[] = [maker.updatedAt];
    for (const entry of published) {
      const bean = await this.#bean(entry.beanId);
      const revision = entry.revision + 1;
      if (bean === undefined || revision > MAX_REVISION) return { kind: 'invalid' };
      const seen = entry.publishedRevision;
      if (seen === undefined) return { kind: 'invalid' };
      // The app sees the published revision go up by one. An entry whose draft has unpublished changes (revision above published)
      // keeps it that way: both go up by one, so the two never become equal and the draft still shows as unpublished.
      const newPublished = seen + 1;
      versions.push(`${entry.beanId}:${String(entry.revision)}:${String(seen)}:${bean.updatedAt}`);
      items.push(
        {
          Update: {
            TableName: this.#table,
            Key: beanMetaKey(entry.beanId),
            UpdateExpression: 'SET curated.#maker = :maker, curated.#revision = :revision, updatedAt = :now',
            ConditionExpression: 'attribute_exists(curated) AND updatedAt = :read',
            ExpressionAttributeNames: { '#maker': 'maker', '#revision': 'revision' },
            ExpressionAttributeValues: { ':maker': name, ':revision': newPublished, ':now': at, ':read': bean.updatedAt },
          },
        },
        {
          Update: {
            TableName: this.#table,
            Key: curatedEntryKey(entry.beanId),
            UpdateExpression: 'SET #revision = :revision, publishedRevision = :published, updatedAt = :now',
            ConditionExpression: '#revision = :read AND publishedRevision = :seen',
            ExpressionAttributeNames: { '#revision': 'revision' },
            ExpressionAttributeValues: { ':revision': revision, ':published': newPublished, ':seen': seen, ':now': at, ':read': entry.revision },
          },
        },
      );
    }
    return {
      kind: 'ok',
      items,
      fingerprint: versions.join('|'),
      effect: { items_affected: published.length },
      audit: { decision: 'curated_maker_saved', subject: { kind: 'curated_maker', id: maker.makerId } },
      deletePhotoIds: [],
    };
  }

  /**
   * Saves an entry's draft (ADR 0069 point 1). Nothing of a draft reaches the app: a new bean is made as `draft` (404 for users), an
   * existing bean is not changed except for a barcode it did not have. Nothing is read from the bean's `open_food_facts` group or from
   * CoffeeDB data: the entry is what the admin typed and picked.
   */
  public async planEntrySave(input: EntrySaveInput): Promise<Plan> {
    const checked = this.#checkEntryInput(input);
    if (isRefusal(checked)) return checked;
    const context = await this.#readEntryContext(input);
    if (isRefusal(context)) return context;
    const { maker, contribution } = context;
    const now = this.#now();
    const at = utcOf(now);
    const versions: string[] = [`maker:${maker.updatedAt}`, `contribution:${contribution?.state ?? '-'}`];
    const items: Item[] = [{ ConditionCheck: { TableName: this.#table, Key: curatedMakerKey(maker.makerId), ConditionExpression: 'attribute_exists(pk) AND updatedAt = :read', ExpressionAttributeValues: { ':read': maker.updatedAt } } }];

    const target = input.beanId === undefined ? await this.#draftOnNewBean(input, checked.barcode, now, at) : await this.#draftOnExistingBean(input, input.beanId, checked.barcode);
    if (isRefusal(target)) return target;
    return this.#assembleEntrySave({ input, name: checked.name, barcode: checked.barcode, maker, contribution, target, now, at, items: [...items, ...target.items], versions: [...versions, ...target.versions] });
  }

  /** Step 4: the entry's own revision, barcode and picture, its Put, the decision of the submission, and the finished plan. */
  async #assembleEntrySave(draft: {
    readonly input: EntrySaveInput;
    readonly name: string;
    readonly barcode: string | undefined;
    readonly maker: MakerRecord;
    readonly contribution: ContributionRecord | undefined;
    readonly target: EntryTarget;
    readonly now: Date;
    readonly at: string;
    readonly items: Item[];
    readonly versions: readonly string[];
  }): Promise<Plan> {
    const { input, maker, contribution, target, items } = draft;
    const { beanId, existingEntry } = target;
    // The bean's own barcode wins; otherwise the draft's new one, otherwise the one the draft already held.
    const entryBarcode = target.beanBarcode ?? draft.barcode ?? existingEntry?.barcode;
    const revision = (existingEntry?.revision ?? 0) + 1;
    if (revision > MAX_REVISION) return { kind: 'invalid' };
    if (CuratedStore.#pictureRefused(input, existingEntry)) return { kind: 'invalid' };
    const imageId = input.removePicture === true ? undefined : (input.imageId ?? existingEntry?.imageId);
    items.push(this.#entryPut({ input, maker, name: draft.name, beanId, entryBarcode, imageId, revision, existingEntry, at: draft.at }));
    // The bean appears on the admin's coffee list at once (ADR 0118 point 5). The item is its key, so writing it again changes nothing.
    items.push({ Put: { TableName: this.#table, Item: { ...adminCoffeeKey(beanId) } } });

    let deletePhotoIds: readonly string[] = [];
    if (contribution !== undefined) {
      const decided = await this.#decideItems(contribution, 'accepted', draft.now, input.promotedPhotoId);
      items.push(...decided.items);
      deletePhotoIds = decided.photoIds;
    }
    if (items.length > MAX_PLAN_ITEMS) return { kind: 'invalid' };
    return {
      kind: 'ok',
      items,
      fingerprint: draft.versions.join('|'),
      effect: { items_affected: contribution === undefined ? 1 : 2, to_revision: revision },
      ...(target.createdId === undefined ? {} : { createdId: target.createdId }),
      audit: { decision: 'curated_entry_saved', subject: { kind: 'bean', id: beanId } },
      deletePhotoIds,
    };
  }

  /** Step 1 of an entry save: the typed name, the attributes under their vocabulary version and the barcode, each by its rule. */
  #checkEntryInput(input: EntrySaveInput): { readonly name: string; readonly barcode: string | undefined } | Refusal {
    const name = CuratedStore.#text(curatedName, input.name);
    if (name === undefined) return { kind: 'invalid' };
    if (!this.#validAttributes(input.vocabularyVersion, input.attributes)) return { kind: 'invalid' };
    if (input.barcode === undefined) return { name, barcode: undefined };
    try {
      return { name, barcode: canonicalBarcode(input.barcode) };
    } catch {
      return { kind: 'invalid' };
    }
  }

  /** Step 2: the maker, the submission being accepted (still pending) and the photo it promotes (one of the submission's). */
  async #readEntryContext(input: EntrySaveInput): Promise<{ readonly maker: MakerRecord; readonly contribution: ContributionRecord | undefined } | Refusal> {
    const maker = await this.getMaker(input.makerId);
    if (maker === undefined) return { kind: 'not_found' };
    let contribution: ContributionRecord | undefined;
    if (input.contributionId !== undefined) {
      contribution = await this.getContribution(input.contributionId);
      if (contribution === undefined) return { kind: 'not_found' };
      if (contribution.state !== 'pending') return { kind: 'refused' };
    }
    if (input.promotedPhotoId !== undefined && !contribution?.photoIds.includes(input.promotedPhotoId)) return { kind: 'invalid' };
    return { maker, contribution };
  }

  /** Step 3a: the draft is for a new bean, with or without a barcode; a new bean has no entry to be stale against. */
  async #draftOnNewBean(input: EntrySaveInput, barcode: string | undefined, now: Date, at: string): Promise<EntryTarget | Refusal> {
    if (input.expectedRevision !== undefined) return { kind: 'invalid' };
    const beanId = newUlid(now.getTime());
    // A draft never holds a BARCODE# pointer or a barcode of its own: until it is published a scan of this code finds no bean and a
    // user's POST /beans with it still works. The barcode is kept in the entry only and claimed at publish.
    const versions = ['bean:new'];
    const items: Item[] = [
      {
        Put: {
          TableName: this.#table,
          Item: {
            ...beanMetaKey(beanId),
            type: ITEM_TYPE.bean,
            beanId,
            status: 'draft',
            createdAt: at,
            updatedAt: at,
            vocabularyVersion: input.vocabularyVersion,
            openFoodFactsMatch: false,
            pickedAttributes: {},
            operatorAttributes: {},
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      },
    ];
    if (barcode !== undefined && !(await this.#barcodeFreeFor(barcode, undefined))) return { kind: 'refused' };
    if (barcode !== undefined) versions.push('barcode:free');
    return { beanId, createdId: beanId, existingEntry: undefined, beanBarcode: undefined, items, versions };
  }

  /** Step 3b: the draft is for an existing bean: its entry (if any) must be at the revision the admin saw, and a barcode must fit. */
  async #draftOnExistingBean(input: EntrySaveInput, beanId: string, barcode: string | undefined): Promise<EntryTarget | Refusal> {
    const bean = await this.#bean(beanId);
    if (bean === undefined || bean.record.status === 'rejected') return { kind: 'not_found' };
    // CoffeeDB stays apart: a bean made from a catalogue coffee never has an entry (ADR 0061).
    if (bean.record.catalogueCoffee !== undefined) return { kind: 'refused' };
    const existingEntry = await this.getEntry(beanId);
    if (existingEntry === undefined ? input.expectedRevision !== undefined : input.expectedRevision !== existingEntry.revision) return { kind: 'refused' };
    const beanBarcode = bean.record.bean.barcode;
    const versions = [`bean:${bean.updatedAt}`, `entry:${String(existingEntry?.revision ?? 0)}`];
    if (barcode !== undefined && beanBarcode !== undefined && barcode !== beanBarcode) return { kind: 'invalid' };
    // A bean without a barcode gets none here: the entry keeps the draft's barcode, checked free now and claimed at publish.
    if (barcode !== undefined && beanBarcode === undefined) {
      if (!(await this.#barcodeFreeFor(barcode, beanId))) return { kind: 'refused' };
      versions.push('barcode:free');
    }
    const items: Item[] = [{ ConditionCheck: { TableName: this.#table, Key: beanMetaKey(beanId), ConditionExpression: 'attribute_exists(pk) AND updatedAt = :read', ExpressionAttributeValues: { ':read': bean.updatedAt } } }];
    return { beanId, createdId: undefined, existingEntry, beanBarcode, items, versions };
  }

  /** True for a picture change the rule refuses: an id together with a removal, an id that is no id, or the id the draft already has. */
  static #pictureRefused(input: EntrySaveInput, existingEntry: EntryRecord | undefined): boolean {
    return input.imageId !== undefined && (input.removePicture === true || !IdSchema.safeParse(input.imageId).success || input.imageId === existingEntry?.imageId);
  }

  /** Step 5: the Put of the draft entry, conditional on its absence (new) or on the revision that was read. */
  #entryPut(draft: {
    readonly input: EntrySaveInput;
    readonly maker: MakerRecord;
    readonly name: string;
    readonly beanId: string;
    readonly entryBarcode: string | undefined;
    readonly imageId: string | undefined;
    readonly revision: number;
    readonly existingEntry: EntryRecord | undefined;
    readonly at: string;
  }): Item {
    const { input, maker, name, beanId, entryBarcode, imageId, revision, existingEntry, at } = draft;
    return {
      Put: {
        TableName: this.#table,
        Item: {
          ...curatedEntryKey(beanId),
          type: ITEM_TYPE.curatedEntry,
          beanId,
          makerId: maker.makerId,
          name,
          vocabularyVersion: input.vocabularyVersion,
          attributes: input.attributes,
          ...(entryBarcode === undefined ? {} : { barcode: entryBarcode }),
          ...(imageId === undefined ? {} : { imageId }),
          revision,
          ...(existingEntry?.publishedRevision === undefined ? {} : { publishedRevision: existingEntry.publishedRevision }),
          updatedAt: at,
        },
        ...(existingEntry === undefined
          ? { ConditionExpression: 'attribute_not_exists(pk)' }
          : { ConditionExpression: '#revision = :read', ExpressionAttributeNames: { '#revision': 'revision' }, ExpressionAttributeValues: { ':read': existingEntry.revision } }),
      },
    };
  }

  /** True if no BARCODE# pointer and no other draft entry holds `barcode` (`own`: the bean whose draft this is). */
  async #barcodeFreeFor(barcode: string, own: string | undefined): Promise<boolean> {
    if ((await this.#get(barcodeKey(barcode))) !== undefined) return false;
    return !(await this.listAllEntries()).some((entry) => entry.barcode === barcode && entry.beanId !== own);
  }

  /** Publishes the draft (copies it to the bean's `curated` group and `operatorAttributes`, verifies the bean) or unpublishes the entry. */
  // eslint-disable-next-line complexity -- a long but linear publish plan
  public async planPublication(input: PublicationInput): Promise<Plan> {
    const entry = await this.getEntry(input.beanId);
    if (entry === undefined) return { kind: 'not_found' };
    const bean = await this.#bean(input.beanId);
    if (bean === undefined || bean.record.status === 'rejected') return { kind: 'not_found' };
    if (entry.revision !== input.expectedRevision) return { kind: 'refused' };
    const revision = entry.revision + 1;
    if (revision > MAX_REVISION) return { kind: 'invalid' };
    const now = this.#now();
    const at = utcOf(now);
    const versions = [`entry:${String(entry.revision)}`, `bean:${bean.updatedAt}`];
    const audit: AuditPlan = { decision: input.publish ? 'curated_entry_published' : 'curated_entry_unpublished', subject: { kind: 'bean', id: input.beanId } };
    const effect: Effect = { items_affected: 1, to_revision: revision };
    if (!input.publish) {
      // Nothing to unpublish: a change that changes nothing.
      if (entry.publishedRevision === undefined || bean.record.bean.curated === undefined) return { kind: 'invalid' };
      return {
        kind: 'ok',
        items: [
          {
            // The bean, its operator attributes and `verified` stay as the last publish set them; the revision goes up so the pull sees it.
            Update: {
              TableName: this.#table,
              Key: beanMetaKey(input.beanId),
              UpdateExpression: 'SET updatedAt = :now REMOVE curated',
              ConditionExpression: 'attribute_exists(curated) AND updatedAt = :read',
              ExpressionAttributeValues: { ':now': at, ':read': bean.updatedAt },
            },
          },
          {
            Update: {
              TableName: this.#table,
              Key: curatedEntryKey(input.beanId),
              UpdateExpression: 'SET #revision = :revision, updatedAt = :now REMOVE publishedRevision',
              ConditionExpression: '#revision = :read AND attribute_exists(publishedRevision)',
              ExpressionAttributeNames: { '#revision': 'revision' },
              ExpressionAttributeValues: { ':revision': revision, ':now': at, ':read': entry.revision },
            },
          },
        ],
        fingerprint: versions.join('|'),
        effect,
        audit,
        deletePhotoIds: [],
      };
    }
    if (bean.record.catalogueCoffee !== undefined) return { kind: 'refused' };
    const maker = await this.getMaker(entry.makerId);
    if (maker === undefined) return { kind: 'not_found' };
    versions.push(`maker:${maker.updatedAt}`);
    const curated = { name: entry.name, makerId: maker.makerId, maker: maker.name, ...(entry.imageId === undefined ? {} : { imageId: entry.imageId }), revision };
    // The bean's picks stay under the bean's vocabulary version; the published properties need the entry's, so the bean takes the higher one.
    // This raises the version of the bean as a whole, so the picks of users written under the older version are read under the newer
    // one; every version of the vocabulary keeps the ids of the older ones (contracts/vocabulary: a published version is never edited,
    // a new version only adds), which is why this is safe.
    const version = Math.max(entry.vocabularyVersion, bean.record.bean.vocabulary_version);
    // The draft's barcode goes live here and nowhere else: claimed in the same transaction, and refused if it was taken meanwhile.
    const beanBarcode = bean.record.bean.barcode;
    let claim: Item[] = [];
    let barcodeSet = '';
    const barcodeValues: Record<string, unknown> = {};
    if (entry.barcode !== undefined && beanBarcode !== undefined && beanBarcode !== entry.barcode) return { kind: 'refused' };
    if (entry.barcode !== undefined && beanBarcode === undefined) {
      if (!(await this.#barcodeFreeFor(entry.barcode, input.beanId))) return { kind: 'refused' };
      versions.push('barcode:free');
      barcodeSet = ', barcode = :barcode';
      barcodeValues[':barcode'] = entry.barcode;
      claim = [{ Put: { TableName: this.#table, Item: { ...barcodeKey(entry.barcode), type: ITEM_TYPE.barcode, beanId: input.beanId, barcode: entry.barcode, createdAt: at }, ConditionExpression: 'attribute_not_exists(pk)' } }];
    }
    return {
      kind: 'ok',
      items: [
        ...claim,
        { ConditionCheck: { TableName: this.#table, Key: curatedMakerKey(maker.makerId), ConditionExpression: 'attribute_exists(pk) AND updatedAt = :read', ExpressionAttributeValues: { ':read': maker.updatedAt } } },
        {
          Update: {
            TableName: this.#table,
            Key: beanMetaKey(input.beanId),
            // Verifying leaves the review queue in the same write (the sparse index attributes go).
            UpdateExpression: `SET curated = :curated, operatorAttributes = :attributes, #status = :verified, vocabularyVersion = :version, updatedAt = :now${barcodeSet} REMOVE gsi1pk, gsi1sk`,
            ConditionExpression: `attribute_exists(pk) AND updatedAt = :read${barcodeSet === '' ? '' : ' AND attribute_not_exists(barcode)'}`,
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':curated': curated, ':attributes': entry.attributes, ':verified': 'verified', ':version': version, ':now': at, ':read': bean.updatedAt, ...barcodeValues },
          },
        },
        {
          Update: {
            TableName: this.#table,
            Key: curatedEntryKey(input.beanId),
            UpdateExpression: 'SET #revision = :revision, publishedRevision = :revision, updatedAt = :now',
            ConditionExpression: '#revision = :read',
            ExpressionAttributeNames: { '#revision': 'revision' },
            ExpressionAttributeValues: { ':revision': revision, ':now': at, ':read': entry.revision },
          },
        },
      ],
      fingerprint: versions.join('|'),
      effect,
      audit,
      deletePhotoIds: [],
    };
  }

  /** Rejects a pending submission: it becomes rejected, its photo records go (the S3 objects after the transaction). */
  public async planRejection(contributionId: string): Promise<Plan> {
    const contribution = await this.getContribution(contributionId);
    if (contribution === undefined) return { kind: 'not_found' };
    if (contribution.state !== 'pending') return { kind: 'refused' };
    const decided = await this.#decideItems(contribution, 'rejected', this.#now());
    return {
      kind: 'ok',
      items: decided.items,
      fingerprint: `contribution:${contribution.state}`,
      effect: { items_affected: 1 },
      audit: { decision: 'contribution_rejected', subject: { kind: 'contribution', id: contribution.contributionId } },
      deletePhotoIds: decided.photoIds,
    };
  }

  /** The items that decide a pending submission (conditional on it still being pending) and delete its photo records. */
  async #decideItems(contribution: ContributionRecord, to: 'accepted' | 'rejected', now: Date, mustHoldPhotoId?: string): Promise<{ readonly items: Item[]; readonly photoIds: string[] }> {
    const photos = (await this.#queryAll({ KeyConditionExpression: 'pk = :pk AND begins_with(sk, :photo)', ExpressionAttributeValues: { ':pk': contributionPartition(contribution.contributionId), ':photo': PREFIX.labelPhoto }, ConsistentRead: true })).map((item) =>
      PhotoPointer.parse(item),
    );
    const expires = Math.floor(now.getTime() / 1000) + DECIDED_CONTRIBUTION_TTL_SECONDS;
    const items: Item[] = [
      {
        Update: {
          TableName: this.#table,
          Key: contributionKey(contribution.contributionId),
          UpdateExpression: 'SET #state = :to, gsi1pk = :queue, decidedAt = :now, expires_at = :expires, photoIds = :none',
          // A promoted photo must still be one of the submission's: a rejection or withdrawal between the check and here fails the write.
          ConditionExpression: `attribute_exists(pk) AND #state = :pending${mustHoldPhotoId === undefined ? '' : ' AND contains(photoIds, :promoted)'}`,
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: { ':to': to, ':queue': contributionQueuePartition(to), ':pending': 'pending', ':now': utcOf(now), ':expires': expires, ':none': [], ...(mustHoldPhotoId === undefined ? {} : { ':promoted': mustHoldPhotoId }) },
        },
      },
      ...photos.map((photo) => ({ Delete: { TableName: this.#table, Key: { pk: photo.pk, sk: photo.sk }, ConditionExpression: 'attribute_exists(pk)' } })),
    ];
    return { items, photoIds: photos.map((photo) => photo.photoId) };
  }

  /** Applies a plan's items as one transaction. False when a condition failed (stale state): nothing was written. */
  public async commit(plan: Plan & { readonly kind: 'ok' }): Promise<boolean> {
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: plan.items as never }));
      return true;
    } catch (error) {
      if (isCancelledByCondition(error)) return false;
      throw error;
    }
  }

  /**
   * The items of a new submission and its photo records (no app route writes submissions yet; the tests seed with it). The queue index
   * follows the state. A submission holds no user id here: the account's own pointer is left to the route that will write submissions.
   */
  public newContributionItems(input: {
    readonly contributionId: string;
    readonly createdAt: string;
    readonly contributorCode: string;
    readonly beanId?: string;
    readonly barcode?: string;
    readonly name?: string;
    readonly maker?: string;
    readonly makerId?: string;
    readonly vocabularyVersion: number;
    readonly attributes: CuratedAttributes;
    readonly photoIds: readonly string[];
    /** Epoch seconds: a pending submission expires 180 days after it was made (ADR 0069 point 8). */
    readonly expiresAt: number;
  }): Item[] {
    const state: ContributionStateKey = 'pending';
    return [
      {
        ...contributionKey(input.contributionId),
        ...contributionIndexKey(state, input.createdAt, input.contributionId),
        type: ITEM_TYPE.contribution,
        contributionId: input.contributionId,
        state,
        createdAt: input.createdAt,
        contributorCode: input.contributorCode,
        ...(input.beanId === undefined ? {} : { beanId: input.beanId }),
        ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.maker === undefined ? {} : { maker: input.maker }),
        ...(input.makerId === undefined ? {} : { makerId: input.makerId }),
        vocabularyVersion: input.vocabularyVersion,
        attributes: input.attributes,
        photoIds: [...input.photoIds],
        expires_at: input.expiresAt,
      },
      ...input.photoIds.map((photoId) => ({
        ...contributionPhotoKey(input.contributionId, photoId),
        ...contributionPhotoIndexKey(photoId, input.contributionId),
        type: ITEM_TYPE.contributionPhoto,
        photoId,
        expires_at: input.expiresAt,
      })),
    ];
  }
}

