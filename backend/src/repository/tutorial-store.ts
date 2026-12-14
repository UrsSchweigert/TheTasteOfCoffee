// The brew tutorials the operator manages (M10-T13; ADR 0092 points 2, 3 and 4; ADR 0082 amended). The only module
// that builds the keys of a tutorial item and the only one that writes them. It shares nothing with the app's
// Repository, takes the operator's id as an argument from the validated token, and holds no S3 code: the routes
// (src/admin/tutorial-api.ts) read and write the photo objects and this module the items.
//
// Items (docs/05-system-design.md, Data model; keys in keys.ts):
// - `TUTORIAL#<method>` / `PUBLISHED`: what the app gets. Absent until the method is first published: the seed shows.
// - `TUTORIAL#<method>` / `DRAFT`: the operator's working copy, started as a copy of the published state or the seed.
//   `base_revision` is the revision it started from; `version` counts its writes.
// - `TUTORIAL#<method>` / `REV#<revision>`: a copy of every published revision, written once, never changed.
// - `TUTORIALS` / `REVISION`: the one global counter. Every publish adds one; the method's revision is the counter value
//   at its publish, so a method's revision names exactly one publish.
// - `TUTORIAL_PICTURE#<photoId>` / `META`: written at publish for each picture the revision references first; the app's
//   picture route serves only ids that have one. A picture a later revision dropped still answers, until the operator
//   withdraws it (M10-T26a): the withdrawal deletes this item, and only the withdrawal does.
// - `TUTORIAL_UPLOAD#<photoId>` / `META`: the method and step an upload target was issued for, and its state.
// - `TUTORIAL_CONFIRM#<id>` / `META`: the dry run of a publish or of a picture withdrawal (10 minutes, single use, TTL). A
//   withdrawal's carries `action: withdraw_picture` and the photo id; a publish's has no action. Neither is accepted for the other.
//
// The methods and the steps come from contracts/reference (src/tutorials/reference.ts). A method outside that file, or
// a step outside the method's list, has no item and no way in: the store refuses before it builds a key. A published
// method never loses a step: every draft and every publish carries exactly the reference list.
//
// Every write is one TransactWriteItems with its audit record (ids only, never the text; audit v6) and conditions on
// the versions it read, so two requests that race cannot both win; the loser reads again, up to ATTEMPTS times.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { AuditRecordSchema, NO_RULE_VERSION } from '../audit/writer.ts';
import type { AuditRecord } from '../audit/writer.ts';
import { IdSchema, TutorialMethodIdSchema, TutorialStepIdSchema } from '../generated/admin.ts';
import type { Effect } from '../generated/admin.ts';
import type { AuditDecision } from '../generated/audit.ts';
import { newUlid } from '../ids/ulid.ts';
import { checkStep, isRefused, seedOf, TUTORIAL_METHODS } from '../tutorials/reference.ts';
import type { SeedStep, TextRefusal } from '../tutorials/reference.ts';
import { baselineOf, differenceOf, hasDifference, sameStepList } from '../tutorials/state.ts';
import type { DraftTutorial, MethodTutorial, PublishedTutorial, TutorialStepState } from '../tutorials/state.ts';
import { auditItemsOf } from './audit-repository.ts';
import { CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import { tutorialConfirmationKey, tutorialCounterKey, tutorialDraftKey, tutorialPictureKey, tutorialPublishedKey, tutorialRevisionKey, tutorialUploadKey } from './keys.ts';

/** A dry run's confirmation is valid this long (the admin contract: 10 minutes). */
export const TUTORIAL_CONFIRMATION_TTL_MS = 10 * 60 * 1000;
/** The table's TTL deletes a spent or expired confirmation this long after its expiry. */
const CONFIRMATION_GRACE_SECONDS = 60 * 60;
/** An upload target item is kept this long (its photo is complete within minutes; the item lets a repeat of `complete` be a no-op). */
export const TUTORIAL_UPLOAD_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Reads that raced another write are repeated this often. */
const ATTEMPTS = 3;

type Item = Record<string, unknown>;

const ITEM_TYPE = {
  published: 'TUTORIAL_PUBLISHED',
  revision: 'TUTORIAL_REVISION',
  draft: 'TUTORIAL_DRAFT',
  counter: 'TUTORIAL_COUNTER',
  picture: 'TUTORIAL_PICTURE',
  upload: 'TUTORIAL_UPLOAD',
  confirmation: 'TUTORIAL_CONFIRMATION',
} as const;

const StepItem = z.strictObject({ step_id: TutorialStepIdSchema, text_en: z.string().min(1), text_de: z.string().min(1), photo_id: IdSchema.optional() });
const PublishedItem = z.looseObject({
  method_id: TutorialMethodIdSchema,
  revision: z.int().min(1).max(1_000_000),
  published_at: z.string(),
  hero_photo_id: IdSchema.optional(),
  steps: z.array(StepItem).min(1).max(8),
});
const DraftItem = z.looseObject({
  method_id: TutorialMethodIdSchema,
  base_revision: z.int().min(0).max(1_000_000),
  version: z.int().min(1),
  hero_photo_id: IdSchema.optional(),
  steps: z.array(StepItem).min(1).max(8),
});
const CounterItem = z.looseObject({ value: z.int().min(0).max(1_000_000) });
const UploadItem = z.looseObject({
  photo_id: IdSchema,
  method_id: TutorialMethodIdSchema,
  step_id: TutorialStepIdSchema.optional(),
  state: z.enum(['pending', 'complete']),
});
/** The action a withdrawal's confirmation names; a publish's confirmation names none. */
const WITHDRAW_ACTION = 'withdraw_picture';
const PictureItem = z.looseObject({ photo_id: IdSchema, method_id: TutorialMethodIdSchema });
const WithdrawConfirmationItem = z.looseObject({
  action: z.literal(WITHDRAW_ACTION),
  operator_id: z.string(),
  method_id: TutorialMethodIdSchema,
  photo_id: IdSchema,
  expected_revision: z.int().min(0),
  /** The draft's version at the dry run; 0 when there was no draft. */
  draft_version: z.int().min(0),
  expires_at_ms: z.int(),
});
const ConfirmationItem = z.looseObject({
  operator_id: z.string(),
  method_id: TutorialMethodIdSchema,
  expected_revision: z.int().min(0),
  draft_version: z.int().min(1),
  expires_at_ms: z.int(),
});

type StepRecord = z.infer<typeof StepItem>;

const stepOf = (step: StepRecord): TutorialStepState => ({ stepId: step.step_id, textEn: step.text_en, textDe: step.text_de, ...(step.photo_id === undefined ? {} : { photoId: step.photo_id }) });
const recordOf = (step: TutorialStepState): StepRecord => ({ step_id: step.stepId, text_en: step.textEn, text_de: step.textDe, ...(step.photoId === undefined ? {} : { photo_id: step.photoId }) });

function isCancelledByCondition(error: unknown): boolean {
  if (error instanceof ConditionalCheckFailedException) return true;
  return error instanceof TransactionCanceledException && (error.CancellationReasons ?? []).some((reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict');
}

// ---- what the routes get back ----

/** The state of a method after a write, or why nothing was written. */
export type TutorialWrite =
  | { readonly kind: 'ok'; readonly method: MethodTutorial }
  /** An unknown method or a step that is not in the method's list, or an unknown upload target. */
  | { readonly kind: 'not_found' }
  /** The published revision moved since `base_revision`, or the draft is based on an older one. Nothing changed. */
  | { readonly kind: 'conflict' }
  /** A text is refused by the shared checker. Reason ids only; nothing changed. */
  | { readonly kind: 'refused'; readonly reasons: TextRefusal };

export interface StepTexts {
  readonly baseRevision: number;
  readonly textEn: string;
  readonly textDe: string;
}

/** Where a photo goes: a step's, or (no step id) the method's hero picture. */
export interface PhotoTarget {
  readonly stepId?: string | undefined;
}

export type IssueTarget<T> =
  | { readonly kind: 'ok'; readonly photoId: string; readonly value: T }
  | { readonly kind: 'not_found' }
  /** The photo id is of a photo that is already complete. */
  | { readonly kind: 'refused' }
  /** The presigner could not make a target. Nothing was written. */
  | { readonly kind: 'unavailable' };

export type FoundUpload =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'found'; readonly target: PhotoTarget; readonly state: 'pending' | 'complete' };

export type PublishDryRun =
  | { readonly kind: 'ok'; readonly confirmationId: string; readonly expiresAt: string; readonly effect: Effect }
  | { readonly kind: 'not_found' }
  /** A stale revision, no draft, a text missing or refused, the seed kept in one language only, or nothing to publish: 409. */
  | { readonly kind: 'refused' };

export type PublishApplied =
  | { readonly kind: 'ok'; readonly auditId: string; readonly revision: number }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'refused' };

/** The dry run of a picture withdrawal (M10-T26a). */
export type WithdrawDryRun =
  | { readonly kind: 'ok'; readonly confirmationId: string; readonly expiresAt: string; readonly effect: Effect }
  /** An unknown method, or the picture is not a published picture of this method (never published, already withdrawn, another method's). */
  | { readonly kind: 'not_found' }
  /** The revision is stale. */
  | { readonly kind: 'refused' };

export type WithdrawApplied =
  /** `revision` is the method's new published revision when the published state changed, else undefined. */
  | { readonly kind: 'ok'; readonly auditId: string; readonly revision?: number | undefined }
  | { readonly kind: 'not_found' }
  /** A refused confirmation, a stale revision, or the published state or the draft changed after the dry run. */
  | { readonly kind: 'refused' };

/** What the admin tutorial routes need of the table. A fake of it is enough for the route tests. */
export interface TutorialAdminStore {
  /** Undefined for a method that is not in the reference file. */
  readMethod(method: string): Promise<MethodTutorial | undefined>;
  /** Every method, in the order of the reference file, and the global revision. */
  listMethods(): Promise<{ readonly revision: number; readonly methods: readonly MethodTutorial[] }>;
  saveStep(operator: string, method: string, stepId: string, texts: StepTexts): Promise<TutorialWrite>;
  clearPhoto(operator: string, method: string, target: PhotoTarget): Promise<TutorialWrite>;
  discardDraft(operator: string, method: string): Promise<TutorialWrite>;
  issueUpload<T>(method: string, request: { readonly stepId?: string | undefined; readonly photoId?: string | undefined }, presign: (photoId: string, issuedAt: Date) => Promise<T | undefined>): Promise<IssueTarget<T>>;
  findUpload(method: string, photoId: string): Promise<FoundUpload>;
  /** Sets the photo in the draft and marks the upload complete, in one transaction. A repeat changes nothing. */
  completeUpload(operator: string, method: string, photoId: string): Promise<TutorialWrite>;
  dryRunPublish(operator: string, method: string, expectedRevision: number): Promise<PublishDryRun>;
  publish(operator: string, method: string, expectedRevision: number, confirmationId: string): Promise<PublishApplied>;
  dryRunWithdrawPicture(operator: string, method: string, photoId: string, expectedRevision: number): Promise<WithdrawDryRun>;
  withdrawPicture(operator: string, method: string, photoId: string, expectedRevision: number, confirmationId: string): Promise<WithdrawApplied>;
}

/** What the app routes need of the table (src/api/tutorials.ts). */
export interface TutorialReadStore {
  /** The published methods and the global revision. A method never published is absent. */
  readPublished(): Promise<{ readonly revision: number; readonly methods: readonly (PublishedTutorial & { readonly methodId: string })[] }>;
  /** Whether a published revision references the picture (the reverse pointer exists). */
  isPublishedPicture(photoId: string): Promise<boolean>;
}

export interface TutorialStoreOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

type Edit = (current: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] }) =>
  | { readonly kind: 'change'; readonly heroPhotoId?: string | undefined; readonly steps: readonly TutorialStepState[] }
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'refused'; readonly reasons: TextRefusal };

export class TutorialStore implements TutorialAdminStore, TutorialReadStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: TutorialStoreOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  // ---- reads ----

  async #get(key: { pk: string; sk: string }): Promise<Item | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return result.Item;
  }

  async #published(method: string, seed: readonly SeedStep[]): Promise<PublishedTutorial | undefined> {
    const item = await this.#get(tutorialPublishedKey(method));
    if (item === undefined) return undefined;
    const parsed = PublishedItem.safeParse(item);
    if (!parsed.success || parsed.data.method_id !== method || !sameStepList(seed, parsed.data.steps.map(stepOf))) throw new CorruptItemError('stored tutorial is invalid');
    const { data } = parsed;
    return { revision: data.revision, publishedAt: data.published_at, ...(data.hero_photo_id === undefined ? {} : { heroPhotoId: data.hero_photo_id }), steps: data.steps.map(stepOf) };
  }

  async #draft(method: string, seed: readonly SeedStep[]): Promise<DraftTutorial | undefined> {
    const item = await this.#get(tutorialDraftKey(method));
    if (item === undefined) return undefined;
    const parsed = DraftItem.safeParse(item);
    if (!parsed.success || parsed.data.method_id !== method || !sameStepList(seed, parsed.data.steps.map(stepOf))) throw new CorruptItemError('stored tutorial draft is invalid');
    const { data } = parsed;
    return { baseRevision: data.base_revision, version: data.version, ...(data.hero_photo_id === undefined ? {} : { heroPhotoId: data.hero_photo_id }), steps: data.steps.map(stepOf) };
  }

  async #counter(): Promise<number> {
    const item = await this.#get(tutorialCounterKey());
    if (item === undefined) return 0;
    const parsed = CounterItem.safeParse(item);
    if (!parsed.success) throw new CorruptItemError('stored tutorial counter is invalid');
    return parsed.data.value;
  }

  async #read(method: string): Promise<MethodTutorial | undefined> {
    const seed = seedOf(method);
    if (seed.length === 0 || !(TUTORIAL_METHODS as readonly string[]).includes(method)) return undefined;
    const [published, draft] = await Promise.all([this.#published(method, seed), this.#draft(method, seed)]);
    return { methodId: method, seed, ...(published === undefined ? {} : { published }), ...(draft === undefined ? {} : { draft }) };
  }

  public readMethod(method: string): Promise<MethodTutorial | undefined> {
    return this.#read(method);
  }

  public async listMethods(): Promise<{ revision: number; methods: MethodTutorial[] }> {
    const [revision, methods] = await Promise.all([this.#counter(), Promise.all(TUTORIAL_METHODS.map((method) => this.#read(method)))]);
    return { revision, methods: methods.filter((method): method is MethodTutorial => method !== undefined) };
  }

  public async readPublished(): Promise<{ revision: number; methods: (PublishedTutorial & { methodId: string })[] }> {
    // Published items only: a draft is never read for the app.
    // The revision (and so the ETag) is the highest revision among the items actually read, never a separate counter read, so
    // the number can not run ahead of the content it labels.
    const methods = await Promise.all(TUTORIAL_METHODS.map(async (method) => ({ method, published: await this.#published(method, seedOf(method)) })));
    const revision = methods.reduce((highest, { published }) => Math.max(highest, published?.revision ?? 0), 0);
    return { revision, methods: methods.flatMap(({ method, published }) => (published === undefined ? [] : [{ ...published, methodId: method }])) };
  }

  public async isPublishedPicture(photoId: string): Promise<boolean> {
    if (!IdSchema.safeParse(photoId).success) return false;
    return (await this.#get(tutorialPictureKey(photoId))) !== undefined;
  }

  // ---- audit and transactions ----

  #audit(operator: string, method: string, decision: AuditDecision, counts?: { readonly applied: number }): AuditRecord {
    const at = this.#now();
    return AuditRecordSchema.parse({
      audit_id: newUlid(at.getTime()),
      at: at.toISOString(),
      actor: 'operator',
      process_id: 'tutorials',
      subject_kind: 'tutorial_method',
      subject_id: method,
      mode: 'decided',
      decision_id: decision,
      reason_id: 'none',
      version: NO_RULE_VERSION,
      ...(counts === undefined ? {} : { counts }),
      operator_id: operator,
    });
  }

  #auditPuts(record: AuditRecord): Item[] {
    return auditItemsOf(record).map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }));
  }

  /** One TransactWriteItems; a failed condition is `false` and nothing was written. */
  async #commit(items: readonly Item[]): Promise<boolean> {
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: items as never }));
      return true;
    } catch (error) {
      if (isCancelledByCondition(error)) return false;
      throw error;
    }
  }

  /** The condition that holds while the published item is at `revision` (0: there is none). */
  #publishedIs(method: string, revision: number): Item {
    return {
      ConditionCheck: {
        TableName: this.#table,
        Key: tutorialPublishedKey(method),
        ...(revision === 0
          ? { ConditionExpression: 'attribute_not_exists(pk)' }
          : { ConditionExpression: '#revision = :revision', ExpressionAttributeNames: { '#revision': 'revision' }, ExpressionAttributeValues: { ':revision': revision } }),
      },
    };
  }

  // ---- the draft ----

  /**
   * One change to a method's draft. Reads the state, applies `edit` to the draft (or to a copy of the published state or
   * the seed when there is no draft), and writes the draft, its audit record and a check that the published revision did
   * not move, in one transaction. `base` is the published revision the caller saw, when it sent one.
   */
  async #mutate(operator: string, method: string, decision: AuditDecision, base: number | undefined, edit: Edit, extra: (read: MethodTutorial) => Item[] = () => []): Promise<TutorialWrite> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const read = await this.#read(method);
      if (read === undefined) return { kind: 'not_found' };
      const revision = read.published?.revision ?? 0;
      if ((base !== undefined && base !== revision) || (read.draft !== undefined && read.draft.baseRevision !== revision)) return { kind: 'conflict' };
      const edited = edit(read.draft ?? baselineOf(read));
      if (edited.kind === 'refused') return edited;
      if (edited.kind === 'unchanged') return { kind: 'ok', method: read };
      const next: DraftTutorial = { baseRevision: revision, version: (read.draft?.version ?? 0) + 1, ...(edited.heroPhotoId === undefined ? {} : { heroPhotoId: edited.heroPhotoId }), steps: edited.steps };
      const record = this.#audit(operator, method, decision);
      const draftItem: Item = {
        ...tutorialDraftKey(method),
        type: ITEM_TYPE.draft,
        method_id: method,
        base_revision: next.baseRevision,
        version: next.version,
        updated_at: record.at,
        ...(next.heroPhotoId === undefined ? {} : { hero_photo_id: next.heroPhotoId }),
        steps: next.steps.map(recordOf),
      };
      const write: Item =
        read.draft === undefined
          ? { Put: { TableName: this.#table, Item: draftItem, ConditionExpression: 'attribute_not_exists(pk)' } }
          : { Put: { TableName: this.#table, Item: draftItem, ConditionExpression: '#version = :version', ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':version': read.draft.version } } };
      if (await this.#commit([write, this.#publishedIs(method, revision), ...extra(read), ...this.#auditPuts(record)])) return { kind: 'ok', method: { ...read, draft: next } };
    }
    throw new WriteConflictError('the tutorial kept changing during the write');
  }

  public saveStep(operator: string, method: string, stepId: string, texts: StepTexts): Promise<TutorialWrite> {
    const seed = seedOf(method);
    const step = seed.find((candidate) => candidate.stepId === stepId);
    if (step === undefined) return Promise.resolve({ kind: 'not_found' });
    // The shared checker decides; the safety flag is the reference file's, never a request's. Refused texts change nothing.
    const refusal = checkStep(method, step.safety, texts.textEn, texts.textDe);
    return this.#mutate(operator, method, 'tutorial_draft_saved', texts.baseRevision, (current) => {
      if (isRefused(refusal)) return { kind: 'refused', reasons: refusal };
      const steps = current.steps.map((candidate) => (candidate.stepId === stepId ? { ...candidate, textEn: texts.textEn, textDe: texts.textDe } : candidate));
      return { kind: 'change', heroPhotoId: current.heroPhotoId, steps };
    });
  }

  /** The state with the photo of `target` set (`photoId`) or cleared (undefined). */
  #withPhoto(target: PhotoTarget, photoId: string | undefined): Edit {
    return (current) => {
      if (target.stepId === undefined) {
        return current.heroPhotoId === photoId ? { kind: 'unchanged' } : { kind: 'change', heroPhotoId: photoId, steps: current.steps };
      }
      const step = current.steps.find((candidate) => candidate.stepId === target.stepId);
      if (step === undefined || step.photoId === photoId) return { kind: 'unchanged' };
      const steps = current.steps.map((candidate) =>
        candidate.stepId === target.stepId ? { stepId: candidate.stepId, textEn: candidate.textEn, textDe: candidate.textDe, ...(photoId === undefined ? {} : { photoId }) } : candidate,
      );
      return { kind: 'change', heroPhotoId: current.heroPhotoId, steps };
    };
  }

  public clearPhoto(operator: string, method: string, target: PhotoTarget): Promise<TutorialWrite> {
    if (target.stepId !== undefined && !seedOf(method).some((step) => step.stepId === target.stepId)) return Promise.resolve({ kind: 'not_found' });
    return this.#mutate(operator, method, 'tutorial_photo_removed', undefined, this.#withPhoto(target, undefined));
  }

  public async discardDraft(operator: string, method: string): Promise<TutorialWrite> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const read = await this.#read(method);
      if (read === undefined) return { kind: 'not_found' };
      // No draft: nothing to throw away and nothing to record.
      if (read.draft === undefined) return { kind: 'ok', method: read };
      const record = this.#audit(operator, method, 'tutorial_draft_discarded');
      const gone: Item = {
        Delete: { TableName: this.#table, Key: tutorialDraftKey(method), ConditionExpression: '#version = :version', ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':version': read.draft.version } },
      };
      if (await this.#commit([gone, ...this.#auditPuts(record)])) {
        return { kind: 'ok', method: { methodId: read.methodId, seed: read.seed, ...(read.published === undefined ? {} : { published: read.published }) } };
      }
    }
    throw new WriteConflictError('the tutorial draft kept changing during the write');
  }

  // ---- photos ----

  public async issueUpload<T>(method: string, request: { stepId?: string | undefined; photoId?: string | undefined }, presign: (photoId: string, issuedAt: Date) => Promise<T | undefined>): Promise<IssueTarget<T>> {
    const seed = seedOf(method);
    if (seed.length === 0) return { kind: 'not_found' };
    if (request.stepId !== undefined && !seed.some((step) => step.stepId === request.stepId)) return { kind: 'not_found' };
    const at = this.#now();
    if (request.photoId !== undefined) {
      // A retry: the id must be one this method issued for this same target, and not yet complete. A new target for the same id.
      const found = await this.findUpload(method, request.photoId);
      if (found.kind === 'not_found' || found.target.stepId !== request.stepId) return { kind: 'not_found' };
      if (found.state === 'complete') return { kind: 'refused' };
      const value = await presign(request.photoId, at);
      return value === undefined ? { kind: 'unavailable' } : { kind: 'ok', photoId: request.photoId, value };
    }
    const photoId = newUlid(at.getTime());
    const value = await presign(photoId, at);
    if (value === undefined) return { kind: 'unavailable' };
    const item: Item = {
      ...tutorialUploadKey(photoId),
      type: ITEM_TYPE.upload,
      photo_id: photoId,
      method_id: method,
      ...(request.stepId === undefined ? {} : { step_id: request.stepId }),
      state: 'pending',
      issued_at: at.toISOString(),
      expires_at: Math.floor(at.getTime() / 1000) + TUTORIAL_UPLOAD_TTL_SECONDS,
    };
    if (!(await this.#commit([{ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }]))) throw new WriteConflictError('the upload target id was taken');
    return { kind: 'ok', photoId, value };
  }

  public async findUpload(method: string, photoId: string): Promise<FoundUpload> {
    if (!IdSchema.safeParse(photoId).success || !(TUTORIAL_METHODS as readonly string[]).includes(method)) return { kind: 'not_found' };
    const item = await this.#get(tutorialUploadKey(photoId));
    if (item === undefined) return { kind: 'not_found' };
    const parsed = UploadItem.safeParse(item);
    if (!parsed.success) throw new CorruptItemError('stored tutorial upload is invalid');
    // Another method's target is not found here: the path names the method it was issued for.
    if (parsed.data.method_id !== method) return { kind: 'not_found' };
    return { kind: 'found', target: parsed.data.step_id === undefined ? {} : { stepId: parsed.data.step_id }, state: parsed.data.state };
  }

  public async completeUpload(operator: string, method: string, photoId: string): Promise<TutorialWrite> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const found = await this.findUpload(method, photoId);
      if (found.kind === 'not_found') return { kind: 'not_found' };
      if (found.state === 'complete') {
        // A repeat: nothing changes and nothing is recorded.
        const read = await this.#read(method);
        return read === undefined ? { kind: 'not_found' } : { kind: 'ok', method: read };
      }
      const marked = (): Item[] => [
        {
          Update: {
            TableName: this.#table,
            Key: tutorialUploadKey(photoId),
            // The TTL of a pending target ends with it: a completed upload is kept (the operator's preview reads it).
            UpdateExpression: 'SET #state = :complete REMOVE expires_at',
            ConditionExpression: '#state = :pending',
            ExpressionAttributeNames: { '#state': 'state' },
            ExpressionAttributeValues: { ':complete': 'complete', ':pending': 'pending' },
          },
        },
      ];
      const written = await this.#mutate(operator, method, 'tutorial_photo_set', undefined, this.#withPhoto(found.target, photoId), marked);
      // A write that lost to a repeat of the same completion reads again and finds it complete.
      if (written.kind !== 'ok') return written;
      const after = await this.findUpload(method, photoId);
      if (after.kind === 'found' && after.state === 'complete') return written;
    }
    throw new WriteConflictError('the tutorial upload kept changing during the write');
  }

  // ---- publish ----

  /** Why a draft cannot be published as it is, or undefined. Pure over what was read. */
  #publishProblem(read: MethodTutorial, expectedRevision: number): 'refused' | undefined {
    const revision = read.published?.revision ?? 0;
    const { draft } = read;
    if (draft === undefined || expectedRevision !== revision || draft.baseRevision !== revision) return 'refused';
    if (!sameStepList(read.seed, draft.steps)) return 'refused';
    for (const [index, step] of draft.steps.entries()) {
      const seed = read.seed[index];
      if (seed === undefined) return 'refused';
      // Both languages must be present, and each text must still pass the shared checker.
      if (step.textEn.trim() === '' || step.textDe.trim() === '' || isRefused(checkStep(read.methodId, seed.safety, step.textEn, step.textDe))) return 'refused';
      // A step may keep the shipped text in one language only if the other language is also the shipped text (ADR 0092 point 4).
      if ((step.textEn === seed.textEn) !== (step.textDe === seed.textDe)) return 'refused';
    }
    return hasDifference(differenceOf(baselineOf(read), draft)) ? undefined : 'refused';
  }

  public async dryRunPublish(operator: string, method: string, expectedRevision: number): Promise<PublishDryRun> {
    const read = await this.#read(method);
    if (read === undefined) return { kind: 'not_found' };
    if (this.#publishProblem(read, expectedRevision) !== undefined || read.draft === undefined) return { kind: 'refused' };
    const difference = differenceOf(baselineOf(read), read.draft);
    const counter = await this.#counter();
    const now = this.#now();
    const confirmationId = newUlid(now.getTime());
    const expiresAtMs = now.getTime() + TUTORIAL_CONFIRMATION_TTL_MS;
    const item: Item = {
      ...tutorialConfirmationKey(confirmationId),
      type: ITEM_TYPE.confirmation,
      operator_id: operator,
      method_id: method,
      expected_revision: expectedRevision,
      draft_version: read.draft.version,
      expires_at_ms: expiresAtMs,
      expires_at: Math.floor(expiresAtMs / 1000) + CONFIRMATION_GRACE_SECONDS,
    };
    if (!(await this.#commit([{ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }]))) throw new WriteConflictError('the confirmation id was taken');
    return {
      kind: 'ok',
      confirmationId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      // Counts only, never text.
      effect: { items_affected: difference.stepsChanged, texts_changed: difference.textsChanged, photos_changed: difference.photosChanged, heroes_changed: difference.heroChanged, to_revision: counter + 1 },
    };
  }

  public async publish(operator: string, method: string, expectedRevision: number, confirmationId: string): Promise<PublishApplied> {
    if (!IdSchema.safeParse(confirmationId).success) return { kind: 'refused' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const read = await this.#read(method);
      if (read === undefined) return { kind: 'not_found' };
      const confirmation = await this.#get(tutorialConfirmationKey(confirmationId));
      let confirmed: z.infer<typeof ConfirmationItem> | undefined;
      // A withdrawal's confirmation is never one of a publish.
      if (confirmation?.action !== undefined) return { kind: 'refused' };
      if (confirmation !== undefined) {
        const parsed = ConfirmationItem.safeParse(confirmation);
        if (!parsed.success) throw new CorruptItemError('stored tutorial confirmation is invalid');
        confirmed = parsed.data;
      }
      const now = this.#now();
      // The confirmation is this operator's, this method's, this revision's and this draft version's, and not expired.
      const { draft } = read;
      if (confirmed?.operator_id !== operator || confirmed.method_id !== method || confirmed.expected_revision !== expectedRevision || confirmed.expires_at_ms <= now.getTime()) return { kind: 'refused' };
      if (draft?.version !== confirmed.draft_version || this.#publishProblem(read, expectedRevision) !== undefined) return { kind: 'refused' };

      const counter = await this.#counter();
      const revision = counter + 1;
      const known = new Set([...baselineOf(read).steps.map((step) => step.photoId), baselineOf(read).heroPhotoId]);
      const pictures = [...new Set([...draft.steps.map((step) => step.photoId), draft.heroPhotoId])].filter((photoId): photoId is string => photoId !== undefined && !known.has(photoId));
      const difference = differenceOf(baselineOf(read), draft);
      const record = this.#audit(operator, method, 'tutorial_published', { applied: difference.stepsChanged + difference.heroChanged });
      const body = {
        method_id: method,
        revision,
        published_at: now.toISOString(),
        ...(draft.heroPhotoId === undefined ? {} : { hero_photo_id: draft.heroPhotoId }),
        steps: draft.steps.map(recordOf),
      };
      const items: Item[] = [
        {
          Delete: {
            TableName: this.#table,
            Key: tutorialConfirmationKey(confirmationId),
            ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(#action) AND #operator = :operator AND #method = :method AND #expires > :now',
            ExpressionAttributeNames: { '#action': 'action', '#operator': 'operator_id', '#method': 'method_id', '#expires': 'expires_at_ms' },
            ExpressionAttributeValues: { ':operator': operator, ':method': method, ':now': now.getTime() },
          },
        },
        // The draft is consumed: it must still be the version the dry run saw.
        { Delete: { TableName: this.#table, Key: tutorialDraftKey(method), ConditionExpression: '#version = :version', ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':version': draft.version } } },
        // The next revision of the method, conditional on the revision the operator saw.
        {
          Put: {
            TableName: this.#table,
            Item: { ...tutorialPublishedKey(method), type: ITEM_TYPE.published, ...body },
            ...(expectedRevision === 0
              ? { ConditionExpression: 'attribute_not_exists(pk)' }
              : { ConditionExpression: '#revision = :revision', ExpressionAttributeNames: { '#revision': 'revision' }, ExpressionAttributeValues: { ':revision': expectedRevision } }),
          },
        },
        // Exactly one copy of the revision.
        { Put: { TableName: this.#table, Item: { ...tutorialRevisionKey(method, revision), type: ITEM_TYPE.revision, ...body }, ConditionExpression: 'attribute_not_exists(pk)' } },
        // The global counter goes up by one, from the value read.
        {
          Put: {
            TableName: this.#table,
            Item: { ...tutorialCounterKey(), type: ITEM_TYPE.counter, value: revision },
            ...(counter === 0
              ? { ConditionExpression: 'attribute_not_exists(pk)' }
              : { ConditionExpression: '#value = :value', ExpressionAttributeNames: { '#value': 'value' }, ExpressionAttributeValues: { ':value': counter } }),
          },
        },
        // The reverse pointer of each picture first published here.
        ...pictures.map((photoId) => ({
          Put: { TableName: this.#table, Item: { ...tutorialPictureKey(photoId), type: ITEM_TYPE.picture, photo_id: photoId, method_id: method, revision } },
        })),
        ...this.#auditPuts(record),
      ];
      // A transaction that fails here either lost to another publish (the counter moved: read again) or to a change of the
      // draft or the confirmation (the next read refuses).
      if (await this.#commit(items)) return { kind: 'ok', auditId: record.audit_id, revision };
    }
    return { kind: 'refused' };
  }

  // ---- withdrawing a published picture (M10-T26a) ----

  /** The method the picture's reverse pointer names, or undefined when there is none. */
  async #pictureMethod(photoId: string): Promise<string | undefined> {
    if (!IdSchema.safeParse(photoId).success) return undefined;
    const item = await this.#get(tutorialPictureKey(photoId));
    if (item === undefined) return undefined;
    const parsed = PictureItem.safeParse(item);
    if (!parsed.success || parsed.data.photo_id !== photoId) throw new CorruptItemError('stored tutorial picture is invalid');
    return parsed.data.method_id;
  }

  /**
   * What a withdrawal changes, from what was read: the published state and the draft without the picture (undefined when
   * they do not show it), and the counts. Pure.
   */
  #withdrawalOf(read: MethodTutorial, photoId: string): {
    readonly published?: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] } | undefined;
    readonly draft?: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] } | undefined;
    readonly photosChanged: number;
    readonly heroChanged: number;
    readonly references: number;
  } {
    const without = (state: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] }): { readonly state: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] }; readonly steps: number; readonly hero: number } => {
      const steps = state.steps.filter((step) => step.photoId === photoId).length;
      const hero = state.heroPhotoId === photoId ? 1 : 0;
      return {
        state: {
          ...(state.heroPhotoId === undefined || state.heroPhotoId === photoId ? {} : { heroPhotoId: state.heroPhotoId }),
          steps: state.steps.map((step) => (step.photoId === photoId ? { stepId: step.stepId, textEn: step.textEn, textDe: step.textDe } : step)),
        },
        steps,
        hero,
      };
    };
    const published = read.published === undefined ? undefined : without(read.published);
    const draft = read.draft === undefined ? undefined : without(read.draft);
    const publishedShows = published !== undefined && published.steps + published.hero > 0;
    const draftShows = draft !== undefined && draft.steps + draft.hero > 0;
    return {
      published: publishedShows ? published.state : undefined,
      draft: draftShows ? draft.state : undefined,
      photosChanged: publishedShows ? published.steps : 0,
      heroChanged: publishedShows ? published.hero : 0,
      references: (published?.steps ?? 0) + (published?.hero ?? 0) + (draft?.steps ?? 0) + (draft?.hero ?? 0),
    };
  }

  public async dryRunWithdrawPicture(operator: string, method: string, photoId: string, expectedRevision: number): Promise<WithdrawDryRun> {
    const read = await this.#read(method);
    if (read === undefined) return { kind: 'not_found' };
    if ((await this.#pictureMethod(photoId)) !== method) return { kind: 'not_found' };
    if (expectedRevision !== (read.published?.revision ?? 0)) return { kind: 'refused' };
    const change = this.#withdrawalOf(read, photoId);
    const counter = change.published === undefined ? undefined : await this.#counter();
    const now = this.#now();
    const confirmationId = newUlid(now.getTime());
    const expiresAtMs = now.getTime() + TUTORIAL_CONFIRMATION_TTL_MS;
    const item: Item = {
      ...tutorialConfirmationKey(confirmationId),
      type: ITEM_TYPE.confirmation,
      action: WITHDRAW_ACTION,
      operator_id: operator,
      method_id: method,
      photo_id: photoId,
      expected_revision: expectedRevision,
      draft_version: read.draft?.version ?? 0,
      expires_at_ms: expiresAtMs,
      expires_at: Math.floor(expiresAtMs / 1000) + CONFIRMATION_GRACE_SECONDS,
    };
    if (!(await this.#commit([{ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }]))) throw new WriteConflictError('the confirmation id was taken');
    return {
      kind: 'ok',
      confirmationId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      // Counts only: the pointer, plus the published item and the draft when they show the picture.
      effect: {
        items_affected: 1 + (change.published === undefined ? 0 : 1) + (change.draft === undefined ? 0 : 1),
        photos_changed: change.photosChanged,
        heroes_changed: change.heroChanged,
        ...(counter === undefined ? {} : { to_revision: counter + 1 }),
      },
    };
  }

  /**
   * Withdraws one published picture in one transaction: deletes its reverse pointer (so the app's picture route is 404),
   * writes the method's next published revision without it when the published state still shows it (a new revision copy and
   * the counter up by one, so the ETag of GET /tutorials moves), and takes it out of the draft (moved onto the new revision
   * when it was based on the one replaced). The object in the bucket stays. The id is never published again: the draft no
   * longer holds it and its upload is complete, so no route can set it again.
   */
  public async withdrawPicture(operator: string, method: string, photoId: string, expectedRevision: number, confirmationId: string): Promise<WithdrawApplied> {
    if (!IdSchema.safeParse(confirmationId).success) return { kind: 'refused' };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const read = await this.#read(method);
      if (read === undefined) return { kind: 'not_found' };
      if ((await this.#pictureMethod(photoId)) !== method) return { kind: 'not_found' };
      const stored = await this.#get(tutorialConfirmationKey(confirmationId));
      const parsed = stored === undefined ? undefined : WithdrawConfirmationItem.safeParse(stored);
      // A publish's confirmation (no action) is not one of a withdrawal.
      if (parsed?.success !== true) return { kind: 'refused' };
      const confirmed = parsed.data;
      const now = this.#now();
      const revision = read.published?.revision ?? 0;
      const draftVersion = read.draft?.version ?? 0;
      if (
        confirmed.operator_id !== operator ||
        confirmed.method_id !== method ||
        confirmed.photo_id !== photoId ||
        confirmed.expected_revision !== expectedRevision ||
        confirmed.expires_at_ms <= now.getTime() ||
        expectedRevision !== revision ||
        confirmed.draft_version !== draftVersion
      ) {
        return { kind: 'refused' };
      }

      const change = this.#withdrawalOf(read, photoId);
      const counter = change.published === undefined ? undefined : await this.#counter();
      const next = counter === undefined ? undefined : counter + 1;
      const record = this.#audit(operator, method, 'tutorial_picture_withdrawn', { applied: change.references });
      const items: Item[] = [
        {
          Delete: {
            TableName: this.#table,
            Key: tutorialConfirmationKey(confirmationId),
            ConditionExpression: 'attribute_exists(pk) AND #action = :action AND #operator = :operator AND #method = :method AND #photo = :photo AND #expires > :now',
            ExpressionAttributeNames: { '#action': 'action', '#operator': 'operator_id', '#method': 'method_id', '#photo': 'photo_id', '#expires': 'expires_at_ms' },
            ExpressionAttributeValues: { ':action': WITHDRAW_ACTION, ':operator': operator, ':method': method, ':photo': photoId, ':now': now.getTime() },
          },
        },
        // The pointer: the app's picture route answers 404 from now on.
        { Delete: { TableName: this.#table, Key: tutorialPictureKey(photoId), ConditionExpression: 'attribute_exists(pk) AND #method = :method', ExpressionAttributeNames: { '#method': 'method_id' }, ExpressionAttributeValues: { ':method': method } } },
      ];
      if (change.published === undefined || counter === undefined || next === undefined) {
        // Only an older revision showed it: the published state must still be the one confirmed.
        items.push(this.#publishedIs(method, revision));
      } else {
        const body = {
          method_id: method,
          revision: next,
          published_at: now.toISOString(),
          ...(change.published.heroPhotoId === undefined ? {} : { hero_photo_id: change.published.heroPhotoId }),
          steps: change.published.steps.map(recordOf),
        };
        items.push(
          { Put: { TableName: this.#table, Item: { ...tutorialPublishedKey(method), type: ITEM_TYPE.published, ...body }, ConditionExpression: '#revision = :revision', ExpressionAttributeNames: { '#revision': 'revision' }, ExpressionAttributeValues: { ':revision': revision } } },
          { Put: { TableName: this.#table, Item: { ...tutorialRevisionKey(method, next), type: ITEM_TYPE.revision, ...body }, ConditionExpression: 'attribute_not_exists(pk)' } },
          {
            Put: {
              TableName: this.#table,
              Item: { ...tutorialCounterKey(), type: ITEM_TYPE.counter, value: next },
              ...(counter === 0
                ? { ConditionExpression: 'attribute_not_exists(pk)' }
                : { ConditionExpression: '#value = :value', ExpressionAttributeNames: { '#value': 'value' }, ExpressionAttributeValues: { ':value': counter } }),
            },
          },
        );
      }
      const { draft } = read;
      const rebase = draft !== undefined && next !== undefined && draft.baseRevision === revision;
      if (draft === undefined) {
        items.push({ ConditionCheck: { TableName: this.#table, Key: tutorialDraftKey(method), ConditionExpression: 'attribute_not_exists(pk)' } });
      } else if (change.draft === undefined && !rebase) {
        items.push({ ConditionCheck: { TableName: this.#table, Key: tutorialDraftKey(method), ConditionExpression: '#version = :version', ExpressionAttributeNames: { '#version': 'version' }, ExpressionAttributeValues: { ':version': draft.version } } });
      } else {
        const state = change.draft ?? draft;
        items.push({
          Put: {
            TableName: this.#table,
            Item: {
              ...tutorialDraftKey(method),
              type: ITEM_TYPE.draft,
              method_id: method,
              base_revision: rebase ? next : draft.baseRevision,
              version: draft.version + 1,
              updated_at: record.at,
              ...(state.heroPhotoId === undefined ? {} : { hero_photo_id: state.heroPhotoId }),
              steps: state.steps.map(recordOf),
            },
            ConditionExpression: '#version = :version',
            ExpressionAttributeNames: { '#version': 'version' },
            ExpressionAttributeValues: { ':version': draft.version },
          },
        });
      }
      items.push(...this.#auditPuts(record));
      // A failed transaction lost to a publish of another method (the counter moved: read again) or to a change of this
      // method, its draft or the confirmation (the next read refuses).
      if (await this.#commit(items)) return { kind: 'ok', auditId: record.audit_id, revision: next };
    }
    return { kind: 'refused' };
  }
}
