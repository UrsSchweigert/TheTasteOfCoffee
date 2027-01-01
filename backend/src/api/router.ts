// The router of the API Lambda: one function behind the HTTP API, a fixed
// table of routes. It dispatches: shelf, brews and recipes (five
// operations each), the bean catalogue: GET /barcodes/{barcode}, POST /beans, GET /beans/{bean_id}
// (catalogue.ts), the Open Food Facts lookup
// GET /barcodes/{barcode}/open_food_facts (open-food-facts.ts),
// the stored catalogue images GET /catalogue_images/{image_id} (catalogue-images.ts) and the label photo upload
// POST /beans/{bean_id}/label_photos and
// POST /label_photos/{photo_id}/complete (label-photos.ts),
// and the profile, export and account deletion: GET and PUT /profile,
// GET /export (export.ts) and DELETE /account (account.ts),
// the community numbers of one bean GET /beans/{bean_id}/community (community.ts: 404, then the
// entitlement or give-to-get, 403 with no body, then the numbers through readAggregate only).
//
// POST /subscription/transactions (subscription.ts, token) and POST /apple/notifications (the one
// route without a token besides GET /go, PUBLIC_ROUTES: matched before the caller is read, the authorizer is never used;
// Apple's signature is the check).
//
// GET /offers/status, GET /offers/coffees, GET /deals (token, free; the user is not read) and GET /go/{placement_id} (no token; reads only the
// path): the deals of the daily Awin scan (offers.ts, ADR 0121).
//
// GET /lists and GET /lists/{list_id} (routes/lists.ts, ADR 0083 point j): the operator's editorial lists; one list is paid
// except the free one, after the 404.
//
// The routes themselves are in routes/, one module per group (user-resources, beans, catalogue, curated, photos,
// community, lists, placement, offers, subscription, coach, contributor; the feedback route is in feedback.ts); this file holds the
// dependencies, the account group (profile, export, account deletion: the one place that knows the coach review
// port) and the assembly of the table. Order of the table: shelf, brews, recipes, beans, catalogue, curated, lists, photos, account,
// community, feedback, placement, offers, subscription, coach, contributor.
//
// The route shape, the one matcher and the input guards (`guard: 'bare' | 'no_query'`) are in
// route-table.ts, shared with the admin routers; a route's `path` is its contract template.
//
// Order of checks for every request:
// 1. Route: method and `rawPath` against the table. No match is 404 with no
//    body. That includes /health (its own Lambda, ADR 0007), a trailing
//    slash and any method a path does not declare (the contract declares no
//    405).
// 2. Caller: `userIdFromEvent`, the token subject only. None is 401.
// 3. Input: path parameters against the contract (ids against the `Id`
//    pattern; a barcode against `Barcode` and its check digit), the query
//    (only `cursor` and `limit`, on lists only), the body (see http.ts,
//    parseBody). Bad input is 400.
// 4. The operation. Repository errors map to 404 (not in the caller's
//    partition, or a referenced bean or shelf entry is missing), 409 (a shelf
//    entry that brews reference is deleted; a
//    bean for a barcode that already points to a bean; a bean from an Open
//    Food Facts hit the server has not cached), 400 (a cursor the repository
//    refuses), 401 (the caller's account tombstone is in force: every write
//    of a deleted account is refused, ADR 0017 Addendum) and 500 for
//    anything else. A write that raced another write is
//    tried up to three times in all, with a short random wait in between.
//    The Open Food Facts lookup answers 404, 409, 429 and 503 itself
//    (open-food-facts.ts) and logs a fixed error name and, for 503, a reason
//    code; a fetched hit also logs a fixed `image` code (stored, none, or why
//    the copy failed). The catalogue image route answers 404 and 500 itself,
//    and the label photo routes answer 404, 409, 429, 400 and 500 themselves
//    (label-photos.ts), with a fixed error code and, for a missing upload or
//    an orphaned label object, a fixed reason code.
//
// Matching uses `rawPath`, so the API must use the `$default` stage (no stage
// prefix in the path). Every response except a 2xx with content has no body.
// One log line per request: operation, status, request id and, on failure,
// the error class name (and a fixed reason code where there is one). Never a
// body, token, header, query, barcode, image id, image URL, user id, photo
// id, bean id, S3 key, presigned URL, policy, signature, credential or Open
// Food Facts text.
//
// The pick flow GET /roaster_countries, GET /roasters,
// GET /roasters/{roaster_id}/coffees and GET /catalogue_coffees/{id}, POST
// /beans with a catalogue coffee, and `catalogue_coffee` and `roaster` on the
// bean reads (catalogue-coffees.ts): paid since ADR 0093 (trial or
// subscribed, else 403 with no body), checked after the stage switch and before
// any lookup (coffeedb-gate.ts). The bean reads stay free: without paid access
// they answer the kept name and make no CoffeeDB call. CoffeeDB not reachable
// is 503 and the caller's day cap 429 on the pick-flow routes only, a bean read
// never fails because of CoffeeDB. Their answers are
// `Cache-Control: private, no-store`.
//
// GET /curated_makers and GET /curated_makers/{maker_id}/coffees (routes/curated.ts, curated-find.ts, ADR 0069 point 3):
// free, no sharing answers needed (a catalogue read, ADR 0120 point 7), the same for every caller.
//
// GET /catalogue_daily, "New today" (catalogue-daily.ts, ADR 0073): paid, the
// same up to three coffees for every caller on a UTC day; the caller is not read.
//
// The trusted contributor routes (routes/contributor.ts, ADR 0069): GET /contributor, PUT /contributor/consent and the
// /contributions routes. Their photos complete on POST /label_photos/{photo_id}/complete; DELETE /account deletes what
// they stored and GET /export holds it.
//
// The AI coach: POST /coach/explanations, POST /coach/shop_explanations and GET /coach/status (coach/api.ts, ADR 0078), paid and
// trial, with consent; refusals carry a CoachError body. Their log line adds the outcome code, the token counts
// and the duration, never a prompt or an answer. A PUT /profile that sets `consent.coach_review` to false
// deletes the session records and replaces the review key (through `coachReview`); DELETE /account
// deletes them too.
//
// While the sharing switch is on, the routes marked `sharingConsent` (the writes that add to or change shared data
// and the community reads, ADR 0120) answer 403 consent_required (consent.ts) to a caller without all three answers,
// and 503 when the switch cannot be read; after the rate limit, before the entitlement and the route's own checks.
//
// Export, account deletion, a consent withdrawal and the two
// subscription routes also write an audit record (src/audit/writer.ts), after
// the operation ran; it never changes the answer.
import type { UserId } from '../auth/user-id.ts';
import { cognitoUsernameFromEvent, userIdFromEvent } from '../auth/user-id.ts';
import { computeEntitlement } from '../entitlement/entitlement.ts';
import { AppleAuthorizationCodeSchema, ProfileInputSchema } from '../generated/contract.ts';
import type { Bean, ProfileInput } from '../generated/contract.ts';
import type { AuditProcess } from '../generated/audit.ts';
import { auditFailureLine } from '../audit/writer.ts';
import type { Audit } from '../audit/writer.ts';
import { AccountDeletedError, WriteConflictError } from '../repository/index.ts';
import type { ProfileRecord } from '../repository/index.ts';
import type { DailyService } from '../coffeedb/daily.ts';
import type { CoachDependencies } from '../coach/api.ts';
import type { CoachReviewRecords } from '../coach/review.ts';
import type { CatalogueImageStore } from '../images/catalogue-store.ts';
import type { PictureService } from '../pictures/service.ts';
import { deleteAccount } from './account.ts';
import type { AccountDeletionConfig } from './account.ts';
import { csvResponse, exportCsv } from './export.ts';
import { exportContributorItems } from './contributor.ts';
import type { CommunityReader } from './community.ts';
import type { TopRecipesReader } from './top-recipes.ts';
import type { RankingReader } from './rankings.ts';
import { coachRatingRoutes } from './coach-rating.ts';
import type { CoachRatingDependencies } from './coach-rating.ts';
import { feedbackRoutes } from './feedback.ts';
import type { FeedbackConfig } from './feedback.ts';
import type { PlacementConfig, PlacementStore } from './placement-events.ts';
import type { SubscriptionConfig, SubscriptionStore } from './subscription.ts';
import type { CoffeeDbDependencies } from './catalogue-coffees.ts';
import type { CuratedBrowse } from './curated-find.ts';
import type { EditorialListReader } from './lists.ts';
import { fingerprintFields } from '../log/fingerprint.ts';
import { ENTITLEMENT_REQUIRED, requirePaid } from './paid.ts';
import { CONSENT_REQUIRED, requireSharingConsent } from './consent.ts';
import { canOptOut, sharingOf } from '../entitlement/sharing.ts';
import { agreementDatesAfter, agreementsOf } from '../repository/agreements.ts';
import { writeRateRetryAfter } from './write-rate-limit.ts';
import type { WriteRateLimit } from './write-rate-limit.ts';
import type { LookResultStore } from './look-result.ts';
import type { TutorialsDependencies } from './tutorials.ts';
import type { LabelPhotoConfig } from './label-photos.ts';
import type { OpenFoodFactsLookupConfig } from './open-food-facts.ts';
import type { CursorSigner } from './cursor.ts';
import { empty, header, json, parseJsonBody } from './http.ts';
import { APP_PART, refusedByGuard, routeMatcher } from './route-table.ts';
import type { PathRoute } from './route-table.ts';
import type { ApiEvent, ApiResult } from './http.ts';
import { brewResource, recipeResource, shelfResource } from './resources.ts';
import type { ApiStore } from './resources.ts';
import { beanRoutes } from './routes/beans.ts';
import { catalogueRoutes } from './routes/catalogue.ts';
import { coachRoutes } from './routes/coach.ts';
import { curatedRoutes } from './routes/curated.ts';
import { listRoutes } from './routes/lists.ts';
import { communityRoutes, rankingRoutes, shelfCommunityRoutes } from './routes/community.ts';
import { contributorRoutes } from './routes/contributor.ts';
import type { ContributorDependencies } from './contributions.ts';
import type { ShelfCommunityReader } from './shelf-community.ts';
import { BAD_REQUEST, NOT_FOUND, WRITE_ATTEMPTS, attempt, defaultNow, failed, jitteredDelay, run } from './routes/kit.ts';
import type { Outcome, RouteDef } from './routes/kit.ts';
import { photoRoutes } from './routes/photos.ts';
import { placementRoutes } from './routes/placement.ts';
import { offerPublicRoutes, offerRoutes } from './routes/offers.ts';
import type { OffersDependencies } from './offers.ts';
import { publicRoutes, subscriptionRoutes } from './routes/subscription.ts';
import type { PublicRouteDef } from './routes/subscription.ts';
import { routesOf } from './routes/user-resources.ts';

export { WRITE_ATTEMPTS };

export interface LogEntry {
  readonly operation: string;
  readonly status: number;
  readonly request_id: string;
  readonly error?: string;
  /** A fixed reason code with some errors (the Open Food Facts lookup's 503). Never input or upstream text. */
  readonly reason?: string;
  /** What happened to the front image of a fetched Open Food Facts hit: a fixed code (ImageLogCode). */
  readonly image?: string;
  /** How many source coffees a pick-flow list left out (a number; never a name or id). */
  readonly dropped?: number;
  /** The coach routes' outcome code, token counts and duration (ADR 0078 point 9). Never a prompt, an answer or a user id. */
  readonly outcome?: string;
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly duration_ms?: number;
  readonly answer_rule?: string;
  readonly model_failure?: string;
  readonly spend_warning?: true;
  /** On a 500 only: a short hash of the error class and the first frames of its stack, paths stripped. Never a message. */
  readonly fingerprint?: string;
}

export interface ApiDependencies {
  readonly store: ApiStore;
  /** The cursor signer, or undefined if the key is unavailable (list routes then answer 500). */
  readonly cursorSigner: () => Promise<CursorSigner | undefined>;
  /** The Open Food Facts client and the daily cap. Absent: the lookup answers from the cache only, else 503. */
  readonly openFoodFacts?: OpenFoodFactsLookupConfig;
  /**
   * The CoffeeDB lookup and the kept records. Absent:
   * as lookups off (the pick flow answers not_available, an empty page or 404);
   * a bean read of a bean from a catalogue coffee then answers 200 with the
   * bean as stored. With the kept records but no lookup: the kept name.
   */
  readonly coffeeDb?: CoffeeDbDependencies;
  /** "New today": GET /catalogue_daily. Absent: the route answers 503, as with the feature off. */
  readonly daily?: DailyService;
  /** The Highlight flags and the account's daily report count: PUT .../look_result. Absent: the route answers 404 after the entitlement check. */
  readonly lookReports?: LookResultStore;
  /** The look reports per account and UTC day (LOOK_REPORT_DAILY_CAP). Absent: the contract's 30. */
  readonly lookReportDailyCap?: number;
  /** The catalogue image store in the photo bucket; absent without a usable PHOTO_BUCKET (no copies, GET is 404). */
  readonly catalogueImages?: CatalogueImageStore;
  /** The picture service of CoffeeDB coffees: the switch, the way back, the bucket and the fetch. Absent: pictures are off (the route is 404). */
  readonly pictures?: PictureService;
  /** The published curated coffees, for the browse lists without a barcode (ADR 0069 point 3). Absent: both routes answer 500. */
  readonly curated?: CuratedBrowse;
  /** The published editorial lists (ADR 0083 point j). Absent: both routes answer 500. */
  readonly lists?: EditorialListReader;
  /** The published tutorials and their switch (ADR 0092). Absent: GET /tutorials answers `available: false`. */
  readonly tutorials?: TutorialsDependencies;
  /**
   * The AI coach (ADR 0078): its configuration, switch, counters and model. Absent (the API function: the gateway
   * sends the coach routes to the coach function): POST /coach/explanations answers not_available and GET
   * /coach/status 500.
   */
  readonly coach?: CoachDependencies;
  /**
   * The coach's session records (ADR 0078 addendum section 7): deleted when a PUT /profile sets
   * `consent.coach_review` to false and on DELETE /account. Required: an unwired store would silently skip a deletion.
   */
  readonly coachReview: CoachReviewRecords;
  /**
   * The trusted contributor state and submissions (ADR 0060, ADR 0069). Required: DELETE /account and GET /export
   * reach it, and an unwired store would silently skip a deletion.
   */
  readonly contributors: ContributorDependencies;
  /**
   * The sharing switch (ADR 0102 point 8): true while the new sharing rule applies. Absent, or false: PUT and GET
   * /profile behave as before, with no `sharing` object and no refusal of an opt-out. The reader fails closed (a
   * missing or unreadable parameter is false) and never throws.
   */
  readonly sharingOn?: () => Promise<boolean>;
  /**
   * The sharing switch with the three states. When present it replaces `sharingOn`: `unread` (the parameter could not
   * be read) makes GET and PUT /profile and the `sharingConsent` routes (ADR 0120) answer 503 with no body and nothing
   * is written, so a failed read never looks like a switch that is off.
   */
  readonly sharingState?: () => Promise<'on' | 'off' | 'unread'>;
  /** The label photo store in the photo bucket and its daily cap; absent without a usable PHOTO_BUCKET (both routes 500). */
  readonly labelPhotos?: LabelPhotoConfig;
  /** The photo bucket, deletion log and user pool for DELETE /account; a missing part makes it 500 before anything changes. */
  readonly accountDeletion?: AccountDeletionConfig;
  /** The switch and model id of POST /coach/ratings; absent, the route is 503. */
  readonly coachRating?: CoachRatingDependencies;
  /** The daily limit of POST /feedback. Absent: the default (5); present with an undefined limit (a bad setting): the route is 503. */
  readonly feedback?: FeedbackConfig;
  /** The one read path of aggregate data (AggregateRepository); absent, the community route answers 500. */
  readonly aggregates?: CommunityReader & RankingReader & TopRecipesReader & ShelfCommunityReader;
  /** The placement counters: the registry read and the counter write; absent, the route answers 500. */
  readonly placements?: PlacementStore;
  /** The daily cap of POST /placement_events. Absent: the default; present with an undefined cap (a bad setting): the route is 503. */
  readonly placementConfig?: PlacementConfig;
  /** The deals of the Awin scan (ADR 0121). Absent: as with the offers switch off (nothing available, no deals, /go 404). */
  readonly offers?: OffersDependencies;
  /** The subscription writes; absent, both subscription routes answer 500. */
  readonly subscriptions?: SubscriptionStore;
  /** The stage's accepted App Store environments and product map. Absent: the sandbox only and the placeholder products. */
  readonly subscriptionConfig?: SubscriptionConfig;
  readonly log?: (entry: LogEntry) => void;
  /** The per-user write rate limit. Absent: off, the default in both stages; no counter is written. */
  readonly writeRateLimit?: WriteRateLimit;
  /** The audit writer. Absent: nothing is recorded. It never throws. */
  readonly audit?: Audit;
  /** Receives the line of an audit step that could not be read (the writer logs its own failed writes); for tests. */
  readonly auditLog?: (line: string) => void;
  /** The clock of the entitlement (the trial and the subscription expiry); for tests. Default: the system clock. */
  readonly now?: () => Date;
  /** Wait before retry number `retry` (1, 2) of a write that raced; for tests. Default: 10 to 50 ms, then 20 to 100 ms. */
  readonly retryDelayMs?: (retry: number) => number;
}


// ---- audit records (ADR 0048 points 3, 4 and 7) ----
// Written after the step ran, so they can neither gate nor change it; the writer
// never throws. Without `deps.audit` nothing here reads or writes anything.

/** A user's own request that ran: export or account deletion. */
async function auditUserRequest(deps: ApiDependencies, user: UserId, process: AuditProcess, completed: boolean): Promise<void> {
  await deps.audit?.({
    actor: 'user_request',
    process,
    subject: { kind: 'user', id: user.value },
    decision: completed ? 'request_completed' : 'request_failed',
    reason: completed ? 'none' : 'run_error',
    at: (deps.now ?? defaultNow)(),
  });
}

/** The answers whose turn from yes to no is a withdrawal while the sharing switch is on (ADR 0112, 0113, 0114). */
const WITHDRAWABLE = ['contribute_to_aggregates', 'contribute_shelf_statistics', 'contribute_roaster_talks', 'offers', 'ai_coach'] as const;

/**
 * Whether the caller shared before a PUT /profile that withdraws; 'unread' if that could not be read.
 * Switch off: a write of `contribute_to_aggregates` false. Switch on (ADR 0112): a write that turns one of the three
 * sharing answers, the offers answer or the AI-terms answer from true to false, or the superseded opt-out (ADR 0102)
 * on. An answer a full replace leaves out is false; `ai_coach` left out keeps its value. A write that withdraws nothing
 * answers false, and no record is made. The record holds ids only (the process, the user id, the outcome), never which answer.
 */
/** The sharing switch as the profile and `sharingConsent` routes read it; `unread` only with `sharingState`. */
async function sharingReading(deps: ApiDependencies): Promise<'on' | 'off' | 'unread'> {
  if (deps.sharingState !== undefined) {
    try {
      return await deps.sharingState();
    } catch {
      return 'unread';
    }
  }
  return (await deps.sharingOn?.()) === true ? 'on' : 'off';
}

async function consentBefore(deps: ApiDependencies, user: UserId, input: ProfileInput, sharingOn: boolean, prior: ProfileRecord | undefined | 'unread'): Promise<boolean | 'unread'> {
  if (deps.audit === undefined) return false;
  if (!sharingOn) {
    if (input.consent.contribute_to_aggregates) return false;
    try {
      return (await deps.store.getProfileRecord(user))?.values.consent.contribute_to_aggregates === true;
    } catch {
      return 'unread';
    }
  }
  const next = input.consent;
  const wouldWithdraw = WITHDRAWABLE.some((flag) => next[flag] !== true && !(flag === 'ai_coach' && next.ai_coach === undefined)) || next.sharing_opt_out === true;
  if (!wouldWithdraw) return false;
  if (prior === 'unread') return 'unread';
  const stored = prior?.values.consent;
  if (stored === undefined) return false;
  const answerWithdrawn = WITHDRAWABLE.some((flag) => stored[flag] === true && next[flag] !== true && !(flag === 'ai_coach' && next.ai_coach === undefined));
  return answerWithdrawn || (next.sharing_opt_out === true && stored.sharing_opt_out !== true);
}

/** A withdrawal is a PUT /profile that turns consent from yes to no (switch on: turns sharing into an opt-out). */
async function auditConsentWithdrawal(deps: ApiDependencies, user: UserId, before: boolean | 'unread', outcome: Outcome): Promise<void> {
  const status = outcome.result.statusCode ?? 500;
  // A refused request (400, 401 of a deleted account) was not carried out and is not a request of this kind.
  if (before === false || (status !== 200 && status < 500)) return;
  if (before === 'unread') {
    // Whether this was a withdrawal is unknown: no record is made up, the failure is reported like a failed write.
    (deps.auditLog ?? defaultAuditLog)(auditFailureLine('consent_withdrawal', new Error('unread')));
    return;
  }
  await auditUserRequest(deps, user, 'consent_withdrawal', status === 200);
}


function defaultAuditLog(line: string): void {
  console.log(line);
}

/** The caller's profile, export and account deletion (ADR 0017). User-scoped. */
const accountRoutes: RouteDef[] = [
  {
    method: 'GET',
    path: '/profile',
    parameters: {},
    operation: 'getProfile',
    guard: 'bare',
    handle: async ({ user, deps }) => {
      return run(async () => {
        const record = await deps.store.getProfileRecord(user);
        // No profile before the first PUT: the app runs onboarding.
        if (record === undefined) return empty(404);
        // The entitlement is computed here at the request's time, never stored (ADR 0046).
        const now = (deps.now ?? defaultNow)();
        const state = await sharingReading(deps);
        if (state === 'unread') return empty(503);
        const sharing = state === 'on' ? { sharing: sharingOf(record, now), agreements: agreementsOf(record.values, record) } : {};
        return json(200, { ...record.values, entitlement: computeEntitlement(record, now), ...sharing });
      });
    },
  },
  {
    method: 'PUT',
    path: '/profile',
    parameters: {},
    operation: 'putProfile',
    guard: 'no_query',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = parseJsonBody(event, ProfileInputSchema);
      if (input === undefined) return BAD_REQUEST;
      const state = await sharingReading(deps);
      if (state === 'unread') return failed(503, new Error('unread'));
      const sharingOn = state === 'on';
      // The profile as it is before the write: the opt-out check, the audit line and the `sharing` answer all use this
      // one read (the entitlement fields do not change in a profile write), so a failing read after the write cannot
      // turn a stored opt-out into a 500.
      let prior: ProfileRecord | undefined | 'unread' = 'unread';
      if (sharingOn) {
        try {
          prior = await deps.store.getProfileRecord(user);
        } catch {
          prior = 'unread';
        }
      }
      // An opt-out is for subscribers only, decided from the entitlement the server computes now (ADR 0102 points 2 and 5).
      if (sharingOn && input.consent.sharing_opt_out === true) {
        if (prior === 'unread') return failed(500, new Error('unread'));
        if (prior === undefined || !canOptOut(computeEntitlement(prior, (deps.now ?? defaultNow)()))) return { result: empty(403), error: ENTITLEMENT_REQUIRED };
      }
      const before = await consentBefore(deps, user, input, sharingOn, prior);
      let outcome = await run(async () => {
        const at = (deps.now ?? defaultNow)();
        const values = await attempt(() => deps.store.putProfile(user, input, at), deps.retryDelayMs ?? jitteredDelay);
        if (!sharingOn || prior === 'unread') return json(200, values);
        // Computed from the stored values of this write and the creation time and subscription read before it (a first write starts the trial now).
        const record = { ...(prior ?? { createdAt: at.toISOString() }), values };
        // The dates the repository stored for this write, from the same function and the same time (a replayed PUT keeps them).
        const dates = agreementDatesAfter(prior === undefined ? undefined : { values: prior.values, answeredAt: prior.answeredAt, aiTermsAt: prior.aiTermsAt }, values, at.toISOString());
        return json(200, { ...values, sharing: sharingOf(record, at), agreements: agreementsOf(values, dates) });
      });
      // Switching the coach review off deletes the session records at once (ADR 0078 addendum section 7).
      if (outcome.result.statusCode === 200 && input.consent.coach_review === false) {
        try {
          await deps.coachReview.deleteAllOf(user);
        } catch (error) {
          // The flag is stored; the app repeats the write, which deletes again.
          outcome = failed(500, error);
        }
      }
      await auditConsentWithdrawal(deps, user, before, outcome);
      return outcome;
    },
  },
  {
    method: 'GET',
    path: '/export',
    parameters: {},
    operation: 'exportData',
    guard: 'bare',
    handle: async ({ user, deps }) => {
      let outcome: Outcome;
      try {
        outcome = { result: csvResponse(exportCsv({ ...(await deps.store.exportItems(user)), ...(await exportContributorItems(deps.contributors, user)) })) };
      } catch (error) {
        // ExportTooLargeError: over MAX_EXPORT_BYTES, the Lambda response limit (export.ts).
        outcome = failed(500, error);
      }
      await auditUserRequest(deps, user, 'export', outcome.result.statusCode === 200);
      return outcome;
    },
  },
  {
    method: 'DELETE',
    path: '/account',
    parameters: {},
    operation: 'deleteAccount',
    guard: 'bare',
    // Exempt from the tombstone check: a retry, and a repeat after the 204, must run again.
    handle: async ({ event, user, deps }) => {
      let outcome: Outcome;
      try {
        // ADR 0119: a value the contract's schema refuses counts as absent, never a 400.
        const code = AppleAuthorizationCodeSchema.safeParse(header(event, 'apple-authorization-code'));
        outcome = await deleteAccount(deps.store, deps.accountDeletion, deps.coachReview, deps.contributors, user, cognitoUsernameFromEvent(event), code.data);
      } catch (error) {
        outcome = failed(500, error);
      }
      // The record is outside the user's partition, so it outlives the deletion (ADR 0048 point 5).
      await auditUserRequest(deps, user, 'account_deletion', outcome.result.statusCode === 204);
      return outcome;
    },
  },
];


/** A route as the tests read it: the path template also split on `/` (the structure tests compare it with the contract). */
export type Route = RouteDef & { readonly segments: readonly string[] };
type PublicRoute = PublicRouteDef & { readonly segments: readonly string[] };

function withSegments<R extends PathRoute>(route: R): R & { readonly segments: readonly string[] } {
  return { ...route, segments: route.path.split('/') };
}


/** The routes served without a token (exported for the router tests: they are in the contract with `security: []`). */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [...publicRoutes(), ...offerPublicRoutes()].map(withSegments);

/** Every route this Lambda serves. */
export const ROUTES: readonly Route[] = ([
  ...routesOf(shelfResource),
  ...routesOf(brewResource),
  ...routesOf(recipeResource),
  ...beanRoutes(),
  ...catalogueRoutes(),
  ...curatedRoutes(),
  ...listRoutes(),
  ...photoRoutes(),
  ...accountRoutes,
  ...communityRoutes(),
  ...rankingRoutes(),
  ...shelfCommunityRoutes(),
  ...feedbackRoutes(),
  ...coachRatingRoutes(),
  ...placementRoutes(),
  ...offerRoutes(),
  ...subscriptionRoutes(),
  ...coachRoutes(),
  ...contributorRoutes(),
] satisfies RouteDef[]).map(withSegments);

const matchRoute = routeMatcher(ROUTES, APP_PART);
const matchPublic = routeMatcher(PUBLIC_ROUTES, APP_PART);

function defaultLog(entry: LogEntry): void {
  console.log(JSON.stringify(entry));
}

/**
 * Counts the request; true when it may go on.
 * - Over the limit: false (429).
 * - The counter still conflicted with a parallel request of the same user after the repository's attempts
 *   (WriteConflictError): false too. A burst of parallel requests is exactly what the limit is for, so it must
 *   never pass uncounted; the 429 carries Retry-After and the app tries again.
 * - A deleted account (AccountDeletedError): true, with its own fixed log word; the handler refuses it (401).
 * - Any other failure (outage, throttling): fail open, logged as a fixed word; the limit never causes an outage.
 */
async function countWrite(limit: WriteRateLimit, user: UserId, log: (entry: LogEntry) => void, requestId: string, operation: string): Promise<boolean> {
  try {
    return await limit.counter.countWrite(user, limit.perMinute);
  } catch (error) {
    if (error instanceof WriteConflictError) return false;
    const reason = error instanceof AccountDeletedError ? 'write_rate_account_deleted' : 'write_rate_counter_failed';
    log({ operation, status: 0, request_id: requestId, error: error instanceof Error ? error.name : 'unknown', reason });
    return true;
  }
}

/** The API handler for the given dependencies. */
export function createApi(deps: ApiDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log = deps.log ?? defaultLog;
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const rawRequestId: unknown = event.requestContext?.requestId;
    const requestId = typeof rawRequestId === 'string' ? rawRequestId : '';
    const done = (operation: string, outcome: Outcome): ApiResult => {
      log({
        operation,
        status: outcome.result.statusCode ?? 500,
        request_id: requestId,
        ...(outcome.error === undefined ? {} : { error: outcome.error }),
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
        ...(outcome.image === undefined ? {} : { image: outcome.image }),
        ...(outcome.dropped === undefined ? {} : { dropped: outcome.dropped }),
        ...outcome.coach,
        ...fingerprintFields(outcome.result.statusCode ?? 500, outcome),
      });
      return outcome.result;
    };

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const method = event.requestContext?.http?.method;
    const rawPath: unknown = event.rawPath;
    const openMatch = matchPublic(method, rawPath);
    if (openMatch !== undefined) {
      const open = openMatch.route;
      try {
        if (refusedByGuard(open.guard, event)) return done(open.operation, { ...BAD_REQUEST, error: 'RequestRejected', reason: 'bad_query' });
        return done(open.operation, await open.handle({ event, deps, params: openMatch.params }));
      } catch (error) {
        return done(open.operation, failed(500, error));
      }
    }
    const matched = matchRoute(method, rawPath);
    if (matched === undefined) return done('unknown', NOT_FOUND);
    const { route, params } = matched;

    const user = userIdFromEvent(event);
    if (user === undefined) return done(route.operation, { result: empty(401) });

    for (const [name, value] of Object.entries(params)) {
      const schema = Object.hasOwn(route.parameters, name) ? route.parameters[name] : undefined;
      if (schema?.safeParse(value).success !== true) return done(route.operation, BAD_REQUEST);
    }

    try {
      // The write rate limit: one counter write per write request, only when switched on.
      if (route.rateLimited === true && deps.writeRateLimit !== undefined) {
        const now = (deps.now ?? defaultNow)();
        const within = await countWrite(deps.writeRateLimit, user, log, requestId, route.operation);
        if (!within) {
          const result = empty(429);
          return done(route.operation, { result: { ...result, headers: { ...result.headers, 'retry-after': String(writeRateRetryAfter(now)) } }, error: 'WriteRateLimited' });
        }
      }
      // Missing sharing answers (ADR 0120): after the rate limit, before the entitlement and every check of the route,
      // so a refused request reads nothing further and writes nothing. The profile is read only while the switch is on.
      let profiles: Pick<ApiStore, 'getProfileRecord'> = deps.store;
      if (route.sharingConsent === true) {
        const state = await sharingReading(deps);
        if (state === 'unread') return done(route.operation, { result: empty(503), error: 'SharingSwitchUnread' });
        if (state === 'on') {
          const consent = await requireSharingConsent(deps.store, user);
          if ('refused' in consent) return done(route.operation, { result: consent.refused, error: CONSENT_REQUIRED });
          // The paid check below uses this read instead of a second one.
          profiles = { getProfileRecord: () => Promise.resolve(consent.record) };
        }
      }
      // The central paid check: once, before the handler, so before any data read.
      let entitled = true;
      let bean: Bean | undefined;
      if (route.beforePaid !== undefined) {
        const before = await route.beforePaid({ event, user, params, deps });
        if ('refuse' in before) return done(route.operation, before.refuse);
        bean = before.bean;
      }
      // A CoffeeDB route reads its stage switch first: off answers the route's off answer to everyone, with no entitlement read.
      let handlerDeps = deps;
      const switchedOff = route.paid === true && route.gate !== undefined && !(await route.gate.on(deps));
      if (route.gate !== undefined && switchedOff) handlerDeps = route.gate.off(deps);
      if (route.paid === true && route.paidInHandler !== true && !switchedOff) {
        const denied = await requirePaid(profiles, user, (deps.now ?? defaultNow)());
        if (denied !== undefined) {
          const base = { event, user, params, deps };
          if (route.paidUnless === undefined || !(await route.paidUnless(base))) return done(route.operation, { result: denied.result, error: ENTITLEMENT_REQUIRED });
          entitled = false;
        }
      }
      if (refusedByGuard(route.guard, event)) return done(route.operation, BAD_REQUEST);
      return done(route.operation, await route.handle({ event, user, params, deps: handlerDeps, entitled, ...(bean === undefined ? {} : { bean }) }));
    } catch (error) {
      return done(route.operation, failed(500, error));
    }
  };
}
