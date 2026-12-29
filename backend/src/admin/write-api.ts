// The admin write routes (M4-T37; ADR 0048 point 6, ADR 0051; contracts/admin.openapi.yaml).
// Their own Lambda and entry (src/handlers/admin-write.ts), with their own role:
// the read Lambda stays read-only. The routes here, all POST:
//   /admin/bean_states, /admin/thresholds, /admin/placements,
//   /admin/proposal_decisions, /admin/overrides
// each with a `/dry_run` twin. The brand link write of the same contract belongs
// to M7; an unrouted path is 404.
//
// The curated routes (M8-T10; ADR 0069), each with a `/dry_run` twin: /admin/curated_makers,
// /admin/curated_entries, /admin/curated_publications, /admin/contribution_rejections.
// The trusted contributor role (ADR 0069 point 4): /admin/contributors, with its `/dry_run` twin.
// The editorial lists (ADR 0083 point j): /admin/lists, /admin/list_publications, each with a `/dry_run` twin.
// The removal of an Awin deal (ADR 0121 point 5): /admin/deals/{placement_id}/removal, with its `/dry_run` twin.
//
// Order of checks for every request:
// 1. Route: method and `rawPath`. No match is 404, no body.
// 2. Caller: operatorFromEvent (src/admin/operator.ts, the only reader of the
//    token's claims). Not an operator, or the client id is not configured, is 403.
//    The operator's id is the token's subject; the body, path and query never name one.
// 3. Path parameters (the contract's pattern) and body: the contract's strict schema (unknown properties, any string outside
//    its enum or pattern, a missing field: 400). The dry run takes the request
//    fields, the write takes the same fields and `confirmation_id`.
// 4. The store. A dry run changes nothing but the confirmation and answers the
//    effect with the confirmation id. A write needs that id, which is bound to
//    this operator, this action and a hash of the other body fields; a replayed,
//    expired or mismatched id, or state that moved since the dry run, is 409.
//    Not found is 404; a value the stored state makes invalid (a threshold out
//    of bounds, a change that changes nothing, a proposal that is not open) is 400.
// 5. The answer is parsed against the contract's response schema before it is sent.
//
// One log line per request: operation, status, request id and, on failure, the
// error class name. Never an id from the body, a body or a token.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { empty, hasNoBody, json, parseJsonBody } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import { ADMIN_PART, routeMatcher } from '../api/route-table.ts';
import type { PathRoute } from '../api/route-table.ts';
import type { LogEntry } from '../api/router.ts';
import {
  AppliedSchema,
  BeanStateChangeConfirmedSchema,
  BeanStateChangeSchema,
  ContributionRejectionConfirmedSchema,
  ContributionRejectionSchema,
  ContributorChangeConfirmedSchema,
  ContributorChangeSchema,
  CuratedEntryEditConfirmedSchema,
  CuratedEntryEditSchema,
  CuratedMakerEditConfirmedSchema,
  CuratedMakerEditSchema,
  CuratedPublicationConfirmedSchema,
  CuratedPublicationSchema,
  DealPlacementIdSchema,
  DealRemovalConfirmedSchema,
  DealRemovalSchema,
  DryRunSchema,
  EditorialListEditConfirmedSchema,
  EditorialListEditSchema,
  EditorialListPublicationConfirmedSchema,
  EditorialListPublicationSchema,
  OverrideConfirmedSchema,
  OverrideSchema,
  PlacementEditConfirmedSchema,
  PlacementEditSchema,
  ProposalDecisionConfirmedSchema,
  ProposalDecisionSchema,
  ThresholdChangeConfirmedSchema,
  ThresholdChangeSchema,
} from '../generated/admin.ts';
import type { AdminAction, AdminWriteStore, ApplyResult, Binding, DealRemovalTarget, DryRunResult } from '../repository/admin-write-repository.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';
import { operatorFromEvent } from './operator.ts';

export interface AdminWriteDependencies {
  readonly store: AdminWriteStore;
  /** The operator app client id (OPERATOR_CLIENT_ID). Absent: every request is refused (403). */
  readonly operatorClientId: string | undefined;
  /** One structured line per request. */
  readonly log?: (entry: LogEntry) => void;
}

interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
  /** Hash of the thrown error's place, set on a caught 500 (M19-T25). */
  readonly fingerprint?: string;
}

/** Keys sorted at every level, so the same body always hashes the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
}

/** The hash a confirmation is bound to: every body field except the confirmation id. */
export function bodyHash(body: Record<string, unknown>): string {
  const rest = Object.fromEntries(Object.entries(body).filter(([name]) => name !== 'confirmation_id'));
  return createHash('sha256').update(JSON.stringify(canonical(rest))).digest('hex');
}

interface Route extends PathRoute {
  readonly operation: string;
  readonly action: AdminAction;
  /** A dry run: `dry`; the write: `apply`. */
  readonly kind: 'dry' | 'apply';
  readonly schema: z.ZodType<Record<string, unknown>>;
  /** The path parameters of a route that has some. Their values join the body the store gets and the confirmation is bound to. */
  readonly params?: z.ZodType<Record<string, string>>;
  readonly dry: (store: AdminWriteStore, operator: string, body: never, binding: Binding) => Promise<DryRunResult>;
  readonly apply: (store: AdminWriteStore, operator: string, body: never, confirmationId: string, binding: Binding) => Promise<ApplyResult>;
}

type Dry<B> = (store: AdminWriteStore, operator: string, body: B, binding: Binding) => Promise<DryRunResult>;
type Apply<B> = (store: AdminWriteStore, operator: string, body: B, confirmationId: string, binding: Binding) => Promise<ApplyResult>;

function route<B extends Record<string, unknown>>(
  operation: string,
  path: string,
  action: AdminAction,
  schemas: { readonly dry: z.ZodType<B>; readonly confirmed: z.ZodType<B & { confirmation_id: string }> },
  handlers: { readonly dry: Dry<B>; readonly apply: Apply<B> },
): Route[] {
  const base = { method: 'POST' as const, action, dry: handlers.dry as Route['dry'], apply: handlers.apply as Route['apply'] };
  return [
    { ...base, operation: `${operation}DryRun`, path: `${path}/dry_run`, kind: 'dry', schema: schemas.dry },
    { ...base, operation, path, kind: 'apply', schema: schemas.confirmed },
  ];
}

export const WRITE_ROUTES: readonly Route[] = [
  ...route(
    'adminSetBeanState',
    '/admin/bean_states',
    'bean_state',
    { dry: BeanStateChangeSchema, confirmed: BeanStateChangeConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunBeanState(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyBeanState(operator, body, id, binding) },
  ),
  ...route(
    'adminChangeThreshold',
    '/admin/thresholds',
    'threshold',
    { dry: ThresholdChangeSchema, confirmed: ThresholdChangeConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunThreshold(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyThreshold(operator, body, id, binding) },
  ),
  ...route(
    'adminEditPlacement',
    '/admin/placements',
    'placement',
    { dry: PlacementEditSchema, confirmed: PlacementEditConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunPlacement(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyPlacement(operator, body, id, binding) },
  ),
  ...route(
    'adminDecideProposal',
    '/admin/proposal_decisions',
    'proposal',
    { dry: ProposalDecisionSchema, confirmed: ProposalDecisionConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunProposal(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyProposal(operator, body, id, binding) },
  ),
  ...route(
    'adminOverrideDecision',
    '/admin/overrides',
    'override',
    { dry: OverrideSchema, confirmed: OverrideConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunOverride(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyOverride(operator, body, id, binding) },
  ),
  // M8-T10 (ADR 0069): curated makers, entry drafts, publications and the rejection of a submission.
  ...route(
    'adminSaveCuratedMaker',
    '/admin/curated_makers',
    'curated_maker',
    { dry: CuratedMakerEditSchema, confirmed: CuratedMakerEditConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunCuratedMaker(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyCuratedMaker(operator, body, id, binding) },
  ),
  ...route(
    'adminSaveCuratedEntry',
    '/admin/curated_entries',
    'curated_entry',
    { dry: CuratedEntryEditSchema, confirmed: CuratedEntryEditConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunCuratedEntry(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyCuratedEntry(operator, body, id, binding) },
  ),
  ...route(
    'adminPublishCuratedEntry',
    '/admin/curated_publications',
    'curated_publication',
    { dry: CuratedPublicationSchema, confirmed: CuratedPublicationConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunCuratedPublication(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyCuratedPublication(operator, body, id, binding) },
  ),
  ...route(
    'adminRejectContribution',
    '/admin/contribution_rejections',
    'contribution_rejection',
    { dry: ContributionRejectionSchema, confirmed: ContributionRejectionConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunContributionRejection(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyContributionRejection(operator, body, id, binding) },
  ),
  // ADR 0069 point 4: give or take back the trusted contributor role, by contributor code.
  ...route(
    'adminSetContributor',
    '/admin/contributors',
    'contributor',
    { dry: ContributorChangeSchema, confirmed: ContributorChangeConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunContributor(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyContributor(operator, body, id, binding) },
  ),
  // ADR 0083 point j: the editorial lists, saved and published.
  ...route(
    'adminEditList',
    '/admin/lists',
    'editorial_list',
    { dry: EditorialListEditSchema, confirmed: EditorialListEditConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunEditorialList(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyEditorialList(operator, body, id, binding) },
  ),
  ...route(
    'adminPublishList',
    '/admin/list_publications',
    'editorial_list_publication',
    { dry: EditorialListPublicationSchema, confirmed: EditorialListPublicationConfirmedSchema },
    { dry: (store, operator, body, binding) => store.dryRunListPublication(operator, body, binding), apply: (store, operator, body, id, binding) => store.applyListPublication(operator, body, id, binding) },
  ),
  // ADR 0121 point 5: the body names nothing; the deal is in the path, whose value the handler adds to the body.
  ...route<Record<string, unknown>>(
    'adminRemoveDeal',
    '/admin/deals/{placement_id}/removal',
    'deal_removal',
    { dry: DealRemovalSchema, confirmed: DealRemovalConfirmedSchema },
    {
      dry: (store, operator, body, binding) => store.dryRunDealRemoval(operator, body as unknown as DealRemovalTarget, binding),
      apply: (store, operator, body, id, binding) => store.applyDealRemoval(operator, body as unknown as DealRemovalTarget, id, binding),
    },
  ).map((entry) => ({ ...entry, params: z.strictObject({ placement_id: DealPlacementIdSchema }) })),
];

/** The routes' operation ids, for the structural tests. */
export const WRITE_OPERATIONS: readonly string[] = WRITE_ROUTES.map((entry) => entry.operation);

function answerOf(result: DryRunResult | ApplyResult): Outcome {
  if (result.kind === 'not_found') return { result: empty(404) };
  if (result.kind === 'invalid') return { result: empty(400) };
  if (result.kind === 'refused') return { result: empty(409) };
  const body =
    'confirmationId' in result
      ? { confirmation_id: result.confirmationId, expires_at: result.expiresAt, effect: result.effect }
      : { audit_id: result.auditId, ...(result.createdId === undefined ? {} : { created_id: result.createdId }) };
  const parsed = ('confirmationId' in result ? DryRunSchema : AppliedSchema).safeParse(body);
  // An answer that does not fit its own contract is a bug; it is never sent. The write stands even if photos could not be deleted: the log names it.
  if (!parsed.success) return { result: empty(500), error: 'ResponseInvalid' };
  return 'photosLeft' in result ? { result: json(200, parsed.data), error: 'PhotoDeletionIncomplete' } : { result: json(200, parsed.data) };
}

const matchRoute = routeMatcher(WRITE_ROUTES, ADMIN_PART);

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The handler of the admin write Lambda. It never throws: every failure is a status. */
export function createAdminWriteApi(deps: AdminWriteDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? ((): void => undefined);
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const requestId = event.requestContext?.requestId ?? '';
    const finish = (operation: string, outcome: Outcome): ApiResult => {
      log({ operation, status: outcome.result.statusCode ?? 0, request_id: requestId, ...(outcome.error === undefined ? {} : { error: outcome.error }), ...fingerprintFields(outcome.result.statusCode ?? 0, outcome) });
      return outcome.result;
    };
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the event may lack these at run time
    const method = event.requestContext?.http?.method;
    const found = matchRoute(method, event.rawPath);
    if (found === undefined) return finish('adminNoRoute', { result: empty(404) });
    const matched = found.route;
    try {
      const operator = operatorFromEvent(event, deps.operatorClientId);
      if (operator === undefined) {
        return finish(matched.operation, { result: empty(403), ...(deps.operatorClientId === undefined || deps.operatorClientId === '' ? { error: 'OperatorClientMissing' } : {}) });
      }
      // The write routes take no query.
      if (event.rawQueryString !== '') return finish(matched.operation, { result: empty(400) });
      if (hasNoBody(event)) return finish(matched.operation, { result: empty(400) });
      const parsed = parseJsonBody(event, matched.schema);
      const params = matched.params?.safeParse(found.params);
      if (parsed === undefined || params?.success === false) return finish(matched.operation, { result: empty(400) });
      const body: Record<string, unknown> = { ...parsed, ...params?.data };
      const binding: Binding = { action: matched.action, bodyHash: bodyHash(body) };
      if (matched.kind === 'dry') return finish(matched.operation, answerOf(await matched.dry(deps.store, operator, body as never, binding)));
      const confirmationId = body.confirmation_id;
      if (typeof confirmationId !== 'string') return finish(matched.operation, { result: empty(400) });
      return finish(matched.operation, answerOf(await matched.apply(deps.store, operator, body as never, confirmationId, binding)));
    } catch (error) {
      return finish(matched.operation, { result: empty(500), error: errorName(error), fingerprint: fingerprintOf(error) });
    }
  };
}
