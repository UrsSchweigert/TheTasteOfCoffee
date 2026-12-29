// The operator's writes (ADR 0048 point 6, ADR 0051; contracts/admin.openapi.yaml).
// The only module that writes what the admin routes change, and the only one that
// builds the keys of a confirmation, a closed decision and a stored threshold. It
// shares nothing with the app's Repository.
//
// Every write is two steps, as the contract says:
// 1. a dry run reads the current state, changes nothing but the confirmation, and
//    returns what an applied write would change plus a confirmation id. The
//    confirmation (`ADMIN_CONFIRM#<id>`, 10 minutes, TTL) records the operator,
//    the action, a hash of the request body and the state the effect was computed
//    from (the guard);
// 2. the write with that id. One TransactWriteItems holds: the Delete of the
//    confirmation (conditional on its operator, action, body hash and expiry, so a
//    replayed, expired or mismatched id fails and nothing else is written), the
//    change itself (conditional on the guard, so a state that moved since the dry
//    run fails), and the audit record (the same items AuditRepository writes). All
//    or nothing: there is no applied write without its audit record, and no audit
//    record without its write.
//
// A refused write is `{ kind: 'refused' }` (the route answers 409). Invalid
// input that only the stored state can show (a threshold outside its bounds, a
// change that changes nothing, a proposal that is not open) is `invalid` (400);
// an unknown bean, proposal or record is `not_found` (404). The operator's id is
// an argument that the route took from the validated token; nothing here reads
// an identity from anywhere else.
//
// Curated writes (ADR 0069): a maker, an entry draft, a publication and the
// rejection of a submission. Their plans (the items of the transaction, each
// conditional on the state it read, and a fingerprint of that state) are built by
// repository/curated-store.ts; the confirmation holds the fingerprint, an apply that
// finds another state is refused, and the plan's items, the spent confirmation and the
// audit record are one transaction. A decided submission's photos are deleted from S3
// after it, every version; with photos to delete and no photo store configured the
// write fails closed (500, nothing written).
//
// Confirming a `suggest_verify` proposal verifies the bean: one transaction holds the spent
// confirmation, the closing marker of the proposal, the bean item rewritten as verified (conditional on
// it still being unverified and unchanged since the dry run) and the audit record `verify`. The operator
// attributes stay as they are, as Repository.verifyBean leaves them when it is given none; the bean
// leaves the review queue.
//
// The trusted contributor role (ADR 0069 point 4) is a plan of repository/contributor-store.ts, applied the same way; its
// audit record names the admin and the account (also under `AUDIT_SUBJECT#`).
//
// The editorial lists (ADR 0083 point j) are plans of repository/editorial-list-store.ts, applied the same way; their
// audit record names the list id and the admin, never the title, the blurb or a bean id.
//
// Not written here: brand links of the same contract (M7).
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { z } from 'zod';
import { currentThreshold, thresholdInBounds } from '../admin/thresholds.ts';
import { NO_RULE_VERSION } from '../audit/writer.ts';
import { AuditRecordSchema as NewAuditRecordSchema } from '../audit/writer.ts';
import type { AuditRecord as NewAuditRecord } from '../audit/writer.ts';
import { AuditRecordSchema, BeanStateSchema, IdSchema, PlacementIdSchema, PlacementKindSchema, PlacementSchema, RegionIdSchema, SettingIdSchema, ThresholdValueSchema } from '../generated/admin.ts';
import type { BeanStateChange, ContributionRejection, ContributorChange, CuratedEntryEdit, CuratedMakerEdit, CuratedPublication, EditorialListEdit, EditorialListPublication, Effect, OverrideConfirmed, Placement, PlacementEdit, ThresholdChange } from '../generated/admin.ts';
import { AUDIT_REASONS } from '../generated/audit.ts';
import type { AuditDecision, AuditReason, AuditSetting } from '../generated/audit.ts';
import { newUlid, ulidTime } from '../ids/ulid.ts';
import type { AdminPhotoReader, ContributionPhotoDeleter, CuratedPictureWriter, CuratedPictureDiscarder } from '../images/admin-photo-store.ts';
import { jpegDimensions, stripJpeg } from '../images/jpeg.ts';
import { MAX_CATALOGUE_IMAGE_BYTES } from '../images/limits.ts';
import { auditItemsOf } from './audit-repository.ts';
import { AWIN_REMOVED_ITEM_TYPE, AwinDealStore } from './awin-deal-store.ts';
import { ContributorStore } from './contributor-store.ts';
import { CuratedStore } from './curated-store.ts';
import { EditorialListStore } from './editorial-list-store.ts';
import type { Plan } from './curated-store.ts';
import { CorruptItemError, InvalidValuesError } from './errors.ts';
import { adminClosedKey, adminConfirmationKey, auditLogKey, beanMetaKey, moderatedBeanKey, placementRegistryKey, thresholdKey, awinRemovedDealsKey } from './keys.ts';

/** A confirmation is valid this long (the contract: 10 minutes). */
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000;
/** The table's TTL deletes a spent or expired confirmation this long after its expiry (a read still checks the expiry itself). */
const CONFIRMATION_GRACE_SECONDS = 60 * 60;
/** How long a closed marker lives when the record it closes has no expiry of its own: the audit retention plus a margin. */
const CLOSED_FALLBACK_SECONDS = 25 * 31 * 24 * 60 * 60;

/**
 * A removal lasts (ADR 0121 point 5), so an id stays also while a scan does not list its deal. The list is bounded for the
 * item's size only: the newest removals are kept, about 80 KB at most, far below DynamoDB's 400 KB.
 */
export const MAX_REMOVED_DEALS = 2000;

type Item = Record<string, unknown>;
type BeanState = z.infer<typeof BeanStateSchema>;

/** The actions a confirmation can be bound to; one per write route. */
export type AdminAction = 'bean_state' | 'threshold' | 'placement' | 'proposal' | 'override' | 'curated_maker' | 'curated_entry' | 'curated_publication' | 'contribution_rejection' | 'contributor' | 'editorial_list' | 'editorial_list_publication' | 'deal_removal';

/** What a confirmation is bound to besides the operator: the action and a hash of the body without the confirmation id. */
export interface Binding {
  readonly action: AdminAction;
  readonly bodyHash: string;
}

export type DryRunResult =
  | { readonly kind: 'ok'; readonly confirmationId: string; readonly expiresAt: string; readonly effect: Effect }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid' }
  /** The stored state says no (a stale revision, a barcode another bean has, a catalogue-coffee bean, a decided submission): 409. */
  | { readonly kind: 'refused' };

export type ApplyResult =
  /** `createdId`: the bean or maker the write made. `photosLeft`: photos of a decided submission whose S3 deletion failed after the write. */
  | { readonly kind: 'ok'; readonly auditId: string; readonly createdId?: string; readonly photosLeft?: number }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'invalid' }
  /** The confirmation is unknown, spent, expired, another operator's, another action's or another body's, or the state moved since the dry run. */
  | { readonly kind: 'refused' };

export interface ProposalDecisionBody {
  readonly proposal_id: string;
  readonly confirm: boolean;
  readonly reason_id: string;
}

/** The deal a removal names, from the path. */
export interface DealRemovalTarget {
  readonly placement_id: string;
}

export interface OverrideBody {
  readonly overrides: string;
  readonly reason_id: string;
}

/** What the admin write routes need of the table. A fake of it is enough for the route tests. */
export interface AdminWriteStore {
  dryRunBeanState(operator: string, change: BeanStateChange, binding: Binding): Promise<DryRunResult>;
  applyBeanState(operator: string, change: BeanStateChange, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunThreshold(operator: string, change: ThresholdChange, binding: Binding): Promise<DryRunResult>;
  applyThreshold(operator: string, change: ThresholdChange, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunPlacement(operator: string, edit: PlacementEdit, binding: Binding): Promise<DryRunResult>;
  applyPlacement(operator: string, edit: PlacementEdit, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunProposal(operator: string, decision: ProposalDecisionBody, binding: Binding): Promise<DryRunResult>;
  applyProposal(operator: string, decision: ProposalDecisionBody, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunOverride(operator: string, override: OverrideBody, binding: Binding): Promise<DryRunResult>;
  applyOverride(operator: string, override: OverrideConfirmed | (OverrideBody & { confirmation_id?: string }), confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunCuratedMaker(operator: string, edit: CuratedMakerEdit, binding: Binding): Promise<DryRunResult>;
  applyCuratedMaker(operator: string, edit: CuratedMakerEdit, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunCuratedEntry(operator: string, edit: CuratedEntryEdit, binding: Binding): Promise<DryRunResult>;
  applyCuratedEntry(operator: string, edit: CuratedEntryEdit, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunCuratedPublication(operator: string, change: CuratedPublication, binding: Binding): Promise<DryRunResult>;
  applyCuratedPublication(operator: string, change: CuratedPublication, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunContributionRejection(operator: string, rejection: ContributionRejection, binding: Binding): Promise<DryRunResult>;
  applyContributionRejection(operator: string, rejection: ContributionRejection, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunContributor(operator: string, change: ContributorChange, binding: Binding): Promise<DryRunResult>;
  applyContributor(operator: string, change: ContributorChange, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunEditorialList(operator: string, edit: EditorialListEdit, binding: Binding): Promise<DryRunResult>;
  applyEditorialList(operator: string, edit: EditorialListEdit, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunListPublication(operator: string, change: EditorialListPublication, binding: Binding): Promise<DryRunResult>;
  applyListPublication(operator: string, change: EditorialListPublication, confirmationId: string, binding: Binding): Promise<ApplyResult>;
  dryRunDealRemoval(operator: string, removal: DealRemovalTarget, binding: Binding): Promise<DryRunResult>;
  applyDealRemoval(operator: string, removal: DealRemovalTarget, confirmationId: string, binding: Binding): Promise<ApplyResult>;
}

export interface AdminWriteRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  /** Clock, for tests. */
  readonly now?: () => Date;
  /** Deletes a decided submission's photos in S3. Absent: a write that has photos to delete is not made. */
  readonly photos?: ContributionPhotoDeleter | undefined;
  /** Reads a contributor's photo and writes the promoted copy under `catalogue/`. Absent: a save that sets a picture is not made (500). */
  readonly pictures?: (AdminPhotoReader & CuratedPictureWriter & CuratedPictureDiscarder) | undefined;
}

/** The longest edge of a curated picture, in pixels: one stored size (ADR 0069 point 6; no resizer, so a larger photo is refused). */
export const MAX_CURATED_PICTURE_EDGE = 1600;

/** A write that must delete photos was asked for, and no photo store is configured: nothing was written (the route answers 500). */
export class PhotoStoreUnavailableError extends Error {
  public override readonly name = 'PhotoStoreUnavailableError';
}

const ConfirmationItem = z.object({
  operator_id: z.string(),
  action: z.string(),
  body_hash: z.string(),
  expires_at_ms: z.number().int(),
  guard: z.record(z.string(), z.unknown()),
});

const ModerationGuard = z.strictObject({ from: BeanStateSchema });
/** The versions of the stored state a curated plan was built from (curated-store.ts): the apply is refused if they moved. */
const PlanGuard = z.strictObject({ fingerprint: z.string() });
const ThresholdGuard = z.strictObject({ from: ThresholdValueSchema, stored: z.boolean() });
/** `revision` is null when the registry item does not exist, 0 when it exists without a revision. */
const PlacementGuard = z.strictObject({ revision: z.number().int().min(0).nullable() });
/** `from`: the bean's moderation state (hide or block). `read`: the version of the bean item a verify was planned from (`updatedAt`, empty when it has none). */
const ProposalGuard = z.strictObject({ from: BeanStateSchema.optional(), read: z.string().optional() });

const ModeratedItem = z.object({ state: z.enum(['hidden', 'blocked']) });
const RemovalGuard = z.strictObject({ revision: z.number().int().min(0).nullable() });
const RegistryItem = z.object({
  placementIds: z.array(z.string()),
  placements: z.array(z.strictObject({ placementId: PlacementIdSchema, kind: PlacementKindSchema, regionId: RegionIdSchema.optional(), active: z.boolean() })).optional(),
});

const AUDIT_FIELDS = ['audit_id', 'at', 'actor', 'process_id', 'subject_kind', 'subject_id', 'mode', 'decision_id', 'reason_id', 'version', 'counts', 'overrides', 'operator_id', 'shop_kind', 'chain_id'] as const;
/** Decisions of a brand link: they change only through the brand route (ADR 0051), never here. */
const BRAND_LINK_DECISIONS: ReadonlySet<string> = new Set(['suggest_roaster_link', 'link_roaster', 'unlink_roaster']);
/** The state a confirmed proposal of each decision puts the bean in. Any other decision is not confirmed here. */
const PROPOSAL_TARGET: Readonly<Record<string, BeanState>> = { suggest_hide: 'hidden', suggest_block: 'blocked' };

function isKnownReason(reason: string): reason is AuditReason {
  return (AUDIT_REASONS as readonly string[]).includes(reason);
}

/** A confirmed `suggest_hide` never lowers a blocked bean to hidden: the bean keeps its state and the proposal is only closed. */
function effectiveTarget(from: BeanState, target: BeanState): BeanState {
  return from === 'blocked' && target === 'hidden' ? 'blocked' : target;
}

function decisionFor(from: BeanState, to: BeanState): AuditDecision {
  if (to === 'blocked') return 'block';
  if (to === 'hidden') return 'hide';
  return from === 'blocked' ? 'unblock' : 'unhide';
}

function isCancelledByCondition(error: unknown): boolean {
  if (error instanceof ConditionalCheckFailedException) return true;
  return error instanceof TransactionCanceledException && (error.CancellationReasons ?? []).some((reason) => reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict');
}

interface Condition {
  readonly expression: string;
  readonly names?: Record<string, string>;
  readonly values?: Record<string, unknown>;
}

export class AdminWriteRepository implements AdminWriteStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;
  readonly #curated: CuratedStore;
  readonly #contributors: ContributorStore;
  readonly #lists: EditorialListStore;
  readonly #deals: AwinDealStore;
  readonly #photos: ContributionPhotoDeleter | undefined;
  readonly #pictures: (AdminPhotoReader & CuratedPictureWriter & CuratedPictureDiscarder) | undefined;

  public constructor(options: AdminWriteRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
    this.#curated = new CuratedStore({ client: options.client, tableName: options.tableName, now: this.#now });
    this.#contributors = new ContributorStore({ client: options.client, tableName: options.tableName, now: this.#now });
    this.#lists = new EditorialListStore({ client: options.client, tableName: options.tableName, now: this.#now });
    this.#deals = new AwinDealStore({ client: options.client, tableName: options.tableName });
    this.#photos = options.photos;
    this.#pictures = options.pictures;
  }

  // ---- the confirmation ----

  async #issue(operator: string, binding: Binding, guard: Record<string, unknown>, effect: Effect): Promise<DryRunResult> {
    const now = this.#now();
    const confirmationId = newUlid(now.getTime());
    const expiresAtMs = now.getTime() + CONFIRMATION_TTL_MS;
    await this.#client.send(
      new PutCommand({
        TableName: this.#table,
        Item: {
          ...adminConfirmationKey(confirmationId),
          type: 'ADMIN_CONFIRMATION',
          operator_id: operator,
          action: binding.action,
          body_hash: binding.bodyHash,
          expires_at_ms: expiresAtMs,
          guard,
          expires_at: Math.floor(expiresAtMs / 1000) + CONFIRMATION_GRACE_SECONDS,
        },
        ConditionExpression: 'attribute_not_exists(pk)',
      }),
    );
    return { kind: 'ok', confirmationId, expiresAt: new Date(expiresAtMs).toISOString(), effect };
  }

  /** The guard of a confirmation that is this operator's, this action's, this body's and not expired; undefined otherwise. */
  async #guardOf(operator: string, binding: Binding, confirmationId: string): Promise<Record<string, unknown> | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: adminConfirmationKey(confirmationId), ConsistentRead: true }));
    if (result.Item === undefined) return undefined;
    const parsed = ConfirmationItem.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored confirmation is invalid');
    const found = parsed.data;
    if (found.operator_id !== operator || found.action !== binding.action || found.body_hash !== binding.bodyHash || found.expires_at_ms <= this.#now().getTime()) return undefined;
    return found.guard;
  }

  /** The Delete that spends the confirmation inside the transaction; it fails when the confirmation is not exactly as checked. */
  #spend(operator: string, binding: Binding, confirmationId: string): Item {
    return {
      Delete: {
        TableName: this.#table,
        Key: adminConfirmationKey(confirmationId),
        ConditionExpression: 'attribute_exists(pk) AND #operator = :operator AND #action = :action AND #hash = :hash AND #expires > :now',
        ExpressionAttributeNames: { '#operator': 'operator_id', '#action': 'action', '#hash': 'body_hash', '#expires': 'expires_at_ms' },
        ExpressionAttributeValues: { ':operator': operator, ':action': binding.action, ':hash': binding.bodyHash, ':now': this.#now().getTime() },
      },
    };
  }

  #audit(
    operator: string,
    event: { readonly decision: AuditDecision; readonly subject: { readonly kind: NewAuditRecord['subject_kind']; readonly id: string }; readonly reason: string; readonly overrides?: string },
  ): NewAuditRecord | undefined {
    const at = this.#now();
    const parsed = NewAuditRecordSchema.safeParse({
      audit_id: newUlid(at.getTime()),
      at: at.toISOString(),
      actor: 'operator',
      process_id: 'operator_write',
      subject_kind: event.subject.kind,
      subject_id: event.subject.id,
      mode: 'decided',
      decision_id: event.decision,
      reason_id: event.reason,
      version: NO_RULE_VERSION,
      ...(event.overrides === undefined ? {} : { overrides: event.overrides }),
      operator_id: operator,
    });
    return parsed.success ? parsed.data : undefined;
  }

  /** One TransactWriteItems; a condition that fails (spent confirmation, moved state) is `refused`, nothing is written. */
  async #commit(items: readonly Item[]): Promise<boolean> {
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: items as never }));
      return true;
    } catch (error) {
      if (isCancelledByCondition(error)) return false;
      throw error;
    }
  }

  #auditPuts(record: NewAuditRecord): Item[] {
    return auditItemsOf(record).map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } }));
  }

  /** The condition that holds when the bean is in `state` now (visible: no moderation item). */
  #moderationIs(state: BeanState): Condition {
    return state === 'visible' ? { expression: 'attribute_not_exists(pk)' } : { expression: '#state = :state', names: { '#state': 'state' }, values: { ':state': state } };
  }

  async #moderation(beanId: string): Promise<BeanState> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: moderatedBeanKey(beanId), ConsistentRead: true }));
    if (result.Item === undefined) return 'visible';
    const parsed = ModeratedItem.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored moderation item is invalid');
    return parsed.data.state;
  }

  async #beanExists(beanId: string): Promise<boolean> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: beanMetaKey(beanId), ConsistentRead: true, ProjectionExpression: 'pk' }));
    return result.Item !== undefined;
  }

  /** The transaction items that move a bean from `from` to `to`, conditional on `from`, with the audit id and time recorded. */
  #moderate(beanId: string, from: BeanState, to: BeanState, auditId: string, at: string): Item[] {
    const guard = this.#moderationIs(from);
    const key = moderatedBeanKey(beanId);
    const check = { ConditionCheck: { TableName: this.#table, Key: beanMetaKey(beanId), ConditionExpression: 'attribute_exists(pk)' } };
    if (to === 'visible') {
      return [check, { Delete: { TableName: this.#table, Key: key, ConditionExpression: guard.expression, ExpressionAttributeNames: guard.names, ExpressionAttributeValues: guard.values } }];
    }
    return [
      check,
      {
        Put: {
          TableName: this.#table,
          Item: { ...key, type: 'MODERATED_BEAN', state: to, auditId, since: at },
          ConditionExpression: guard.expression,
          ExpressionAttributeNames: guard.names,
          ExpressionAttributeValues: guard.values,
        },
      },
    ];
  }

  // ---- hide, block, show a bean ----

  public async dryRunBeanState(operator: string, change: BeanStateChange, binding: Binding): Promise<DryRunResult> {
    if (!isKnownReason(change.reason_id)) return { kind: 'invalid' };
    if (!(await this.#beanExists(change.bean_id))) return { kind: 'not_found' };
    const from = await this.#moderation(change.bean_id);
    // A change that changes nothing has nothing to confirm.
    if (from === change.state) return { kind: 'invalid' };
    return this.#issue(operator, binding, { from }, { items_affected: 1, from_state: from, to_state: change.state });
  }

  public async applyBeanState(operator: string, change: BeanStateChange, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    if (!isKnownReason(change.reason_id)) return { kind: 'invalid' };
    const stored = await this.#guardOf(operator, binding, confirmationId);
    const guard = ModerationGuard.safeParse(stored);
    if (!guard.success) return { kind: 'refused' };
    const { from } = guard.data;
    if (from === change.state) return { kind: 'refused' };
    if (!(await this.#beanExists(change.bean_id))) return { kind: 'not_found' };
    const record = this.#audit(operator, { decision: decisionFor(from, change.state), subject: { kind: 'bean', id: change.bean_id }, reason: change.reason_id });
    if (record === undefined) return { kind: 'invalid' };
    const done = await this.#commit([this.#spend(operator, binding, confirmationId), ...this.#moderate(change.bean_id, from, change.state, record.audit_id, record.at), ...this.#auditPuts(record)]);
    return done ? { kind: 'ok', auditId: record.audit_id } : { kind: 'refused' };
  }

  // ---- thresholds ----

  async #stored(setting: AuditSetting): Promise<number | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: thresholdKey(setting), ConsistentRead: true }));
    if (result.Item === undefined) return undefined;
    const value = ThresholdValueSchema.safeParse(result.Item.value);
    if (!value.success) throw new CorruptItemError('stored threshold is invalid');
    return value.data;
  }

  public async dryRunThreshold(operator: string, change: ThresholdChange, binding: Binding): Promise<DryRunResult> {
    const setting = SettingIdSchema.parse(change.setting_id);
    if (!isKnownReason(change.reason_id) || !thresholdInBounds(setting, change.value)) return { kind: 'invalid' };
    const stored = await this.#stored(setting);
    const from = currentThreshold(setting, stored === undefined ? {} : ({ [setting]: stored }));
    if (from === change.value) return { kind: 'invalid' };
    return this.#issue(operator, binding, { from, stored: stored !== undefined }, { items_affected: 1, from_value: from, to_value: change.value });
  }

  public async applyThreshold(operator: string, change: ThresholdChange, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    const setting = SettingIdSchema.parse(change.setting_id);
    if (!isKnownReason(change.reason_id) || !thresholdInBounds(setting, change.value)) return { kind: 'invalid' };
    const guard = ThresholdGuard.safeParse(await this.#guardOf(operator, binding, confirmationId));
    if (!guard.success) return { kind: 'refused' };
    const record = this.#audit(operator, { decision: 'threshold_changed', subject: { kind: 'setting', id: setting }, reason: change.reason_id });
    if (record === undefined) return { kind: 'invalid' };
    const condition: Condition = guard.data.stored ? { expression: '#value = :from', names: { '#value': 'value' }, values: { ':from': guard.data.from } } : { expression: 'attribute_not_exists(pk)' };
    const done = await this.#commit([
      this.#spend(operator, binding, confirmationId),
      {
        Put: {
          TableName: this.#table,
          Item: { ...thresholdKey(setting), type: 'THRESHOLD', value: change.value, auditId: record.audit_id, updatedAt: record.at },
          ConditionExpression: condition.expression,
          ExpressionAttributeNames: condition.names,
          ExpressionAttributeValues: condition.values,
        },
      },
      ...this.#auditPuts(record),
    ]);
    return done ? { kind: 'ok', auditId: record.audit_id } : { kind: 'refused' };
  }

  // ---- the placement registry ----

  async #registry(): Promise<{ item: Item | undefined; ids: string[]; placements: Placement[]; revision: number | null }> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: placementRegistryKey(), ConsistentRead: true }));
    if (result.Item === undefined) return { item: undefined, ids: [], placements: [], revision: null };
    const parsed = RegistryItem.safeParse(result.Item);
    if (!parsed.success) throw new CorruptItemError('stored placement registry is invalid');
    const revision: unknown = result.Item.revision;
    if (revision !== undefined && !(typeof revision === 'number' && Number.isInteger(revision) && revision >= 1)) throw new CorruptItemError('stored placement registry is invalid');
    const placements: Placement[] = (parsed.data.placements ?? []).map((entry) => ({ placement_id: entry.placementId, kind: entry.kind, ...(entry.regionId === undefined ? {} : { region_id: entry.regionId }), active: entry.active }));
    return { item: result.Item, ids: parsed.data.placementIds, placements, revision: typeof revision === 'number' ? revision : 0 };
  }

  public async dryRunPlacement(operator: string, edit: PlacementEdit, binding: Binding): Promise<DryRunResult> {
    const wanted = PlacementSchema.parse(edit.placement);
    const registry = await this.#registry();
    const current = registry.placements.find((entry) => entry.placement_id === wanted.placement_id);
    if (current?.kind === wanted.kind && current.region_id === wanted.region_id && current.active === wanted.active) return { kind: 'invalid' };
    return this.#issue(operator, binding, { revision: registry.revision }, { items_affected: 1 });
  }

  public async applyPlacement(operator: string, edit: PlacementEdit, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    const wanted = PlacementSchema.parse(edit.placement);
    const guard = PlacementGuard.safeParse(await this.#guardOf(operator, binding, confirmationId));
    if (!guard.success) return { kind: 'refused' };
    const registry = await this.#registry();
    if (registry.revision !== guard.data.revision) return { kind: 'refused' };
    const record = this.#audit(operator, { decision: 'placement_changed', subject: { kind: 'placement', id: wanted.placement_id }, reason: 'owner_decision' });
    if (record === undefined) return { kind: 'invalid' };
    const placements = [...registry.placements.filter((entry) => entry.placement_id !== wanted.placement_id), wanted].sort((a, b) => a.placement_id.localeCompare(b.placement_id));
    // The ids the app accepts events for: the registered ones with details that are active, and the ones registered before the registry held details.
    const detailed = new Set(placements.map((entry) => entry.placement_id));
    const legacy = registry.ids.filter((id) => !detailed.has(id));
    const placementIds = [...new Set([...legacy, ...placements.filter((entry) => entry.active).map((entry) => entry.placement_id)])].sort();
    const condition: Condition =
      registry.revision === null
        ? { expression: 'attribute_not_exists(pk)' }
        : registry.revision === 0
          ? { expression: 'attribute_exists(pk) AND attribute_not_exists(#revision)', names: { '#revision': 'revision' } }
          : { expression: '#revision = :revision', names: { '#revision': 'revision' }, values: { ':revision': registry.revision } };
    const done = await this.#commit([
      this.#spend(operator, binding, confirmationId),
      {
        Put: {
          TableName: this.#table,
          Item: {
            ...(registry.item ?? {}),
            ...placementRegistryKey(),
            placementIds,
            placements: placements.map((entry) => ({ placementId: entry.placement_id, kind: entry.kind, ...(entry.region_id === undefined ? {} : { regionId: entry.region_id }), active: entry.active })),
            revision: (registry.revision ?? 0) + 1,
          },
          ConditionExpression: condition.expression,
          ExpressionAttributeNames: condition.names,
          ExpressionAttributeValues: condition.values,
        },
      },
      ...this.#auditPuts(record),
    ]);
    return done ? { kind: 'ok', auditId: record.audit_id } : { kind: 'refused' };
  }

  // ---- the removal of an Awin deal (ADR 0121 point 5) ----

  /** Whether the deal is in the scanned list, and the removed ids, oldest removal first, with the revision of their item. */
  async #dealState(placementId: string): Promise<{ kind: 'not_found' } | { kind: 'ok'; removed: ReadonlySet<string>; revision: number | null }> {
    const scan = await this.#deals.readScan();
    if (scan?.deals.some((deal) => deal.placementId === placementId) !== true) return { kind: 'not_found' };
    const { ids, revision } = await this.#deals.readRemovals();
    return { kind: 'ok', removed: ids, revision };
  }

  public async dryRunDealRemoval(operator: string, removal: DealRemovalTarget, binding: Binding): Promise<DryRunResult> {
    const state = await this.#dealState(removal.placement_id);
    if (state.kind !== 'ok') return state;
    if (state.removed.has(removal.placement_id)) return { kind: 'invalid' };
    return this.#issue(operator, binding, { revision: state.revision }, { items_affected: 1 });
  }

  public async applyDealRemoval(operator: string, removal: DealRemovalTarget, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    const state = await this.#dealState(removal.placement_id);
    if (state.kind !== 'ok') return state;
    const guard = RemovalGuard.safeParse(await this.#guardOf(operator, binding, confirmationId));
    if (!guard.success || guard.data.revision !== state.revision) return { kind: 'refused' };
    if (state.removed.has(removal.placement_id)) return { kind: 'invalid' };
    const record = this.#audit(operator, { decision: 'deal_removed', subject: { kind: 'placement', id: removal.placement_id }, reason: 'owner_decision' });
    if (record === undefined) return { kind: 'invalid' };
    const placementIds = [...state.removed, removal.placement_id].slice(-MAX_REMOVED_DEALS);
    const condition: Condition =
      state.revision === null
        ? { expression: 'attribute_not_exists(pk)' }
        : state.revision === 0
          ? { expression: 'attribute_exists(pk) AND attribute_not_exists(#revision)', names: { '#revision': 'revision' } }
          : { expression: '#revision = :revision', names: { '#revision': 'revision' }, values: { ':revision': state.revision } };
    const done = await this.#commit([
      this.#spend(operator, binding, confirmationId),
      {
        Put: {
          TableName: this.#table,
          Item: { ...awinRemovedDealsKey(), type: AWIN_REMOVED_ITEM_TYPE, placement_ids: placementIds, revision: (state.revision ?? 0) + 1 },
          ConditionExpression: condition.expression,
          ExpressionAttributeNames: condition.names,
          ExpressionAttributeValues: condition.values,
        },
      },
      ...this.#auditPuts(record),
    ]);
    return done ? { kind: 'ok', auditId: record.audit_id } : { kind: 'refused' };
  }

  // ---- decisions on records: proposals and overrides ----

  /** The stored record with this audit id, or undefined (also when its TTL has passed). The month comes from the id's own time. */
  async #record(auditId: string): Promise<z.infer<typeof AuditRecordSchema> | undefined> {
    const time = ulidTime(auditId);
    if (time === undefined) return undefined;
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: auditLogKey(new Date(time), auditId), ConsistentRead: true }));
    const item = result.Item;
    if (item === undefined) return undefined;
    if (typeof item.expires_at === 'number' && item.expires_at <= Math.floor(this.#now().getTime() / 1000)) return undefined;
    const picked: Item = {};
    for (const field of AUDIT_FIELDS) if (item[field] !== undefined) picked[field] = item[field];
    const parsed = AuditRecordSchema.safeParse(picked);
    if (!parsed.success || parsed.data.audit_id !== auditId) throw new CorruptItemError('stored audit record is invalid');
    return parsed.data;
  }

  async #isClosed(auditId: string): Promise<boolean> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: adminClosedKey(auditId), ConsistentRead: true, ProjectionExpression: 'pk' }));
    return result.Item !== undefined;
  }

  /** The Put that closes `auditId`; it fails if another write closed it first. The marker lives as long as the record it closes. */
  #close(auditId: string, closedBy: string, expiresAt: unknown): Item {
    const seconds = typeof expiresAt === 'number' ? expiresAt + 24 * 60 * 60 : Math.floor(this.#now().getTime() / 1000) + CLOSED_FALLBACK_SECONDS;
    return { Put: { TableName: this.#table, Item: { ...adminClosedKey(auditId), type: 'ADMIN_CLOSED', closedBy, expires_at: seconds }, ConditionExpression: 'attribute_not_exists(pk)' } };
  }

  async #expiryOf(auditId: string): Promise<unknown> {
    const time = ulidTime(auditId);
    if (time === undefined) return undefined;
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: auditLogKey(new Date(time), auditId), ConsistentRead: true, ProjectionExpression: 'expires_at' }));
    return result.Item?.expires_at;
  }

  /** What confirming or rejecting the proposal would do, or undefined (with the reason) when it is not an open, decidable proposal. */
  async #plan(decision: ProposalDecisionBody): Promise<{ kind: 'ok'; record: z.infer<typeof AuditRecordSchema>; target: BeanState | undefined; verify: boolean } | { kind: 'not_found' } | { kind: 'invalid' } | { kind: 'closed' }> {
    if (!IdSchema.safeParse(decision.proposal_id).success) return { kind: 'invalid' };
    const record = await this.#record(decision.proposal_id);
    if (record === undefined) return { kind: 'not_found' };
    if (record.mode !== 'proposed' || record.actor === 'operator') return { kind: 'invalid' };
    if (decision.confirm) {
      // A brand link is applied only by the brand route (ADR 0051). A verify verifies the bean.
      if (record.decision_id === 'suggest_verify' && record.subject_kind === 'bean') {
        return (await this.#isClosed(record.audit_id)) ? { kind: 'closed' } : { kind: 'ok', record, target: undefined, verify: true };
      }
      const target = PROPOSAL_TARGET[record.decision_id];
      if (BRAND_LINK_DECISIONS.has(record.decision_id) || target === undefined || record.subject_kind !== 'bean') return { kind: 'invalid' };
      return (await this.#isClosed(record.audit_id)) ? { kind: 'closed' } : { kind: 'ok', record, target, verify: false };
    }
    return (await this.#isClosed(record.audit_id)) ? { kind: 'closed' } : { kind: 'ok', record, target: undefined, verify: false };
  }

  public async dryRunProposal(operator: string, decision: ProposalDecisionBody, binding: Binding): Promise<DryRunResult> {
    if (!isKnownReason(decision.reason_id)) return { kind: 'invalid' };
    const plan = await this.#plan(decision);
    // Nothing to decide on a proposal that is closed.
    if (plan.kind === 'closed') return { kind: 'invalid' };
    if (plan.kind !== 'ok') return plan;
    // No confirmation for a record the write could not describe (a subject id that does not fit its kind).
    if (this.#audit(operator, { decision: plan.verify ? 'verify' : plan.target === undefined ? 'reject_proposal' : 'confirm_proposal', subject: { kind: plan.record.subject_kind, id: plan.record.subject_id }, reason: decision.reason_id, overrides: plan.record.audit_id }) === undefined) return { kind: 'invalid' };
    if (plan.verify) {
      const bean = await this.#unverifiedBean(plan.record.subject_id);
      if (bean === undefined) return { kind: 'not_found' };
      // A bean that is verified (or rejected) already has nothing to verify.
      if (bean.status !== 'unverified') return { kind: 'invalid' };
      return this.#issue(operator, binding, { read: bean.read }, { items_affected: 2 });
    }
    if (plan.target === undefined) return this.#issue(operator, binding, {}, { items_affected: 1 });
    if (!(await this.#beanExists(plan.record.subject_id))) return { kind: 'not_found' };
    const from = await this.#moderation(plan.record.subject_id);
    const to = effectiveTarget(from, plan.target);
    // The proposal itself is closed; the bean changes only if it is not already in the (effective) state.
    return this.#issue(operator, binding, { from }, { items_affected: from === to ? 1 : 2, from_state: from, to_state: to });
  }

  public async applyProposal(operator: string, decision: ProposalDecisionBody, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    if (!isKnownReason(decision.reason_id)) return { kind: 'invalid' };
    // What no confirmation could make valid is answered first (400, 404), as on the dry run.
    const plan = await this.#plan(decision);
    if (plan.kind === 'not_found' || plan.kind === 'invalid') return plan;
    const guard = ProposalGuard.safeParse(await this.#guardOf(operator, binding, confirmationId));
    // A confirmation that is not exactly this one's, or a proposal closed since the dry run, is a stale confirmation.
    if (!guard.success || plan.kind !== 'ok') return { kind: 'refused' };
    const { record } = plan;
    const confirmed = plan.target !== undefined;
    const written = this.#audit(operator, {
      decision: plan.verify ? 'verify' : confirmed ? 'confirm_proposal' : 'reject_proposal',
      subject: { kind: record.subject_kind, id: record.subject_id },
      reason: decision.reason_id,
      overrides: record.audit_id,
    });
    if (written === undefined) return { kind: 'invalid' };
    const items: Item[] = [this.#spend(operator, binding, confirmationId), this.#close(record.audit_id, written.audit_id, await this.#expiryOf(record.audit_id))];
    if (plan.target !== undefined) {
      const from = guard.data.from;
      if (from === undefined) return { kind: 'refused' };
      const to = effectiveTarget(from, plan.target);
      if (from === to) {
        // No change of state: only hold the guard so the dry run's picture is still true.
        const same = this.#moderationIs(from);
        items.push({ ConditionCheck: { TableName: this.#table, Key: moderatedBeanKey(record.subject_id), ConditionExpression: same.expression, ExpressionAttributeNames: same.names, ExpressionAttributeValues: same.values } });
      } else {
        // The state record names the audit record of this decision.
        items.push(...this.#moderate(record.subject_id, from, to, written.audit_id, written.at));
      }
    }
    if (plan.verify) {
      const bean = await this.#unverifiedBean(record.subject_id);
      if (bean === undefined) return { kind: 'not_found' };
      // The bean moved since the dry run, or was verified meanwhile: the confirmation is stale.
      if (bean.status !== 'unverified' || bean.read !== guard.data.read) return { kind: 'refused' };
      // The sparse queue attributes go: the bean leaves the review queue.
      const rest = Object.fromEntries(Object.entries(bean.item).filter(([name]) => name !== 'gsi1pk' && name !== 'gsi1sk'));
      items.push({
        Put: {
          TableName: this.#table,
          Item: { ...rest, status: 'verified', updatedAt: written.at },
          ConditionExpression: bean.read === '' ? '#status = :unverified AND attribute_not_exists(updatedAt)' : '#status = :unverified AND updatedAt = :read',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: bean.read === '' ? { ':unverified': 'unverified' } : { ':unverified': 'unverified', ':read': bean.read },
        },
      });
    }
    items.push(...this.#auditPuts(written));
    return (await this.#commit(items)) ? { kind: 'ok', auditId: written.audit_id } : { kind: 'refused' };
  }

  /** The bean item as stored, its status and its version (`updatedAt`, empty when it has none); undefined when there is no such bean. */
  async #unverifiedBean(beanId: string): Promise<{ item: Item; status: string; read: string } | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: beanMetaKey(beanId), ConsistentRead: true }));
    const item = result.Item;
    if (item === undefined) return undefined;
    if (typeof item.status !== 'string') throw new CorruptItemError('stored bean is invalid');
    return { item, status: item.status, read: typeof item.updatedAt === 'string' ? item.updatedAt : '' };
  }

  async #overridable(override: OverrideBody): Promise<{ kind: 'ok'; record: z.infer<typeof AuditRecordSchema> } | { kind: 'not_found' } | { kind: 'invalid' } | { kind: 'closed' }> {
    if (!isKnownReason(override.reason_id)) return { kind: 'invalid' };
    if (!IdSchema.safeParse(override.overrides).success) return { kind: 'invalid' };
    const record = await this.#record(override.overrides);
    if (record === undefined) return { kind: 'not_found' };
    // Proposals are decided at the proposal route; an operator's own record and a brand link are not overridden.
    if (record.mode !== 'decided' || record.actor === 'operator' || BRAND_LINK_DECISIONS.has(record.decision_id)) return { kind: 'invalid' };
    // A record already decided on or overridden: nothing to override.
    return (await this.#isClosed(record.audit_id)) ? { kind: 'closed' } : { kind: 'ok', record };
  }

  public async dryRunOverride(operator: string, override: OverrideBody, binding: Binding): Promise<DryRunResult> {
    const plan = await this.#overridable(override);
    if (plan.kind === 'closed') return { kind: 'invalid' };
    if (plan.kind !== 'ok') return plan;
    if (this.#audit(operator, { decision: 'override', subject: { kind: plan.record.subject_kind, id: plan.record.subject_id }, reason: override.reason_id, overrides: plan.record.audit_id }) === undefined) return { kind: 'invalid' };
    return this.#issue(operator, binding, {}, { items_affected: 1 });
  }

  public async applyOverride(operator: string, override: OverrideBody, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    const plan = await this.#overridable(override);
    if (plan.kind === 'not_found' || plan.kind === 'invalid') return plan;
    const guard = await this.#guardOf(operator, binding, confirmationId);
    if (guard === undefined || plan.kind !== 'ok') return { kind: 'refused' };
    const { record } = plan;
    const written = this.#audit(operator, {
      decision: 'override',
      subject: { kind: record.subject_kind, id: record.subject_id },
      reason: override.reason_id,
      overrides: record.audit_id,
    });
    if (written === undefined) return { kind: 'invalid' };
    const done = await this.#commit([this.#spend(operator, binding, confirmationId), this.#close(record.audit_id, written.audit_id, await this.#expiryOf(record.audit_id)), ...this.#auditPuts(written)]);
    return done ? { kind: 'ok', auditId: written.audit_id } : { kind: 'refused' };
  }
  // ---- curated makers, entries, publications and rejections (ADR 0069) ----

  /** The dry run of a plan: its effect and a confirmation that holds its fingerprint. */
  async #dryPlan(operator: string, binding: Binding, plan: Plan): Promise<DryRunResult> {
    if (plan.kind !== 'ok') return plan;
    return this.#issue(operator, binding, { fingerprint: plan.fingerprint }, plan.effect);
  }

  /**
   * The write of a plan. What no confirmation could make valid is answered first (400, 404, 409 from the stored state); then the
   * confirmation must hold exactly the state the plan was built from. One transaction: the spent confirmation, the plan's items
   * (each conditional on what it read) and the audit record. A decided submission's photos are deleted after it.
   */
  async #applyPlan(operator: string, binding: Binding, confirmationId: string, plan: Plan, reason: string): Promise<ApplyResult> {
    if (plan.kind !== 'ok') return plan;
    const guard = PlanGuard.safeParse(await this.#guardOf(operator, binding, confirmationId));
    if (!guard.success || guard.data.fingerprint !== plan.fingerprint) return { kind: 'refused' };
    if (!isKnownReason(reason)) return { kind: 'invalid' };
    const record = this.#audit(operator, { decision: plan.audit.decision, subject: plan.audit.subject, reason });
    if (record === undefined) return { kind: 'invalid' };
    // Fail closed: a write that must delete photos is not made when nothing could delete them.
    const photos = this.#photos;
    if (plan.deletePhotoIds.length > 0 && photos === undefined) throw new PhotoStoreUnavailableError('no photo store to delete the decided photos with');
    // The picture is copied before the entry names it; a failed copy writes nothing. A copy whose write is then refused is
    // removed. One case remains: a crash or a commit of unknown outcome leaves the copy, stripped, under its own new id that
    // nothing names. It is not removed then, because the entry may name it.
    if (plan.pictureCopy !== undefined) {
      const pictures = this.#pictures;
      if (pictures === undefined) throw new PhotoStoreUnavailableError('no photo store to copy the picture with');
      await pictures.putCuratedPicture(plan.pictureCopy.imageId, plan.pictureCopy.jpeg);
    }
    const done = await this.#commit([this.#spend(operator, binding, confirmationId), ...plan.items, ...this.#auditPuts(record)]);
    if (!done) {
      // The transaction wrote nothing, so nothing names the copy. A failed removal leaves the refusal as the answer.
      if (plan.pictureCopy !== undefined) await this.#pictures?.discardCuratedPicture(plan.pictureCopy.imageId).catch(() => undefined);
      return { kind: 'refused' };
    }
    let left = 0;
    for (const photoId of plan.deletePhotoIds) {
      try {
        await photos?.deleteContributionPhoto(photoId);
      } catch {
        // The decision stands; the object is left to the bucket's 180-day lifecycle rule and the route logs the count.
        left += 1;
      }
    }
    return { kind: 'ok', auditId: record.audit_id, ...(plan.createdId === undefined ? {} : { createdId: plan.createdId }), ...(left === 0 ? {} : { photosLeft: left }) };
  }

  async #makerPlan(edit: CuratedMakerEdit): Promise<Plan> {
    return this.#curated.planMakerSave({ makerId: edit.maker_id, name: edit.name });
  }

  public async dryRunCuratedMaker(operator: string, edit: CuratedMakerEdit, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#makerPlan(edit));
  }

  public async applyCuratedMaker(operator: string, edit: CuratedMakerEdit, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    return this.#applyPlan(operator, binding, confirmationId, await this.#makerPlan(edit), 'owner_decision');
  }

  async #entryPlan(edit: CuratedEntryEdit): Promise<Plan> {
    const photoId = edit.picture_photo_id;
    // The picture is chosen in the save that accepts its submission (ADR 0069 point 6): a photo without contribution_id is 400.
    if (photoId !== undefined && edit.contribution_id === undefined) return { kind: 'invalid' };
    if (photoId !== undefined && edit.contribution_id !== undefined) {
      // A submission decided meanwhile is 409 (its photos are gone, so this must come before the 404 of a photo that is not found).
      const submission = await this.#curated.getContribution(edit.contribution_id);
      if (submission === undefined) return { kind: 'not_found' };
      if (submission.state !== 'pending') return { kind: 'refused' };
    }
    // Only a photo of a submission still stored is promoted: a label photo (ADR 0016), a curated picture and any other id are 404.
    if (photoId !== undefined && (await this.#curated.findPhoto(photoId))?.kind !== 'contribution') return { kind: 'not_found' };
    const imageId = photoId === undefined ? undefined : this.#curated.mintImageId();
    const plan = await this.#curated.planEntrySave({
      beanId: edit.bean_id,
      barcode: edit.barcode,
      makerId: edit.maker_id,
      name: edit.name,
      vocabularyVersion: edit.vocabulary_version,
      attributes: edit.attributes,
      removePicture: edit.remove_picture,
      imageId,
      contributionId: edit.contribution_id,
      promotedPhotoId: photoId,
      expectedRevision: edit.expected_revision,
    });
    if (plan.kind !== 'ok' || photoId === undefined || imageId === undefined) return plan;
    const pictures = this.#pictures;
    if (pictures === undefined) throw new PhotoStoreUnavailableError('no photo store to promote the picture with');
    const read = await pictures.read('contribution', photoId);
    if (read.kind === 'missing') return { kind: 'not_found' };
    // Over the admin read limit, or not a JPEG of the accepted kind, or too big for the one stored size: 409.
    if (read.kind === 'too_large') return { kind: 'refused' };
    const jpeg = stripJpeg(read.bytes);
    const size = jpeg === undefined ? undefined : jpegDimensions(jpeg);
    if (jpeg === undefined || size === undefined || jpeg.byteLength > MAX_CATALOGUE_IMAGE_BYTES) return { kind: 'refused' };
    if (Math.max(size.width, size.height) > MAX_CURATED_PICTURE_EDGE) return { kind: 'refused' };
    return { ...plan, fingerprint: `${plan.fingerprint}|picture:${photoId}`, pictureCopy: { sourcePhotoId: photoId, imageId, jpeg } };
  }

  public async dryRunCuratedEntry(operator: string, edit: CuratedEntryEdit, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#entryPlan(edit));
  }

  public async applyCuratedEntry(operator: string, edit: CuratedEntryEdit, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    return this.#applyPlan(operator, binding, confirmationId, await this.#entryPlan(edit), 'owner_decision');
  }

  async #publicationPlan(change: CuratedPublication): Promise<Plan> {
    if (!isKnownReason(change.reason_id)) return { kind: 'invalid' };
    return this.#curated.planPublication({ beanId: change.bean_id, publish: change.publish, expectedRevision: change.expected_revision });
  }

  public async dryRunCuratedPublication(operator: string, change: CuratedPublication, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#publicationPlan(change));
  }

  public async applyCuratedPublication(operator: string, change: CuratedPublication, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    return this.#applyPlan(operator, binding, confirmationId, await this.#publicationPlan(change), change.reason_id);
  }

  async #rejectionPlan(rejection: ContributionRejection): Promise<Plan> {
    if (!isKnownReason(rejection.reason_id)) return { kind: 'invalid' };
    return this.#curated.planRejection(rejection.contribution_id);
  }

  public async dryRunContributionRejection(operator: string, rejection: ContributionRejection, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#rejectionPlan(rejection));
  }

  public async applyContributionRejection(operator: string, rejection: ContributionRejection, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    return this.#applyPlan(operator, binding, confirmationId, await this.#rejectionPlan(rejection), rejection.reason_id);
  }

  // ---- the trusted contributor role (ADR 0069 point 4) ----

  async #contributorPlan(change: ContributorChange): Promise<Plan> {
    if (!isKnownReason(change.reason_id)) return { kind: 'invalid' };
    return this.#contributors.planRole(change.contributor_code, change.grant);
  }

  public async dryRunContributor(operator: string, change: ContributorChange, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#contributorPlan(change));
  }

  public async applyContributor(operator: string, change: ContributorChange, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    return this.#applyPlan(operator, binding, confirmationId, await this.#contributorPlan(change), change.reason_id);
  }

  // ---- editorial lists (ADR 0083 point j) ----

  public async dryRunEditorialList(operator: string, edit: EditorialListEdit, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#lists.planSave(edit.list));
  }

  /** The confirmation is checked before the plan: a replayed save would otherwise read as "changes nothing" (400, not 409). */
  public async applyEditorialList(operator: string, edit: EditorialListEdit, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    if ((await this.#guardOf(operator, binding, confirmationId)) === undefined) return { kind: 'refused' };
    return this.#applyPlan(operator, binding, confirmationId, await this.#lists.planSave(edit.list), 'owner_decision');
  }

  public async dryRunListPublication(operator: string, change: EditorialListPublication, binding: Binding): Promise<DryRunResult> {
    return this.#dryPlan(operator, binding, await this.#lists.planPublication(change));
  }

  public async applyListPublication(operator: string, change: EditorialListPublication, confirmationId: string, binding: Binding): Promise<ApplyResult> {
    if ((await this.#guardOf(operator, binding, confirmationId)) === undefined) return { kind: 'refused' };
    return this.#applyPlan(operator, binding, confirmationId, await this.#lists.planPublication(change), 'owner_decision');
  }
}
