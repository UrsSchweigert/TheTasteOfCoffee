// The admin read routes (ADR 0048, ADR 0051; contracts/admin.openapi.yaml).
// Their own Lambda and entry (src/handlers/admin-read.ts), not part of the app's
// router: the app's routes never see an operator token, and these routes never
// accept an app token.
//
// Routes here (GET only; nothing writes):
//   /admin/placements, /admin/placement_counters, /admin/deals, /admin/feedback, /admin/coach_ratings,
//   /admin/subscriptions/{lookup_id}, /admin/data_requests/{lookup_id},
//   /admin/rebuild_status, /admin/audit, /admin/proposals,
//   /admin/moderated_beans, /admin/thresholds, /admin/lists (ADR 0083 point j),
//   /admin/contributions, /admin/unverified_beans, /admin/photos/{photo_id},
//   /admin/curated_makers, /admin/curated_entries (ADR 0069 point 5),
//   /admin/contributors, /admin/contributors/{contributor_code} (ADR 0069 point 4: by code, never by account id),
//   /admin/shelf_stats (ADR 0086: exact per-coffee numbers, operator only, off by a stage switch),
//   /admin/coffees (ADR 0118: all coffees, counts only from the rater minimum).
// The brand and roaster reads of the same contract are not served here; an unrouted path is 404, and so are the curated and contributor routes when the
// store behind them is not configured. The two review reads show typed text (a
// contributor's name and maker) and the cached Open Food Facts text apart, as data;
// the photo route answers the stored JPEG with `private, no-store`.
//
// Order of checks for every request:
// 1. Route: method and `rawPath`. No match is 404, no body.
// 2. Caller: operatorFromEvent (access token of the operator client). Not an
//    operator, or the client id is not configured, is 403.
// 3. Input: the path id (an opaque account id), the query (only the route's own
//    names, each against its contract schema), 400 otherwise.
// 4. The read; the answer is parsed against the contract's response schema
//    before it is sent (an answer that does not fit is a 500, never sent).
//
// No aggregate or ranking is read in this file (invariant 4): the one numbers an
// admin route takes from one are the brew and tester counts of /admin/coffees,
// which the repository gives only from the rater minimum. A read leaves
// no audit record (ADR 0048 point 6: every applied write does, a read does not).
// One log line per request: operation, status, request id and, on failure, the
// error class name. Never an id, a query, a message or a token.
import type { z } from 'zod';
import { computeEntitlement } from '../entitlement/entitlement.ts';
import {
  AdminDealListSchema,
  AccountSummarySchema,
  ActorSchema,
  AdminCoffeePageSchema,
  AuditPageSchema,
  CoachRatingPageSchema,
  AdminContributionPageSchema,
  AdminContributorPageSchema,
  AdminContributorStateSchema,
  ContributorCodeSchema,
  AdminCuratedEntryPageSchema,
  AdminCuratedMakerPageSchema,
  AdminShelfStatsPageSchema,
  AdminUnverifiedBeanPageSchema,
  BeanStateSchema,
  ContributionStateSchema,
  CursorSchema,
  IdSchema,
  DaySchema,
  DecisionSchema,
  EditorialListAdminPageSchema,
  FeedbackPageSchema,
  ModeratedBeanPageSchema,
  OpaqueIdSchema,
  PlacementCounterListSchema,
  PlacementIdSchema,
  PlacementListSchema,
  ProcessSchema,
  RebuildStatusSchema,
  SubjectKindSchema,
  SubscriptionStateSchema,
  ThresholdListSchema,
} from '../generated/admin.ts';
import type { AuditRecord, RebuildRun } from '../generated/admin.ts';
import { InvalidCursorError, MAX_COUNTER_DAYS, MAX_COUNTER_ITEMS } from '../repository/index.ts';
import type { AdminReadStore, AuditFilter } from '../repository/index.ts';
import type { AwinDealStore } from '../repository/awin-deal-store.ts';
import type { ContributorStore } from '../repository/contributor-store.ts';
import type { CuratedPage, CuratedStore } from '../repository/curated-store.ts';
import type { EditorialListStore } from '../repository/editorial-list-store.ts';
import type { AdminPhotoReader } from '../images/admin-photo-store.ts';
import type { AdminCoffeeListPage } from '../repository/admin-coffees-read.ts';
import type { UnverifiedBeanPage } from '../repository/unverified-beans-read.ts';
import type { ShelfStatsPageRead } from '../shelf-stats/read.ts';
import { empty, hasNoBody, json, parseLimit, parseQuery } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import { ADMIN_PART, routeMatcher } from '../api/route-table.ts';
import type { PathRoute } from '../api/route-table.ts';
import type { LogEntry } from '../api/router.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';
import { operatorFromEvent } from './operator.ts';
import { listThresholds } from './thresholds.ts';

/** The reads of the curated routes. Absent: those routes are 404. */
export interface CuratedReadStore extends Pick<CuratedStore, 'listMakers' | 'listEntries' | 'listContributions' | 'findPhoto'> {
  listUnverifiedBeans(options: { readonly limit: number; readonly cursor?: string | undefined }): Promise<UnverifiedBeanPage>;
}

export interface AdminReadDependencies {
  readonly store: AdminReadStore;
  /** The curated makers, entries, submissions and the unverified-bean queue. */
  readonly curated?: CuratedReadStore | undefined;
  /** The trusted contributors (ADR 0069 point 4). Absent: the routes are 404. */
  readonly contributors?: Pick<ContributorStore, 'adminList' | 'adminState'> | undefined;
  /** The list of all coffees (ADR 0118). Absent: the route is 404. */
  readonly coffees?: { readonly readPage: (options: { readonly cursor?: string | undefined }) => Promise<AdminCoffeeListPage> } | undefined;
  /** The deals of the daily Awin scan and the removed ones (ADR 0121). Absent: the route is 404. */
  readonly deals?: Pick<AwinDealStore, 'readScan' | 'readRemoved'> | undefined;
  /** The editorial lists (ADR 0083 point j). Absent: the route is 404. */
  readonly lists?: Pick<EditorialListStore, 'adminList'> | undefined;
  /** The photo bucket, for `GET /admin/photos/{photo_id}`. */
  readonly photos?: AdminPhotoReader | undefined;
  /** Whether a tutorial photo exists, so `GET /admin/photos/{photo_id}` also reads `tutorial/` (ADR 0092 point 5). Absent: tutorial photos are not served. */
  readonly tutorials?: { readonly hasUploadedPhoto: (photoId: string) => Promise<boolean> } | undefined;
  /**
   * The operator shelf statistics (ADR 0086): the stage switch (true only while exactly `on`; never throws) and the page read. Absent: the
   * route is 404. Behind the operator check like every route here; every admin of the operator group may read it.
   */
  readonly shelfStats?: { readonly enabled: () => Promise<boolean>; readonly readPage: (options: { readonly limit: number; readonly cursor?: string | undefined }) => Promise<ShelfStatsPageRead> } | undefined;
  /** The operator app client id (OPERATOR_CLIENT_ID). Absent: every request is refused (403). */
  readonly operatorClientId: string | undefined;
  /** One structured line per request. */
  readonly log?: (entry: LogEntry) => void;
  /** Clock, for tests. */
  readonly now?: () => Date;
}

/** A nightly run older than this is not healthy (the job runs once a day; the margin covers a late start). */
export const REBUILD_MAX_AGE_MS = 36 * 60 * 60 * 1000;

const SUBSCRIPTION_PROCESSES = ['subscription_transaction', 'subscription_notification'] as const;
const REQUEST_PROCESSES = ['account_deletion', 'export', 'consent_withdrawal'] as const;
/** The contract's `recent` holds at most 50 records, `requests` at most 100. */
const MAX_RECENT = 50;
const MAX_REQUESTS = 100;

const DAY_MS = 24 * 60 * 60 * 1000;
const DEAL_COUNTER_DAYS = 30;

interface RouteContext {
  readonly event: ApiEvent;
  readonly deps: AdminReadDependencies;
  readonly now: Date;
  readonly param: string | undefined;
}

/** What a handler returns: the answer, or a status with no body; `error` is a fixed class name for the log. */
interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
  /** Hash of the thrown error's place, set on a caught 500. */
  readonly fingerprint?: string;
}

const bad = (): Outcome => ({ result: empty(400) });
const ok = <T>(schema: z.ZodType<T>, body: unknown): Outcome => {
  const parsed = schema.safeParse(body);
  // An answer that does not fit its own contract is a bug or a corrupt item; it is never sent.
  return parsed.success ? { result: json(200, parsed.data) } : { result: empty(500), error: 'ResponseInvalid' };
};

function parseParam<T>(schema: z.ZodType<T>, value: string | undefined): T | undefined {
  if (value === undefined) return undefined;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function parseLimitAndCursor(query: Map<string, string>): { limit: number; cursor: string | undefined } | undefined {
  const limit = parseLimit(query.get('limit'));
  const cursor = query.get('cursor');
  if (limit === undefined || (cursor !== undefined && !CursorSchema.safeParse(cursor).success)) return undefined;
  return { limit, cursor };
}

async function listPlacements(context: RouteContext): Promise<Outcome> {
  if (parseQuery(context.event, []) === undefined) return bad();
  return ok(PlacementListSchema, { items: await context.deps.store.placements() });
}

async function listCounters(context: RouteContext): Promise<Outcome> {
  const query = parseQuery(context.event, ['from', 'to', 'placement_id']);
  const from = parseParam(DaySchema, query?.get('from'));
  const to = parseParam(DaySchema, query?.get('to'));
  const rawPlacement = query?.get('placement_id');
  const placementId = rawPlacement === undefined ? undefined : parseParam(PlacementIdSchema, rawPlacement);
  if (query === undefined || from === undefined || to === undefined || (rawPlacement !== undefined && placementId === undefined)) return bad();
  const days = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS + 1;
  if (days < 1 || days > MAX_COUNTER_DAYS) return bad();
  const items = await context.deps.store.placementCounters({ from, to, placementId });
  // Narrower than the contract's list allows: ask for a shorter range or one placement.
  if (items.length > MAX_COUNTER_ITEMS) return bad();
  return ok(PlacementCounterListSchema, { items });
}

/** The deals of the last scan with their removals and the counter totals of the last 30 UTC days (ADR 0121 point 5). */
async function listDeals(context: RouteContext): Promise<Outcome> {
  const { deals, store } = context.deps;
  if (deals === undefined) return { result: empty(404) };
  if (parseQuery(context.event, []) === undefined) return bad();
  const scan = await deals.readScan();
  if (scan === undefined) return ok(AdminDealListSchema, { deals: [] });
  const removed = await deals.readRemoved();
  const day = (back: number): string => new Date(context.now.getTime() - back * DAY_MS).toISOString().slice(0, 10);
  const range = { from: day(DEAL_COUNTER_DAYS - 1), to: day(0) };
  const items = await Promise.all(
    scan.deals.map(async (deal) => {
      const counts = { shown: 0, tapped: 0, opened_in_store: 0 };
      for (const row of await store.placementCounters({ ...range, placementId: deal.placementId })) {
        counts.shown += row.counts.shown;
        counts.tapped += row.counts.tapped;
        counts.opened_in_store += row.counts.opened_in_store;
      }
      return {
        placement_id: deal.placementId,
        offer_kind: deal.offerKind,
        ...(deal.code === undefined ? {} : { code: deal.code }),
        shop_name: deal.shopName,
        title: deal.title,
        short_text: deal.shortText,
        link: deal.link,
        starts_at: deal.startsAt,
        ends_at: deal.endsAt,
        valid_until: deal.validUntil,
        removed: removed.has(deal.placementId),
        counts_30_days: counts,
      };
    }),
  );
  return ok(AdminDealListSchema, {
    deals: items,
    last_run: {
      at: scan.scannedAt.toISOString(),
      published: scan.deals.length,
      repaired: scan.repaired,
      dropped: scan.dropped.map((entry) => ({ drop_reason: entry.reason, count: entry.count })),
    },
  });
}

async function listFeedback(context: RouteContext): Promise<Outcome> {
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  const page = await context.deps.store.feedback(paging);
  return ok(FeedbackPageSchema, { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) });
}

/** The only admin route that returns a reason (ADR 0117). */
async function listCoachRatings(context: RouteContext): Promise<Outcome> {
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  const page = await context.deps.store.coachRatings(paging);
  return ok(CoachRatingPageSchema, { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) });
}

async function getSubscription(context: RouteContext): Promise<Outcome> {
  const lookupId = parseParam(OpaqueIdSchema, context.param);
  if (lookupId === undefined || parseQuery(context.event, []) === undefined) return bad();
  const { store } = context.deps;
  const [account, recent] = await Promise.all([store.account(lookupId), store.accountAudit(lookupId, SUBSCRIPTION_PROCESSES, MAX_RECENT)]);
  if (account.profile === undefined && !account.tombstone && recent.length === 0) return { result: empty(404) };
  const { profile } = account;
  const entitlement = computeEntitlement({ createdAt: profile?.createdAt, subscription: profile?.subscription }, context.now);
  const subscription = profile?.subscription;
  return ok(SubscriptionStateSchema, {
    state: entitlement.state,
    ...(entitlement.trial_ends_on === undefined ? {} : { trial_ends_on: entitlement.trial_ends_on }),
    ...(profile?.createdAt === undefined ? {} : { profile_created_at: profile.createdAt }),
    ...(subscription === undefined
      ? {}
      : {
          subscription: {
            product: subscription.product_id,
            expires_at: subscription.expires_at,
            environment: subscription.environment,
            ...(subscription.revoked_at === undefined ? {} : { revoked_at: subscription.revoked_at }),
            source: subscription.source,
          },
        }),
    recent,
  });
}

async function getDataRequests(context: RouteContext): Promise<Outcome> {
  const lookupId = parseParam(OpaqueIdSchema, context.param);
  if (lookupId === undefined || parseQuery(context.event, []) === undefined) return bad();
  const { store } = context.deps;
  const [account, requests] = await Promise.all([store.account(lookupId), store.accountAudit(lookupId, REQUEST_PROCESSES, MAX_REQUESTS)]);
  if (account.profile === undefined && !account.tombstone && requests.length === 0) return { result: empty(404) };
  const { profile } = account;
  return ok(AccountSummarySchema, {
    profile_exists: profile !== undefined,
    ...(profile === undefined ? {} : { locale: profile.locale, consent: profile.consent, item_counts: await store.itemCounts(lookupId) }),
    requests,
  });
}

/** The newest record of the nightly job that ended a run. */
function runOf(record: AuditRecord): RebuildRun {
  return {
    run_id: record.subject_id,
    at: record.at,
    outcome: record.decision_id,
    duration_s: record.counts?.duration_s ?? 0,
    counts: record.counts ?? {},
    // The run records no alarm of its own; a failed run is the one that raises it (ADR 0035 point 7, docs/05 Failure rule).
    alarm: record.decision_id === 'rebuild_failed',
  };
}

async function getRebuildStatus(context: RouteContext): Promise<Outcome> {
  if (parseQuery(context.event, []) === undefined) return bad();
  const page = await context.deps.store.auditPage({ limit: 20, filter: { process_id: 'nightly_rebuild', actor: 'job' } });
  const last = page.items.find((record) => record.decision_id === 'rebuild_completed' || record.decision_id === 'rebuild_failed');
  if (last === undefined) return ok(RebuildStatusSchema, { healthy: false });
  const run = runOf(last);
  const age = context.now.getTime() - Date.parse(run.at);
  return ok(RebuildStatusSchema, { healthy: last.decision_id === 'rebuild_completed' && age <= REBUILD_MAX_AGE_MS, last_run: run });
}

function auditFilter(query: Map<string, string>): AuditFilter | undefined {
  const filter: { -readonly [K in keyof AuditFilter]: AuditFilter[K] } = {};
  const process = query.get('process_id');
  const decision = query.get('decision_id');
  const actor = query.get('actor');
  const kind = query.get('subject_kind');
  if (process !== undefined) {
    const parsed = ProcessSchema.safeParse(process);
    if (!parsed.success) return undefined;
    filter.process_id = parsed.data;
  }
  if (decision !== undefined) {
    const parsed = DecisionSchema.safeParse(decision);
    if (!parsed.success) return undefined;
    filter.decision_id = parsed.data;
  }
  if (actor !== undefined) {
    const parsed = ActorSchema.safeParse(actor);
    if (!parsed.success) return undefined;
    filter.actor = parsed.data;
  }
  if (kind !== undefined) {
    const parsed = SubjectKindSchema.safeParse(kind);
    if (!parsed.success) return undefined;
    filter.subject_kind = parsed.data;
  }
  return filter;
}

async function listAudit(context: RouteContext): Promise<Outcome> {
  const query = parseQuery(context.event, ['process_id', 'decision_id', 'actor', 'subject_kind', 'cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  const filter = query === undefined ? undefined : auditFilter(query);
  if (paging === undefined || filter === undefined) return bad();
  const page = await context.deps.store.auditPage({ ...paging, filter });
  return ok(AuditPageSchema, { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) });
}

async function listProposals(context: RouteContext): Promise<Outcome> {
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  const page = await context.deps.store.auditPage({ ...paging, filter: { mode: 'proposed' }, openOnly: true });
  return ok(AuditPageSchema, { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) });
}

async function listModeratedBeans(context: RouteContext): Promise<Outcome> {
  const query = parseQuery(context.event, ['state', 'cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  const rawState = query?.get('state');
  const state = rawState === undefined ? undefined : parseParam(BeanStateSchema, rawState);
  if (paging === undefined || (rawState !== undefined && state === undefined)) return bad();
  const page = await context.deps.store.moderatedBeans({ ...paging, state });
  return ok(ModeratedBeanPageSchema, { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) });
}

async function getThresholds(context: RouteContext): Promise<Outcome> {
  if (parseQuery(context.event, []) === undefined) return bad();
  return ok(ThresholdListSchema, { items: listThresholds(await context.deps.store.thresholdValues()) });
}

/** A page of the curated reads, as the contract's page schema wants it. */
function pageBody<T>(page: CuratedPage<T>): { items: readonly T[]; next_cursor?: string } {
  return { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) };
}

async function listContributions(context: RouteContext): Promise<Outcome> {
  const curated = context.deps.curated;
  if (curated === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['state', 'cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  const rawState = query?.get('state');
  const state = rawState === undefined ? 'pending' : parseParam(ContributionStateSchema, rawState);
  if (paging === undefined || state === undefined) return bad();
  return ok(AdminContributionPageSchema, pageBody(await curated.listContributions({ state, ...paging })));
}

async function listUnverifiedBeans(context: RouteContext): Promise<Outcome> {
  const curated = context.deps.curated;
  if (curated === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  return ok(AdminUnverifiedBeanPageSchema, pageBody(await curated.listUnverifiedBeans(paging)));
}

async function listCuratedMakers(context: RouteContext): Promise<Outcome> {
  const curated = context.deps.curated;
  if (curated === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  return ok(AdminCuratedMakerPageSchema, pageBody(await curated.listMakers(paging)));
}

async function listCuratedEntries(context: RouteContext): Promise<Outcome> {
  const curated = context.deps.curated;
  if (curated === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['maker_id', 'cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  const rawMaker = query?.get('maker_id');
  const makerId = rawMaker === undefined ? undefined : parseParam(IdSchema, rawMaker);
  if (paging === undefined || (rawMaker !== undefined && makerId === undefined)) return bad();
  return ok(AdminCuratedEntryPageSchema, pageBody(await curated.listEntries({ ...paging, makerId })));
}

async function listContributors(context: RouteContext): Promise<Outcome> {
  const contributors = context.deps.contributors;
  if (contributors === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  return ok(AdminContributorPageSchema, pageBody(await contributors.adminList(paging)));
}

async function getContributorState(context: RouteContext): Promise<Outcome> {
  const contributors = context.deps.contributors;
  if (contributors === undefined) return { result: empty(404) };
  const code = parseParam(ContributorCodeSchema, context.param);
  if (code === undefined || parseQuery(context.event, []) === undefined) return bad();
  const state = await contributors.adminState(code);
  return state === undefined ? { result: empty(404) } : ok(AdminContributorStateSchema, state);
}

async function listEditorialLists(context: RouteContext): Promise<Outcome> {
  const lists = context.deps.lists;
  if (lists === undefined) return { result: empty(404) };
  if (parseQuery(context.event, []) === undefined) return bad();
  return ok(EditorialListAdminPageSchema, { items: await lists.adminList() });
}

/** The cursor is the only parameter: no search, filter, sort or page size (ADR 0118 point 8). */
async function listCoffees(context: RouteContext): Promise<Outcome> {
  const coffees = context.deps.coffees;
  if (coffees === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['cursor']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  const page = await coffees.readPage({ cursor: paging.cursor });
  return ok(AdminCoffeePageSchema, { items: page.items, ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }) });
}

async function listShelfStats(context: RouteContext): Promise<Outcome> {
  const stats = context.deps.shelfStats;
  if (stats === undefined) return { result: empty(404) };
  const query = parseQuery(context.event, ['cursor', 'limit']);
  const paging = query === undefined ? undefined : parseLimitAndCursor(query);
  if (paging === undefined) return bad();
  // Switch off: no read of the table at all, and no numbers.
  if (!(await stats.enabled())) return ok(AdminShelfStatsPageSchema, { enabled: false, items: [] });
  const page = await stats.readPage(paging);
  return ok(AdminShelfStatsPageSchema, {
    enabled: true,
    ...(page.computedAt === undefined ? {} : { computed_at: page.computedAt }),
    items: page.items,
    ...(page.nextCursor === undefined ? {} : { next_cursor: page.nextCursor }),
  });
}

/**
 * The stored, stripped JPEG of a picture under `catalogue/` (curated, the Open Food Facts copy, the capture fallback; ADR 0118
 * point 11), of a submission's photo, of a label photo of a bean still in review, or of a tutorial photo (draft or published).
 * A catalogue picture is what every user of the app may fetch, so it needs no record here; the other kinds are served only
 * when the table says the photo is one an operator may see.
 */
async function getPhoto(context: RouteContext): Promise<Outcome> {
  const { curated, photos, tutorials } = context.deps;
  if (photos === undefined || (curated === undefined && tutorials === undefined)) return { result: empty(404) };
  const photoId = parseParam(IdSchema, context.param);
  if (photoId === undefined || parseQuery(context.event, []) === undefined) return bad();
  let read = await photos.read('curated', photoId);
  if (read.kind === 'missing') {
    const found = await curated?.findPhoto(photoId);
    // A curated picture was just looked for.
    const kind = found === undefined ? ((await tutorials?.hasUploadedPhoto(photoId)) === true ? 'tutorial' : undefined) : found.kind === 'curated' ? undefined : found.kind;
    if (kind === undefined) return { result: empty(404) };
    read = await photos.read(kind, photoId);
  }
  if (read.kind === 'missing') return { result: empty(404) };
  if (read.kind === 'too_large') return { result: empty(404), error: 'AdminPhotoTooLarge' };
  const bytes = read.bytes;
  if (!(bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return { result: empty(500), error: 'AdminPhotoNotJpeg' };
  return {
    result: {
      statusCode: 200,
      headers: { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' },
      body: Buffer.from(bytes).toString('base64'),
      isBase64Encoded: true,
    },
  };
}

export interface Route extends PathRoute {
  readonly operation: string;
  readonly handle: (context: RouteContext) => Promise<Outcome>;
}

/** GET routes only. A path with a parameter passes it as the one value; it is validated by its handler. */
export const READ_ROUTES: readonly Route[] = [
  { operation: 'adminListPlacements', method: 'GET', path: '/admin/placements', handle: listPlacements },
  { operation: 'adminListLists', method: 'GET', path: '/admin/lists', handle: listEditorialLists },
  { operation: 'adminListDeals', method: 'GET', path: '/admin/deals', handle: listDeals },
  { operation: 'adminListPlacementCounters', method: 'GET', path: '/admin/placement_counters', handle: listCounters },
  { operation: 'adminListFeedback', method: 'GET', path: '/admin/feedback', handle: listFeedback },
  { operation: 'adminListCoachRatings', method: 'GET', path: '/admin/coach_ratings', handle: listCoachRatings },
  { operation: 'adminGetSubscription', method: 'GET', path: '/admin/subscriptions/{lookup_id}', handle: getSubscription },
  { operation: 'adminGetDataRequests', method: 'GET', path: '/admin/data_requests/{lookup_id}', handle: getDataRequests },
  { operation: 'adminGetRebuildStatus', method: 'GET', path: '/admin/rebuild_status', handle: getRebuildStatus },
  { operation: 'adminListAudit', method: 'GET', path: '/admin/audit', handle: listAudit },
  { operation: 'adminListProposals', method: 'GET', path: '/admin/proposals', handle: listProposals },
  { operation: 'adminListModeratedBeans', method: 'GET', path: '/admin/moderated_beans', handle: listModeratedBeans },
  { operation: 'adminListThresholds', method: 'GET', path: '/admin/thresholds', handle: getThresholds },
  { operation: 'adminListContributions', method: 'GET', path: '/admin/contributions', handle: listContributions },
  { operation: 'adminListUnverifiedBeans', method: 'GET', path: '/admin/unverified_beans', handle: listUnverifiedBeans },
  { operation: 'adminGetPhoto', method: 'GET', path: '/admin/photos/{photo_id}', handle: getPhoto },
  { operation: 'adminListCuratedMakers', method: 'GET', path: '/admin/curated_makers', handle: listCuratedMakers },
  { operation: 'adminListCuratedEntries', method: 'GET', path: '/admin/curated_entries', handle: listCuratedEntries },
  { operation: 'adminListContributors', method: 'GET', path: '/admin/contributors', handle: listContributors },
  { operation: 'adminGetContributor', method: 'GET', path: '/admin/contributors/{contributor_code}', handle: getContributorState },
  { operation: 'adminListShelfStats', method: 'GET', path: '/admin/shelf_stats', handle: listShelfStats },
  { operation: 'adminListCoffees', method: 'GET', path: '/admin/coffees', handle: listCoffees },
];

const matchRoute = routeMatcher(READ_ROUTES, ADMIN_PART);

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

/** The handler of the admin read Lambda. It never throws: every failure is a status. */
export function createAdminReadApi(deps: AdminReadDependencies): (event: ApiEvent) => Promise<ApiResult> {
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
    const path = event.rawPath;
    // Belt and braces: the read Lambda answers GET only, whatever its table holds (structure.test.ts reads this line).
    const matched = method === 'GET' ? matchRoute(method, path) : undefined;
    if (matched === undefined) return finish('adminNoRoute', { result: empty(404) });
    const { route } = matched;
    const param = matched.values[0];
    try {
      if (operatorFromEvent(event, deps.operatorClientId) === undefined) {
        return finish(route.operation, { result: empty(403), ...(deps.operatorClientId === undefined || deps.operatorClientId === '' ? { error: 'OperatorClientMissing' } : {}) });
      }
      if (!hasNoBody(event)) return finish(route.operation, bad());
      return finish(route.operation, await route.handle({ event, deps, now: deps.now?.() ?? new Date(), param }));
    } catch (error) {
      if (error instanceof InvalidCursorError) return finish(route.operation, { result: empty(400), error: errorName(error) });
      return finish(route.operation, { result: empty(500), error: errorName(error), fingerprint: fingerprintOf(error) });
    }
  };
}
