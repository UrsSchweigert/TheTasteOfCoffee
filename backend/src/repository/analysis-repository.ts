// The capture analysis items (M11-T6 and M11-T8; ADR 0088 points 9 to 13). The only
// module that builds these keys (keys.ts) and writes these items. It never touches a
// bag's or a photo's own items (capture-repository.ts does) and holds no S3 code.
//
// Items (docs/05-system-design.md, Data model):
// - `ANALYSIS_RUN#<runId>` / `META`: a run (visit, start time).
// - `ANALYSIS_RUN#<runId>` / `BAG#<captureId>`: one bag of the run: its state, `rev`, and
//   one entry per model call (`turns`): the worst case reserved before the call and, once
//   the call is settled, the real cost. A call that failed is closed at its worst case and a
//   retry reserves a new call, so a retry never under-counts.
// - `ANALYSIS_SPEND#<yyyy-mm>` / `META`: the month's spend in micro-eurocent: reservations
//   and settled costs. Reserved before a call at the worst case, settled afterwards.
// - `CAPTURE_PROPOSALS` / `<proposalId>`: a proposal (entry or vocabulary); ids, state ids,
//   vocabulary ids only. TTL 90 days.
// - `CAPTURE_PROPOSAL_TEXT#<proposalId>` / `META`: the name and maker read off the pack, an
//   item of its own with a TTL of 30 days (ADR 0088 point 12), never in an audit record or a log.
// - `ANALYSIS_CONFIRM#<id>` / `META`: the dry run's confirmation, the same shape as the operator
//   writes' (admin-write-repository.ts) in a key space of its own, bound to the action `capture_analysis`
//   and the visit, so no operator write can spend it and the analysis cannot spend theirs.
//
// Every run and bag item has a TTL of 30 days and a spend item one of 35 days after its month ends; a run is read while it works and for a
// short time after.
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AuditRecordSchema } from '../audit/writer.ts';
import {
  AdminCaptureProposalSchema,
  AnalysisRunSchema,
  CuratedAttributesSchema,
  DecisionSchema,
  IdSchema,
  ProposalAttributeSchema,
  ProposalStateSchema,
  ReasonSchema,
  RuleVersionSchema,
  VocabularyVersionSchema,
} from '../generated/admin.ts';
import type { AdminCaptureProposal, AnalysisRun, CuratedAttributes, ProposalAttribute, ProposalState } from '../generated/admin.ts';
import { newUlid } from '../ids/ulid.ts';
import { auditItemsOf } from './audit-repository.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import { CorruptItemError, InvalidValuesError, WriteConflictError } from './errors.ts';
import { analysisConfirmationKey, analysisRunBagKey, analysisRunKey, analysisRunPartition, analysisSpendKey, captureProposalKey, captureProposalTextKey, PREFIX } from './keys.ts';

/** A confirmation is valid this long (the contract: 10 minutes). */
export const ANALYSIS_CONFIRMATION_TTL_MS = 10 * 60 * 1000;
const CONFIRMATION_GRACE_SECONDS = 60 * 60;
/** Runs, their bags and the spend counter expire this long after they are written. */
export const ANALYSIS_TTL_SECONDS = 30 * 24 * 60 * 60;
/** The month's counter expires this long after the month ends (the counter must outlive its month, which can be 31 days). */
export const SPEND_MARGIN_SECONDS = 35 * 24 * 60 * 60;
/** Proposals are kept 90 days (ADR 0088 owner answer 7). */
export const PROPOSAL_TTL_SECONDS = 90 * 24 * 60 * 60;
/** The name and maker text is kept 30 days (owner, 2026-12-10). */
export const PROPOSAL_TEXT_TTL_SECONDS = 30 * 24 * 60 * 60;
/** A spend update that raced another bag's is repeated this often. */
const SPEND_ATTEMPTS = 8;
/** The action a confirmation of the analysis is bound to. */
export const ANALYSIS_ACTION = 'capture_analysis';

type Item = Record<string, unknown>;

const ITEM_TYPE = { run: 'ANALYSIS_RUN', bag: 'ANALYSIS_RUN_BAG', spend: 'ANALYSIS_SPEND', proposal: 'CAPTURE_PROPOSAL', text: 'CAPTURE_PROPOSAL_TEXT' } as const;

export const BAG_STATES = ['queued', 'proposed', 'emptied', 'failed', 'budget_stopped'] as const;
export type BagRunState = (typeof BAG_STATES)[number];

const TurnSchema = z.strictObject({
  /** The worst case reserved for this call, micro-eurocent. */
  reserved: z.number().int().min(0),
  /** The month whose counter holds it (`yyyy-mm`). */
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  /** The real cost once settled. */
  settled: z.number().int().min(0).optional(),
});
export type Turn = z.infer<typeof TurnSchema>;

const RunItem = z.object({
  type: z.literal(ITEM_TYPE.run),
  run_id: IdSchema,
  visit_id: IdSchema,
  started_at: z.string(),
  /** Set when the messages could not be queued: the run never started. */
  aborted: z.boolean().optional(),
});

const BagRunItem = z.looseObject({
  type: z.literal(ITEM_TYPE.bag),
  run_id: IdSchema,
  capture_id: IdSchema,
  visit_id: IdSchema,
  state: z.enum(BAG_STATES),
  rev: z.number().int().min(0),
  turns: z.array(TurnSchema),
  removed_photo_ids: z.array(IdSchema).max(6),
  /** The reason of a failed, stopped or emptied bag. */
  reason_id: ReasonSchema.optional(),
  finished_at: z.string().optional(),
});

const SpendItem = z.object({ type: z.literal(ITEM_TYPE.spend), units: z.number().int().min(0) });

const ProposalItem = z.object({
  type: z.literal(ITEM_TYPE.proposal),
  proposal_id: IdSchema,
  capture_id: IdSchema,
  visit_id: IdSchema,
  run_id: IdSchema,
  state: ProposalStateSchema,
  decision_id: DecisionSchema,
  reason_id: ReasonSchema,
  version: RuleVersionSchema,
  created_at: z.string(),
  vocabulary_version: VocabularyVersionSchema.optional(),
  attributes: CuratedAttributesSchema.optional(),
  attribute: ProposalAttributeSchema.optional(),
  ean: z.string().optional(),
  photos: z.array(z.strictObject({ photo_id: IdSchema, person_in_photo: z.boolean() })).max(6).optional(),
  has_text: z.boolean().optional(),
});

const TextItem = z.object({ type: z.literal(ITEM_TYPE.text), name: z.string().optional(), maker: z.string().optional(), until_ms: z.number().int() });

const ConfirmationItem = z.object({ operator_id: z.string(), action: z.string(), body_hash: z.string(), expires_at_ms: z.number().int() });

export interface BagRun {
  readonly runId: string;
  readonly captureId: string;
  readonly visitId: string;
  readonly state: BagRunState;
  readonly rev: number;
  readonly turns: readonly Turn[];
  readonly removedPhotoIds: readonly string[];
  readonly reasonId?: z.infer<typeof ReasonSchema>;
  readonly finishedAt?: string;
}

/** What a proposal is made of; the repository adds the ids, the state, the times and the TTLs. */
export type ProposalDraft =
  | {
      readonly kind: 'entry';
      readonly reasonId: z.infer<typeof ReasonSchema>;
      readonly vocabularyVersion: number;
      readonly attributes: CuratedAttributes;
      readonly ean?: string;
      readonly photos: readonly { readonly photoId: string; readonly personInPhoto: boolean }[];
      /** The text read off the pack, for the text item only. */
      readonly name?: string;
      readonly maker?: string;
    }
  | { readonly kind: 'vocabulary'; readonly attribute: ProposalAttribute; readonly vocabularyVersion: number };

export interface StoredProposal {
  readonly proposalId: string;
  readonly decisionId: 'proposed_catalogue_entry' | 'proposed_vocabulary_value';
  readonly reasonId: z.infer<typeof ReasonSchema>;
}

export type ReserveOutcome =
  | { readonly kind: 'ok'; readonly bag: BagRun; readonly spent: number }
  /** The month's cap would be passed. Nothing was written. */
  | { readonly kind: 'cap'; readonly spent: number }
  /** The bag changed under this worker (another delivery of the same message). */
  | { readonly kind: 'conflict' };

export type SettleOutcome = { readonly kind: 'ok'; readonly spent: number } | { readonly kind: 'conflict' };

export type StartOutcome =
  | { readonly kind: 'ok'; readonly auditId: string }
  /** The confirmation is unknown, spent, expired, another operator's, another action's or another visit's. */
  | { readonly kind: 'refused' };

export interface DryRunIssued { readonly confirmationId: string; readonly expiresAt: string }

export interface ProposalPage {
  readonly items: readonly AdminCaptureProposal[];
  readonly nextCursor?: string;
}

export interface AnalysisStore {
  /** Micro-eurocent spent and reserved in a UTC month. */
  monthSpend(month: string): Promise<number>;
  issueConfirmation(operator: string, visitId: string): Promise<DryRunIssued>;
  /** Writes the bags, then in one transaction spends the confirmation, writes the run and the audit record. */
  startRun(operator: string, visitId: string, confirmationId: string, bags: readonly { readonly captureId: string }[], version: string): Promise<StartOutcome & { readonly runId?: string }>;
  /** Marks a run whose messages could not be queued as never started. */
  abortRun(runId: string): Promise<void>;
  /** True when the run was aborted (its messages could not all be queued): its bags are not read. */
  runAborted(runId: string): Promise<boolean>;
  readBag(runId: string, captureId: string): Promise<BagRun | undefined>;
  /** Reserves the worst case of one more call against the month's cap. */
  reserve(bag: BagRun, month: string, worstCase: number, cap: number): Promise<ReserveOutcome>;
  /**
   * Settles call `turn` at its real cost and, in the same transaction, sets the bag's new state: `queued`
   * keeps it open (another call follows), a final state ends it. `proposals` are written in the same
   * transaction, so a proposal exists exactly when its bag is `proposed`.
   */
  settle(
    bag: BagRun,
    change: { readonly turn: number; readonly actual: number; readonly state: BagRunState; readonly reasonId?: z.infer<typeof ReasonSchema>; readonly removedPhotoIds: readonly string[]; readonly proposals: readonly ProposalDraft[]; readonly version: string },
  ): Promise<SettleOutcome & { readonly stored?: readonly StoredProposal[] }>;
  /** Ends a bag without a call to settle (no photos left, budget stop, a failed call that keeps its reservation). */
  close(bag: BagRun, change: { readonly state: BagRunState; readonly reasonId?: z.infer<typeof ReasonSchema> }): Promise<boolean>;
  readRun(runId: string): Promise<AnalysisRun | undefined>;
  listProposals(filter: { readonly visitId?: string | undefined; readonly state?: ProposalState | undefined }, page: { readonly limit: number; readonly cursor?: string | undefined }): Promise<ProposalPage>;
}

export interface AnalysisRepositoryOptions {
  readonly client: DynamoDBDocumentClient;
  readonly tableName: string;
  readonly now?: () => Date;
}

const isId = (value: string): boolean => IdSchema.safeParse(value).success;

function cancelledAt(error: unknown): readonly number[] | undefined {
  if (error instanceof ConditionalCheckFailedException) return [0];
  if (error instanceof TransactionCanceledException) {
    const reasons = error.CancellationReasons ?? [];
    const failed = reasons.flatMap((reason, index) => (reason.Code === 'ConditionalCheckFailed' || reason.Code === 'TransactionConflict' ? [index] : []));
    return failed.length > 0 ? failed : undefined;
  }
  return undefined;
}

function parseItem<T>(schema: z.ZodType<T>, item: Item | undefined, what: string): T {
  const parsed = schema.safeParse(item);
  if (!parsed.success) throw new CorruptItemError(`stored ${what} is invalid`);
  return parsed.data;
}

/** The hash a confirmation of the analysis is bound to: the action and the visit (the visit is in the path, the body has no field). */
export function analysisBindingHash(visitId: string): string {
  return createHash('sha256').update(`${ANALYSIS_ACTION}:${visitId}`).digest('hex');
}

function bagOf(item: z.infer<typeof BagRunItem>): BagRun {
  return {
    runId: item.run_id,
    captureId: item.capture_id,
    visitId: item.visit_id,
    state: item.state,
    rev: item.rev,
    turns: item.turns,
    removedPhotoIds: item.removed_photo_ids,
    ...(item.reason_id === undefined ? {} : { reasonId: item.reason_id }),
    ...(item.finished_at === undefined ? {} : { finishedAt: item.finished_at }),
  };
}

export class AnalysisRepository implements AnalysisStore {
  readonly #client: DynamoDBDocumentClient;
  readonly #table: string;
  readonly #now: () => Date;

  public constructor(options: AnalysisRepositoryOptions) {
    if (options.tableName === '') throw new InvalidValuesError('a table name is required');
    this.#client = options.client;
    this.#table = options.tableName;
    this.#now = options.now ?? ((): Date => new Date());
  }

  #expiry(seconds: number): number {
    return Math.floor(this.#now().getTime() / 1000) + seconds;
  }

  async #get(key: { pk: string; sk: string }): Promise<Item | undefined> {
    const result = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return result.Item;
  }

  /** A transaction; the indexes of the items whose condition failed, or undefined on success. */
  async #transact(items: readonly Item[]): Promise<readonly number[] | undefined> {
    try {
      await this.#client.send(new TransactWriteCommand({ TransactItems: items as never }));
      return undefined;
    } catch (error) {
      const failed = cancelledAt(error);
      if (failed === undefined) throw error;
      return failed;
    }
  }

  // ---- spend ----

  public async monthSpend(month: string): Promise<number> {
    const item = await this.#get(analysisSpendKey(month));
    return item === undefined ? 0 : parseItem(SpendItem, item, 'spend counter').units;
  }

  /** The Put of the spend counter at `units`, on the value read (`seen`); undefined seen: the item must not exist yet. */
  #spendPut(month: string, units: number, seen: number | undefined): Item {
    const put = { TableName: this.#table, Item: { ...analysisSpendKey(month), type: ITEM_TYPE.spend, units, expires_at: Math.floor(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1) / 1000) + SPEND_MARGIN_SECONDS } };
    return {
      Put:
        seen === undefined
          ? { ...put, ConditionExpression: 'attribute_not_exists(pk)' }
          : { ...put, ConditionExpression: '#units = :seen', ExpressionAttributeNames: { '#units': 'units' }, ExpressionAttributeValues: { ':seen': seen } },
    };
  }

  async #spendRead(month: string): Promise<number | undefined> {
    const item = await this.#get(analysisSpendKey(month));
    return item === undefined ? undefined : parseItem(SpendItem, item, 'spend counter').units;
  }

  // ---- the confirmation and the start ----

  public async issueConfirmation(operator: string, visitId: string): Promise<DryRunIssued> {
    const now = this.#now();
    const confirmationId = newUlid(now.getTime());
    const expiresAtMs = now.getTime() + ANALYSIS_CONFIRMATION_TTL_MS;
    await this.#client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: this.#table,
              Item: {
                ...analysisConfirmationKey(confirmationId),
                type: 'ADMIN_CONFIRMATION',
                operator_id: operator,
                action: ANALYSIS_ACTION,
                body_hash: analysisBindingHash(visitId),
                expires_at_ms: expiresAtMs,
                guard: {},
                expires_at: Math.floor(expiresAtMs / 1000) + CONFIRMATION_GRACE_SECONDS,
              },
              ConditionExpression: 'attribute_not_exists(pk)',
            },
          },
        ],
      }),
    );
    return { confirmationId, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  public async startRun(operator: string, visitId: string, confirmationId: string, bags: readonly { readonly captureId: string }[], version: string): Promise<StartOutcome & { readonly runId?: string }> {
    if (!isId(confirmationId) || !isId(visitId)) return { kind: 'refused' };
    const hash = analysisBindingHash(visitId);
    const stored = await this.#get(analysisConfirmationKey(confirmationId));
    if (stored === undefined) return { kind: 'refused' };
    const found = parseItem(ConfirmationItem, stored, 'confirmation');
    const at = this.#now();
    if (found.operator_id !== operator || found.action !== ANALYSIS_ACTION || found.body_hash !== hash || found.expires_at_ms <= at.getTime()) return { kind: 'refused' };
    const runId = newUlid(at.getTime());
    const expires = this.#expiry(ANALYSIS_TTL_SECONDS);
    // The bags first, in chunks that fit a transaction; a run that is then refused leaves bag items that expire.
    for (let index = 0; index < bags.length; index += 50) {
      const chunk = bags.slice(index, index + 50).map((bag) => ({
        Put: {
          TableName: this.#table,
          Item: { ...analysisRunBagKey(runId, bag.captureId), type: ITEM_TYPE.bag, run_id: runId, capture_id: bag.captureId, visit_id: visitId, state: 'queued', rev: 0, turns: [], removed_photo_ids: [], expires_at: expires },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      }));
      if (chunk.length > 0) await this.#client.send(new TransactWriteCommand({ TransactItems: chunk }));
    }
    const audit = AuditRecordSchema.parse({
      audit_id: newUlid(at.getTime()),
      at: at.toISOString(),
      actor: 'operator',
      process_id: 'capture_analysis',
      subject_kind: 'run',
      subject_id: runId,
      mode: 'proposed',
      decision_id: 'request_completed',
      reason_id: 'none',
      version,
      operator_id: operator,
    });
    const failed = await this.#transact([
      {
        Delete: {
          TableName: this.#table,
          Key: analysisConfirmationKey(confirmationId),
          ConditionExpression: 'attribute_exists(pk) AND #operator = :operator AND #action = :action AND #hash = :hash AND #expires > :now',
          ExpressionAttributeNames: { '#operator': 'operator_id', '#action': 'action', '#hash': 'body_hash', '#expires': 'expires_at_ms' },
          ExpressionAttributeValues: { ':operator': operator, ':action': ANALYSIS_ACTION, ':hash': hash, ':now': at.getTime() },
        },
      },
      { Put: { TableName: this.#table, Item: { ...analysisRunKey(runId), type: ITEM_TYPE.run, run_id: runId, visit_id: visitId, started_at: at.toISOString(), expires_at: expires }, ConditionExpression: 'attribute_not_exists(pk)' } },
      ...auditItemsOf(audit).map((item) => ({ Put: { TableName: this.#table, Item: item, ConditionExpression: 'attribute_not_exists(pk)' } })),
    ]);
    return failed === undefined ? { kind: 'ok', auditId: audit.audit_id, runId } : { kind: 'refused' };
  }

  public async abortRun(runId: string): Promise<void> {
    if (!isId(runId)) return;
    const item = await this.#get(analysisRunKey(runId));
    if (item === undefined) return;
    await this.#transact([{ Put: { TableName: this.#table, Item: { ...item, aborted: true }, ConditionExpression: 'attribute_exists(pk)' } }]);
  }

  public async runAborted(runId: string): Promise<boolean> {
    if (!isId(runId)) return false;
    return (await this.#get(analysisRunKey(runId)))?.aborted === true;
  }

  // ---- a bag of a run ----

  public async readBag(runId: string, captureId: string): Promise<BagRun | undefined> {
    if (!isId(runId) || !isId(captureId)) return undefined;
    const item = await this.#get(analysisRunBagKey(runId, captureId));
    return item === undefined ? undefined : bagOf(parseItem(BagRunItem, item, 'run bag'));
  }

  /** The bag item to write: `bag` with the given changes, `rev` + 1, on the revision that was read. */
  #bagPut(bag: BagRun, changes: Partial<{ state: BagRunState; turns: readonly Turn[]; removed_photo_ids: readonly string[]; reason_id: string; finished_at: string }>): Item {
    // The reason and the finish time are not carried over: the change names them again when they apply.
    const next = {
      ...analysisRunBagKey(bag.runId, bag.captureId),
      type: ITEM_TYPE.bag,
      run_id: bag.runId,
      capture_id: bag.captureId,
      visit_id: bag.visitId,
      state: bag.state,
      rev: bag.rev + 1,
      turns: bag.turns,
      removed_photo_ids: bag.removedPhotoIds,
      expires_at: this.#expiry(ANALYSIS_TTL_SECONDS),
      ...changes,
    };
    return { Put: { TableName: this.#table, Item: next, ConditionExpression: '#rev = :rev', ExpressionAttributeNames: { '#rev': 'rev' }, ExpressionAttributeValues: { ':rev': bag.rev } } };
  }

  public async reserve(bag: BagRun, month: string, worstCase: number, cap: number): Promise<ReserveOutcome> {
    for (let attempt = 1; attempt <= SPEND_ATTEMPTS; attempt += 1) {
      const seen = await this.#spendRead(month);
      const spent = seen ?? 0;
      // Every attempt reserves its own call: an earlier call that failed or crashed stays counted (at its worst case), so a retry never under-counts.
      if (spent + worstCase > cap) return { kind: 'cap', spent };
      const turns = [...bag.turns, { reserved: worstCase, month }];
      const failed = await this.#transact([this.#bagPut(bag, { state: 'queued', turns }), this.#spendPut(month, spent + worstCase, seen)]);
      if (failed === undefined) return { kind: 'ok', bag: { runId: bag.runId, captureId: bag.captureId, visitId: bag.visitId, state: 'queued', rev: bag.rev + 1, turns, removedPhotoIds: bag.removedPhotoIds }, spent: spent + worstCase };
      if (failed.includes(0)) return { kind: 'conflict' };
      // Another bag moved the counter: read it again.
    }
    throw new WriteConflictError('the spend counter kept changing during the write');
  }

  public async settle(
    bag: BagRun,
    change: { readonly turn: number; readonly actual: number; readonly state: BagRunState; readonly reasonId?: z.infer<typeof ReasonSchema>; readonly removedPhotoIds: readonly string[]; readonly proposals: readonly ProposalDraft[]; readonly version: string },
  ): Promise<SettleOutcome & { readonly stored?: readonly StoredProposal[] }> {
    const turn = bag.turns[change.turn];
    if (turn === undefined) throw new InvalidValuesError('there is no such call to settle');
    // A call that was settled before (a redelivery) is not counted again.
    if (turn.settled !== undefined) return { kind: 'conflict' };
    const at = this.#now();
    const turns = bag.turns.map((entry, index) => (index === change.turn ? { ...entry, settled: change.actual } : entry));
    const finished = change.state === 'queued' ? {} : { finished_at: at.toISOString() };
    const bagChanges = { state: change.state, turns, removed_photo_ids: change.removedPhotoIds, ...(change.reasonId === undefined ? {} : { reason_id: change.reasonId }), ...finished };
    const built = this.#proposalItems(bag, change.proposals, change.version, at);
    for (let attempt = 1; attempt <= SPEND_ATTEMPTS; attempt += 1) {
      const seen = await this.#spendRead(turn.month);
      const next = (seen ?? 0) - turn.reserved + change.actual;
      const failed = await this.#transact([this.#bagPut(bag, bagChanges), this.#spendPut(turn.month, Math.max(0, next), seen), ...built.items]);
      if (failed === undefined) return { kind: 'ok', spent: Math.max(0, next), stored: built.stored };
      if (failed.includes(0)) return { kind: 'conflict' };
    }
    throw new WriteConflictError('the spend counter kept changing during the write');
  }

  public async close(bag: BagRun, change: { readonly state: BagRunState; readonly reasonId?: z.infer<typeof ReasonSchema>; readonly keepLastAtWorstCase?: boolean }): Promise<boolean> {
    const finished = change.state === 'queued' ? {} : { finished_at: this.#now().toISOString() };
    // A call that failed may still have been billed: its turn is closed at the reserved worst case, which stays on the counter.
    const last = bag.turns.at(-1);
    const turns = change.keepLastAtWorstCase === true && last !== undefined && last.settled === undefined ? bag.turns.map((turn, index) => (index === bag.turns.length - 1 ? { ...turn, settled: turn.reserved } : turn)) : bag.turns;
    const failed = await this.#transact([this.#bagPut(bag, { state: change.state, turns, ...(change.reasonId === undefined ? {} : { reason_id: change.reasonId }), ...finished })]);
    return failed === undefined;
  }

  // ---- proposals (M11-T8) ----

  #proposalItems(bag: BagRun, drafts: readonly ProposalDraft[], version: string, at: Date): { items: Item[]; stored: StoredProposal[] } {
    const items: Item[] = [];
    const stored: StoredProposal[] = [];
    const expires = Math.floor(at.getTime() / 1000);
    for (const draft of drafts) {
      const proposalId = newUlid(at.getTime());
      const hasText = draft.kind === 'entry' && (draft.name !== undefined || draft.maker !== undefined);
      const decisionId = draft.kind === 'entry' ? 'proposed_catalogue_entry' : 'proposed_vocabulary_value';
      const reasonId = draft.kind === 'entry' ? draft.reasonId : 'unknown_value';
      const body =
        draft.kind === 'entry'
          ? {
              vocabulary_version: draft.vocabularyVersion,
              attributes: draft.attributes,
              ...(draft.ean === undefined ? {} : { ean: draft.ean }),
              photos: draft.photos.map((photo) => ({ photo_id: photo.photoId, person_in_photo: photo.personInPhoto })),
              ...(hasText ? { has_text: true } : {}),
            }
          : { vocabulary_version: draft.vocabularyVersion, attribute: draft.attribute };
      items.push({
        Put: {
          TableName: this.#table,
          Item: {
            ...captureProposalKey(proposalId),
            type: ITEM_TYPE.proposal,
            proposal_id: proposalId,
            capture_id: bag.captureId,
            visit_id: bag.visitId,
            run_id: bag.runId,
            state: 'pending',
            decision_id: decisionId,
            reason_id: reasonId,
            version,
            created_at: at.toISOString(),
            ...body,
            expires_at: expires + PROPOSAL_TTL_SECONDS,
          },
          ConditionExpression: 'attribute_not_exists(pk)',
        },
      });
      if (draft.kind === 'entry' && hasText) {
        items.push({
          Put: {
            TableName: this.#table,
            Item: {
              ...captureProposalTextKey(proposalId),
              type: ITEM_TYPE.text,
              ...(draft.name === undefined ? {} : { name: draft.name }),
              ...(draft.maker === undefined ? {} : { maker: draft.maker }),
              until_ms: at.getTime() + PROPOSAL_TEXT_TTL_SECONDS * 1000,
              expires_at: expires + PROPOSAL_TEXT_TTL_SECONDS,
            },
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        });
      }
      stored.push({ proposalId, decisionId, reasonId });
    }
    return { items, stored };
  }

  public async listProposals(filter: { visitId?: string | undefined; state?: ProposalState | undefined }, page: { limit: number; cursor?: string | undefined }): Promise<ProposalPage> {
    if (filter.visitId !== undefined && !isId(filter.visitId)) return { items: [] };
    let below = page.cursor === undefined ? undefined : decodeCursor(page.cursor, isId);
    const matched: z.infer<typeof ProposalItem>[] = [];
    // The filters apply after the read, so the read goes on until a page and one more are found.
    for (;;) {
      const result = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          KeyConditionExpression: below === undefined ? '#pk = :pk' : '#pk = :pk AND #sk < :below',
          ExpressionAttributeNames: below === undefined ? { '#pk': 'pk' } : { '#pk': 'pk', '#sk': 'sk' },
          ExpressionAttributeValues: below === undefined ? { ':pk': PREFIX.captureProposals } : { ':pk': PREFIX.captureProposals, ':below': below },
          ScanIndexForward: false,
          Limit: 100,
          ConsistentRead: true,
        }),
      );
      const rows = result.Items ?? [];
      for (const row of rows) {
        const item = parseItem(ProposalItem, row, 'proposal');
        if ((filter.visitId === undefined || item.visit_id === filter.visitId) && (filter.state === undefined || item.state === filter.state)) matched.push(item);
        below = item.proposal_id;
        if (matched.length > page.limit) break;
      }
      if (matched.length > page.limit || result.LastEvaluatedKey === undefined) break;
    }
    const shown = matched.slice(0, page.limit);
    const now = this.#now().getTime();
    const items: AdminCaptureProposal[] = [];
    for (const item of shown) {
      let name: string | undefined;
      let maker: string | undefined;
      if (item.has_text === true) {
        const row = await this.#get(captureProposalTextKey(item.proposal_id));
        // A text past its 30 days is not shown even if the table's TTL has not removed it yet.
        const text = row === undefined ? undefined : parseItem(TextItem, row, 'proposal text');
        if (text !== undefined && text.until_ms > now) {
          name = text.name;
          maker = text.maker;
        }
      }
      items.push(
        AdminCaptureProposalSchema.parse({
          proposal_id: item.proposal_id,
          capture_id: item.capture_id,
          visit_id: item.visit_id,
          state: item.state,
          decision_id: item.decision_id,
          reason_id: item.reason_id,
          version: item.version,
          created_at: item.created_at,
          ...(item.vocabulary_version === undefined ? {} : { vocabulary_version: item.vocabulary_version }),
          ...(item.attributes === undefined ? {} : { attributes: item.attributes }),
          ...(item.attribute === undefined ? {} : { attribute: item.attribute }),
          ...(item.ean === undefined ? {} : { ean: item.ean }),
          ...(item.photos === undefined ? {} : { photos: item.photos }),
          ...(name === undefined ? {} : { name }),
          ...(maker === undefined ? {} : { maker }),
        }),
      );
    }
    const last = shown.at(-1);
    return matched.length > page.limit && last !== undefined ? { items, nextCursor: encodeCursor(last.proposal_id) } : { items };
  }

  // ---- reading a run ----

  public async readRun(runId: string): Promise<AnalysisRun | undefined> {
    if (!isId(runId)) return undefined;
    const rows: Item[] = [];
    let start: Record<string, unknown> | undefined;
    for (;;) {
      const result = await this.#client.send(
        new QueryCommand({
          TableName: this.#table,
          KeyConditionExpression: '#pk = :pk',
          ExpressionAttributeNames: { '#pk': 'pk' },
          ExpressionAttributeValues: { ':pk': analysisRunPartition(runId) },
          ConsistentRead: true,
          ...(start === undefined ? {} : { ExclusiveStartKey: start }),
        }),
      );
      rows.push(...(result.Items ?? []));
      start = result.LastEvaluatedKey;
      if (start === undefined) break;
    }
    const meta = rows.find((row) => row.type === ITEM_TYPE.run);
    if (meta === undefined) return undefined;
    const run = parseItem(RunItem, meta, 'run');
    const bags = rows.filter((row) => row.type === ITEM_TYPE.bag).map((row) => bagOf(parseItem(BagRunItem, row, 'run bag')));
    const count = (state: BagRunState): number => bags.filter((bag) => bag.state === state).length;
    const proposed = count('proposed');
    const failed = count('failed') + count('emptied');
    const stopped = count('budget_stopped');
    const open = count('queued');
    const waiting = open + stopped;
    const touched = bags.some((bag) => bag.turns.length > 0 || bag.state !== 'queued');
    const done = open === 0;
    const reasons = new Set(bags.map((bag) => bag.reasonId));
    let state: AnalysisRun['state'];
    let stopReason: AnalysisRun['stop_reason'];
    if (run.aborted === true) {
      state = 'failed';
      stopReason = 'run_error';
    } else if (!done) {
      state = touched ? 'running' : 'queued';
    } else if (stopped > 0) {
      state = 'stopped';
      stopReason = 'budget_stopped';
    } else if (proposed === 0 && failed > 0 && failed === bags.length) {
      state = 'failed';
      stopReason = reasons.has('model_unreadable') ? 'model_unreadable' : reasons.has('person_in_photo') ? 'person_in_photo' : 'run_error';
    } else {
      state = 'finished';
    }
    const finishedAt = done || run.aborted === true ? bags.map((bag) => bag.finishedAt ?? '').sort().at(-1) : undefined;
    const removed = bags.reduce((total, bag) => total + bag.removedPhotoIds.length, 0);
    const micro = bags.reduce((total, bag) => total + bag.turns.reduce((sum, turn) => sum + (turn.settled ?? turn.reserved), 0), 0);
    return AnalysisRunSchema.parse({
      run_id: run.run_id,
      visit_id: run.visit_id,
      state,
      started_at: run.started_at,
      ...(finishedAt === undefined || finishedAt === '' ? (run.aborted === true ? { finished_at: run.started_at } : {}) : { finished_at: finishedAt }),
      ...(stopReason === undefined ? {} : { stop_reason: stopReason }),
      bags_total: bags.length,
      bags_proposed: proposed,
      bags_failed: failed,
      bags_waiting: waiting,
      photos_removed: removed,
      spend: Math.ceil(micro / 1_000_000),
      cost_unit: 'eurocent',
    });
  }
}
