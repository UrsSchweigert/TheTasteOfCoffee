// A trusted contributor's own submissions (ADR 0060, ADR 0069 points 4, 6 and 8; docs/05-system-design.md, Data model): the
// app's side. The operator's reads and decisions are in curated-store.ts, which also builds a new submission's items.
//
// What is stored:
// - `CONTRIBUTION#<id>` / `META` and `PHOTO#<photoId>`: the submission and its completed photos; no user id;
// - `USER#<sub>` / `CONTRIBUTION#<id>`: the account's pointer, with every photo id issued for the submission, completed or
//   not. The pointer is how the account's submissions and their photo objects are found again: it outlives the submission
//   (180 days pending, then 90 days decided), and after an admin's decision it still names the photos;
// - `USER#<sub>` / `CONTRIBUTION_UPLOAD#<photoId>`: an upload not yet completed;
// - `USER#<sub>` / `CONTRIBUTION_DAILY#<day>` and `CONTRIBUTION_UPLOADS#<day>`: the day caps.
//
// A new submission and a new upload are conditional, in their own transaction, on the role and the consent, so taking either
// back stops them at once. The typed name and maker are stored as the caller sent them (trimmed, NFC) and never logged.
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { ContributorCodeSchema, IdSchema } from '../generated/contract.ts';
import type { CuratedAttributes } from '../generated/admin.ts';
import { newUlid } from '../ids/ulid.ts';
import { CuratedStore, DECIDED_CONTRIBUTION_TTL_SECONDS } from './curated-store.ts';
import type { ContributionRecord } from './curated-store.ts';
import { CorruptItemError, InvalidValuesError } from './errors.ts';
import {
  PREFIX,
  barcodeKey,
  beanMetaKey,
  contributionDailyKey,
  contributionKey,
  contributionPartition,
  contributionPhotoIndexKey,
  contributionPhotoKey,
  contributionUploadDailyKey,
  contributionUploadKey,
  contributorCodeKey,
  contributorKey,
  tombstoneKey,
  userContributionKey,
  userPk,
  utcOf,
} from './keys.ts';
import { epochSeconds, failedConditions, getItem, listUserItems, queryAll, transactAs } from './repository-core.ts';
import type { RepoContext, TableContext, TransactItems } from './repository-core.ts';
import { countDaily } from './repository-lookups.ts';
import { BeanItem, beanOf } from './repository.ts';
import type { BeanRecord } from './repository.ts';
import { ITEM_TYPE } from './repository-types.ts';
import type { ListOptions, Page } from './repository-types.ts';

/** New submissions per person and UTC day (ADR 0069 point 4). */
export const CONTRIBUTION_DAILY_CAP = 30;
/** New submission photo uploads per person and UTC day: three for each submission of a full day. */
export const CONTRIBUTION_UPLOAD_DAILY_CAP = 3 * CONTRIBUTION_DAILY_CAP;
/** Completed photos of one submission (contract `photo_ids`). */
export const CONTRIBUTION_PHOTO_CAP = 3;
/** Uploads ever started for one submission: its photos and a few that failed. Bounds the ids on the pointer. */
export const CONTRIBUTION_STARTED_UPLOAD_CAP = CONTRIBUTION_PHOTO_CAP + 3;
/** Tries of one upload start while others of the same submission get in first. */
const START_UPLOAD_ATTEMPTS = 3;
/** A pending submission expires this long after it was made (ADR 0069 point 8). */
export const PENDING_CONTRIBUTION_TTL_SECONDS = 180 * 24 * 60 * 60;
/** The pointer outlives a submission decided on its last day, so deletion and export still find it. */
const POINTER_TTL_SECONDS = PENDING_CONTRIBUTION_TTL_SECONDS + DECIDED_CONTRIBUTION_TTL_SECONDS + 10 * 24 * 60 * 60;
const UPLOAD_TTL_SECONDS = 24 * 60 * 60;
const CONTRIBUTOR_MAY_SUBMIT = 'contributor = :true AND publicationConsent = :true';

const PointerItem = z.object({
  pk: z.string(),
  sk: z.string(),
  contributionId: IdSchema,
  createdAt: z.string(),
  photoIds: z.array(IdSchema),
  uploads: z.number().int().min(0),
  withdrawn: z.boolean().optional(),
});
const UploadItem = z.object({ pk: z.string(), sk: z.string(), photoId: IdSchema, contributionId: IdSchema, expires_at: z.number().int() });
const TombstoneIds = z.object({ contributionIds: z.set(IdSchema).optional(), contributionPhotoIds: z.set(IdSchema).optional(), contributorCode: ContributorCodeSchema.optional() });

export interface ContributionPointer {
  readonly contributionId: string;
  readonly createdAt: string;
  /** Every photo id issued for the submission: what must be deleted from storage with it. */
  readonly photoIds: readonly string[];
  readonly uploads: number;
  /** Set by the first step of a deletion, so a retry finishes it. */
  readonly withdrawn: boolean;
}

export interface NewContribution {
  readonly vocabularyVersion: number;
  readonly beanId?: string | undefined;
  readonly barcode?: string | undefined;
  readonly name?: string | undefined;
  readonly maker?: string | undefined;
  readonly makerId?: string | undefined;
  readonly attributes: CuratedAttributes;
}

export interface ContributionStoreOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  readonly now?: () => Date;
}

function pointerOf(item: unknown, pk: string): ContributionPointer {
  const parsed = PointerItem.safeParse(item);
  if (!parsed.success || parsed.data.pk !== pk || parsed.data.sk !== contributionPartition(parsed.data.contributionId)) throw new CorruptItemError('stored submission pointer is invalid');
  const { contributionId, createdAt, photoIds, uploads, withdrawn } = parsed.data;
  return { contributionId, createdAt, photoIds, uploads, withdrawn: withdrawn === true };
}

export class ContributionStore {
  readonly #ctx: TableContext & Pick<RepoContext, 'newId'>;
  readonly #curated: CuratedStore;

  public constructor(options: ContributionStoreOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    const now = options.now ?? ((): Date => new Date());
    this.#ctx = { client: options.client, table: options.tableName, now, newId: (at) => newUlid(at.getTime()) };
    this.#curated = new CuratedStore({ client: options.client, tableName: options.tableName, now });
  }

  // ---- what a new submission is checked against ----

  public async bean(beanId: string): Promise<BeanRecord | undefined> {
    const key = beanMetaKey(beanId);
    const item = await getItem(this.#ctx, key);
    if (item === undefined) return undefined;
    const parsed = BeanItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk) throw new CorruptItemError('stored bean is invalid');
    return beanOf(parsed.data);
  }

  /** True if a bean has this barcode already. */
  public async barcodeTaken(barcode: string): Promise<boolean> {
    return (await getItem(this.#ctx, barcodeKey(barcode))) !== undefined;
  }

  public async makerExists(makerId: string): Promise<boolean> {
    return (await this.#curated.getMaker(makerId)) !== undefined;
  }

  // ---- submissions ----

  /** Counts one new submission against today's cap; false when it is used up. */
  public async countSubmission(user: UserId): Promise<boolean> {
    const day = utcOf(this.#ctx.now()).slice(0, 10);
    return countDaily(this.#ctx, user, contributionDailyKey(user, day), day, 'submissions', 'CONTRIBUTION_DAILY', CONTRIBUTION_DAILY_CAP);
  }

  #mayStillSubmit(user: UserId): TransactItems[number] {
    return { ConditionCheck: { TableName: this.#ctx.table, Key: contributorKey(user), ConditionExpression: CONTRIBUTOR_MAY_SUBMIT, ExpressionAttributeValues: { ':true': true } } };
  }

  /** Stores a pending submission and the caller's pointer. Undefined, and nothing written, without the role or the consent. */
  public async create(user: UserId, contributorCode: string, input: NewContribution): Promise<ContributionRecord | undefined> {
    const now = this.#ctx.now();
    const contributionId = this.#ctx.newId(now);
    const createdAt = utcOf(now);
    const [meta] = this.#curated.newContributionItems({
      contributionId,
      createdAt,
      contributorCode,
      ...(input.beanId === undefined ? {} : { beanId: input.beanId }),
      ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.maker === undefined ? {} : { maker: input.maker }),
      ...(input.makerId === undefined ? {} : { makerId: input.makerId }),
      vocabularyVersion: input.vocabularyVersion,
      attributes: input.attributes,
      photoIds: [],
      expiresAt: epochSeconds(now) + PENDING_CONTRIBUTION_TTL_SECONDS,
    });
    const pointer = {
      ...userContributionKey(user, contributionId),
      type: 'CONTRIBUTION_REF',
      contributionId,
      createdAt,
      photoIds: [],
      uploads: 0,
      expires_at: epochSeconds(now) + POINTER_TTL_SECONDS,
    };
    try {
      await transactAs(this.#ctx, user, [
        this.#mayStillSubmit(user),
        { Put: { TableName: this.#ctx.table, Item: meta, ConditionExpression: 'attribute_not_exists(pk)' } },
        { Put: { TableName: this.#ctx.table, Item: pointer, ConditionExpression: 'attribute_not_exists(pk)' } },
      ]);
    } catch (error) {
      if (failedConditions(error)?.includes(0)) return undefined;
      throw error;
    }
    // Built from what was written: a failed read after the commit would lose the answer and the audit record.
    return {
      contributionId,
      state: 'pending',
      createdAt,
      contributorCode,
      ...(input.beanId === undefined ? {} : { beanId: input.beanId }),
      ...(input.barcode === undefined ? {} : { barcode: input.barcode }),
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.maker === undefined ? {} : { maker: input.maker }),
      ...(input.makerId === undefined ? {} : { makerId: input.makerId }),
      vocabularyVersion: input.vocabularyVersion,
      attributes: input.attributes,
      photoIds: [],
    };
  }

  /** The submission while it is kept: not past its expiry (the table's TTL removes it later). */
  public async read(contributionId: string): Promise<ContributionRecord | undefined> {
    const item = (await getItem(this.#ctx, contributionKey(contributionId))) as { expires_at?: unknown } | undefined;
    if (item === undefined || (typeof item.expires_at === 'number' && item.expires_at <= epochSeconds(this.#ctx.now()))) return undefined;
    return this.#curated.getContribution(contributionId);
  }

  /** True while the account's tombstone is in force: for the withdrawal, whose writes only remove and carry no check. */
  public async accountDeleted(user: UserId): Promise<boolean> {
    const item = (await getItem(this.#ctx, tombstoneKey(user))) as { expires_at?: number } | undefined;
    return item?.expires_at !== undefined && item.expires_at > epochSeconds(this.#ctx.now());
  }

  /** The caller's pointer of this id, or undefined: another account's id is never found. */
  public async pointer(user: UserId, contributionId: string): Promise<ContributionPointer | undefined> {
    const item = await getItem(this.#ctx, userContributionKey(user, contributionId));
    return item === undefined ? undefined : pointerOf(item, userPk(user));
  }

  /** Every pointer of the caller, oldest first. */
  public async pointers(user: UserId): Promise<ContributionPointer[]> {
    const pk = userPk(user);
    return (await queryAll(this.#ctx, pk, PREFIX.contribution)).map((item) => pointerOf(item, pk));
  }

  /** One page of the caller's kept submissions, newest first. A page may hold fewer than the limit. */
  public async list(user: UserId, options: ListOptions): Promise<Page<ContributionRecord>> {
    const pk = userPk(user);
    const page = await listUserItems(
      this.#ctx,
      pk,
      PREFIX.contribution,
      options,
      (sk) => sk.startsWith(PREFIX.contribution) && IdSchema.safeParse(sk.slice(PREFIX.contribution.length)).success,
      (item) => pointerOf(item, pk),
    );
    const found = await Promise.all(page.items.filter((pointer) => !pointer.withdrawn).map((pointer) => this.read(pointer.contributionId)));
    const items = found.filter((record) => record !== undefined);
    return { items, ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }) };
  }

  // ---- photos ----

  public async countUpload(user: UserId): Promise<boolean> {
    const day = utcOf(this.#ctx.now()).slice(0, 10);
    return countDaily(this.#ctx, user, contributionUploadDailyKey(user, day), day, 'uploads', 'CONTRIBUTION_UPLOADS', CONTRIBUTION_UPLOAD_DAILY_CAP);
  }

  /**
   * A new photo id for a pending submission of the caller: the pending upload and, on the pointer, the id to delete later.
   * Undefined if the submission, the role or the consent is gone meanwhile, the submission has no upload left, or other
   * uploads of it kept getting in first.
   */
  public async startUpload(user: UserId, contributionId: string, attempt = 1): Promise<string | undefined> {
    const now = this.#ctx.now();
    const photoId = this.#ctx.newId(now);
    const pointer = await this.pointer(user, contributionId);
    if (pointer === undefined || pointer.withdrawn || pointer.uploads >= CONTRIBUTION_STARTED_UPLOAD_CAP) return undefined;
    try {
      await transactAs(this.#ctx, user, [
        this.#mayStillSubmit(user),
        { ConditionCheck: { TableName: this.#ctx.table, Key: contributionKey(contributionId), ConditionExpression: '#state = :pending', ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':pending': 'pending' } } },
        {
          Update: {
            TableName: this.#ctx.table,
            Key: userContributionKey(user, contributionId),
            UpdateExpression: 'SET photoIds = :photos, uploads = :next',
            ConditionExpression: 'uploads = :read',
            ExpressionAttributeValues: { ':photos': [...pointer.photoIds, photoId], ':next': pointer.uploads + 1, ':read': pointer.uploads },
          },
        },
        {
          Put: {
            TableName: this.#ctx.table,
            Item: { ...contributionUploadKey(user, photoId), type: 'CONTRIBUTION_UPLOAD', photoId, contributionId, expires_at: epochSeconds(now) + UPLOAD_TTL_SECONDS },
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        },
      ]);
    } catch (error) {
      const failed = failedConditions(error);
      if (failed?.includes(0) === true || failed?.includes(1) === true) return undefined;
      // Another upload of the same submission was started at the same moment: read again.
      if (failed?.includes(2) === true) return attempt < START_UPLOAD_ATTEMPTS ? this.startUpload(user, contributionId, attempt + 1) : undefined;
      throw error;
    }
    return photoId;
  }

  /** The caller's pending upload of this photo id, or undefined. */
  public async pendingUpload(user: UserId, photoId: string): Promise<{ readonly contributionId: string } | undefined> {
    const key = contributionUploadKey(user, photoId);
    const item = await getItem(this.#ctx, key);
    if (item === undefined) return undefined;
    const parsed = UploadItem.safeParse(item);
    if (!parsed.success || parsed.data.pk !== key.pk || parsed.data.photoId !== photoId) throw new CorruptItemError('stored pending submission photo is invalid');
    return parsed.data.expires_at <= epochSeconds(this.#ctx.now()) ? undefined : { contributionId: parsed.data.contributionId };
  }

  public async discardUpload(user: UserId, photoId: string): Promise<void> {
    await this.#ctx.client.send(new DeleteCommand({ TableName: this.#ctx.table, Key: contributionUploadKey(user, photoId) }));
  }

  /** True if the caller has completed this photo on a submission that still holds it. */
  public async hasPhoto(user: UserId, photoId: string): Promise<boolean> {
    const pointer = (await this.pointers(user)).find((candidate) => candidate.photoIds.includes(photoId));
    return pointer !== undefined && (await this.read(pointer.contributionId))?.photoIds.includes(photoId) === true;
  }

  /**
   * Records a stripped photo on its submission, in one transaction: the pending upload is spent, the submission is still
   * pending with the photos that were read, and the role and the consent still stand. False, and nothing written, otherwise.
   */
  public async completePhoto(user: UserId, photoId: string, submission: ContributionRecord): Promise<boolean> {
    const { contributionId, photoIds } = submission;
    const now = this.#ctx.now();
    const stored = (await getItem(this.#ctx, contributionKey(contributionId))) as { expires_at?: number; photoCount?: number } | undefined;
    if (stored?.expires_at === undefined) return false;
    try {
      await transactAs(this.#ctx, user, [
        {
          Delete: {
            TableName: this.#ctx.table,
            Key: contributionUploadKey(user, photoId),
            ConditionExpression: 'contributionId = :contribution AND expires_at > :now',
            ExpressionAttributeValues: { ':contribution': contributionId, ':now': epochSeconds(now) },
          },
        },
        {
          Update: {
            TableName: this.#ctx.table,
            Key: contributionKey(contributionId),
            UpdateExpression: 'SET photoIds = :photos, photoCount = :next',
            ConditionExpression: '#state = :pending AND (attribute_not_exists(photoCount) OR photoCount = :read)',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':photos': [...photoIds, photoId], ':next': photoIds.length + 1, ':read': photoIds.length, ':pending': 'pending' },
          },
        },
        {
          Put: {
            TableName: this.#ctx.table,
            Item: { ...contributionPhotoKey(contributionId, photoId), ...contributionPhotoIndexKey(photoId, contributionId), type: ITEM_TYPE.contributionPhoto, photoId, expires_at: stored.expires_at },
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        },
        this.#mayStillSubmit(user),
      ]);
    } catch (error) {
      if (failedConditions(error)?.length) return false;
      throw error;
    }
    return true;
  }

  // ---- deletion (withdrawal, consent withdrawal, account deletion) ----

  /**
   * The first step of a deletion: the submission with its typed text goes, and the pointer is marked, in one transaction.
   * With `onlyPending` false is returned, and nothing written, once an admin has decided it. No tombstone check: account
   * deletion calls this after its tombstone, and it only removes.
   */
  public async withdraw(user: UserId, contributionId: string, onlyPending: boolean): Promise<boolean> {
    try {
      await this.#ctx.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName: this.#ctx.table,
                Key: contributionKey(contributionId),
                ...(onlyPending ? { ConditionExpression: '#state = :pending', ExpressionAttributeNames: { '#state': 'state' }, ExpressionAttributeValues: { ':pending': 'pending' } } : {}),
              },
            },
            {
              Update: {
                TableName: this.#ctx.table,
                Key: userContributionKey(user, contributionId),
                UpdateExpression: 'SET withdrawn = :true',
                ConditionExpression: 'attribute_exists(pk)',
                ExpressionAttributeValues: { ':true': true },
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (failedConditions(error)?.length) return false;
      throw error;
    }
    return true;
  }

  /** The last step, after the photo objects: the photo items, the pending uploads and the pointer. Safe to repeat. */
  public async remove(user: UserId, pointer: ContributionPointer): Promise<void> {
    const keys = (await queryAll(this.#ctx, contributionPartition(pointer.contributionId), undefined, 'pk, sk')).map((item) => ({ pk: String(item.pk), sk: String(item.sk) }));
    for (const key of [...keys, ...pointer.photoIds.map((photoId) => contributionUploadKey(user, photoId)), userContributionKey(user, pointer.contributionId)]) {
      await this.#ctx.client.send(new DeleteCommand({ TableName: this.#ctx.table, Key: key }));
    }
  }

  /** Deletes the pointer from the caller's contributor code (account deletion); the item in the partition goes with it. */
  public async forgetCode(user: UserId): Promise<void> {
    const item = (await getItem(this.#ctx, contributorKey(user))) as { contributorCode?: unknown } | undefined;
    if (typeof item?.contributorCode !== 'string') return;
    try {
      await this.#ctx.client.send(
        new DeleteCommand({
          TableName: this.#ctx.table,
          Key: contributorCodeKey(item.contributorCode),
          ConditionExpression: '#sub = :sub',
          ExpressionAttributeNames: { '#sub': 'sub' },
          ExpressionAttributeValues: { ':sub': user.value },
        }),
      );
    } catch (error) {
      // Gone already (a retry).
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
  }

  /** Adds the ids and the contributor code to the account's tombstone before anything of them is deleted, for the deletion log of a retry. */
  public async recordOnTombstone(user: UserId, contributionIds: readonly string[], photoIds: readonly string[]): Promise<void> {
    const item = (await getItem(this.#ctx, contributorKey(user))) as { contributorCode?: unknown } | undefined;
    const code = typeof item?.contributorCode === 'string' ? item.contributorCode : undefined;
    const added = [...(contributionIds.length === 0 ? [] : ['contributionIds :ids']), ...(photoIds.length === 0 ? [] : ['contributionPhotoIds :photos'])];
    const expression = [...(code === undefined ? [] : ['SET contributorCode = :code']), ...(added.length === 0 ? [] : [`ADD ${added.join(', ')}`])].join(' ');
    if (expression === '') return;
    await this.#ctx.client.send(
      new UpdateCommand({
        TableName: this.#ctx.table,
        Key: tombstoneKey(user),
        UpdateExpression: expression,
        ConditionExpression: 'attribute_exists(pk)',
        ExpressionAttributeValues: {
          ...(code === undefined ? {} : { ':code': code }),
          ...(contributionIds.length === 0 ? {} : { ':ids': new Set(contributionIds) }),
          ...(photoIds.length === 0 ? {} : { ':photos': new Set(photoIds) }),
        },
      }),
    );
  }

  public async tombstoneIds(user: UserId): Promise<{ readonly contributionIds: readonly string[]; readonly photoIds: readonly string[]; readonly contributorCode?: string | undefined }> {
    const parsed = TombstoneIds.safeParse((await getItem(this.#ctx, tombstoneKey(user))) ?? {});
    if (!parsed.success) throw new CorruptItemError('stored account tombstone is invalid');
    const { contributionIds, contributionPhotoIds, contributorCode } = parsed.data;
    return { contributionIds: [...(contributionIds ?? [])].sort(), photoIds: [...(contributionPhotoIds ?? [])].sort(), contributorCode };
  }
}
