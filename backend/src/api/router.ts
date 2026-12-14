// The router of the API Lambda: one function behind the HTTP API, a fixed
// table of routes. It dispatches only the routes that have landed: shelf,
// brews and recipes, five operations each (task M1-T5), the bean
// catalogue: GET /barcodes/{barcode}, POST /beans, GET /beans/{bean_id}
// (task M1-T4a, catalogue.ts), the Open Food Facts lookup
// GET /barcodes/{barcode}/open_food_facts (task M1-T4b, open-food-facts.ts)
// the stored catalogue images GET /catalogue_images/{image_id} (task
// M1-T4c, catalogue-images.ts) and the label photo upload
// POST /beans/{bean_id}/label_photos and
// POST /label_photos/{photo_id}/complete (task M1-T4d, label-photos.ts),
// and the profile, export and account deletion: GET and PUT /profile,
// GET /export (export.ts) and DELETE /account (account.ts) (task M1-T6).
// (M4-T11) the community numbers of one bean GET /beans/{bean_id}/community (community.ts: 404, then the
// entitlement or give-to-get, 403 with no body, then the numbers through readAggregate only).
//
// (M4-T10) POST /subscription/transactions (subscription.ts, token) and POST /apple/notifications (the one
// route without a token, PUBLIC_ROUTES: matched before the caller is read, the authorizer is never used;
// Apple's signature is the check).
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
// (M7-T22, M7-T23, M7-T13) The pick flow GET /roaster_countries, GET /roasters,
// GET /roasters/{roaster_id}/coffees and GET /catalogue_coffees/{id}, POST
// /beans with a catalogue coffee, and `catalogue_coffee` and `roaster` on the
// bean reads (catalogue-coffees.ts): free for every signed-in user; CoffeeDB
// not reachable is 503 and the caller's day cap 429 on those routes only, a
// bean read never fails because of CoffeeDB. Their answers are
// `Cache-Control: private, no-store`.
//
// (M7-T100) GET /catalogue_daily, "New today" (catalogue-daily.ts, ADR 0073): the same
// up to three coffees for every caller on a UTC day; the caller is not read.
//
// (M15-T7) The AI coach: POST /coach/explanations and GET /coach/status (coach/api.ts, ADR 0078), paid and
// trial, with consent; refusals carry a CoachError body. Their log line adds the outcome code, the token counts
// and the duration, never a prompt or an answer. A PUT /profile that sets `consent.coach_review` to false
// deletes the session records and replaces the review key (M15-T19, through `coachReview`); DELETE /account
// deletes them too.
//
// (M4-T35) Export, account deletion, a consent withdrawal and the two
// subscription routes also write an audit record (src/audit/writer.ts), after
// the operation ran; it never changes the answer.
import type { z } from 'zod';
import type { UserId } from '../auth/user-id.ts';
import { cognitoUsernameFromEvent, userIdFromEvent } from '../auth/user-id.ts';
import { computeEntitlement } from '../entitlement/entitlement.ts';
import { IdSchema, LookResultReportSchema, ProfileInputSchema } from '../generated/contract.ts';
import type { Bean, ProfileInput } from '../generated/contract.ts';
import type { AuditProcess } from '../generated/audit.ts';
import { payloadDecision } from '../audit/subscription.ts';
import { auditFailureLine } from '../audit/writer.ts';
import type { Audit } from '../audit/writer.ts';
import {
  AccountDeletedError,
  BarcodeTakenError,
  BeanNotFoundError,
  CatalogueCoffeeTakenError,
  InvalidCursorError,
  InvalidKeyError,
  InvalidValuesError,
  ItemNotFoundError,
  OpenFoodFactsHitMissingError,
  ShelfEntryInUseError,
  ShelfEntryNotFoundError,
  WriteConflictError,
} from '../repository/index.ts';
import type { DailyService } from '../coffeedb/daily.ts';
import { getCoachStatus, postCoachExplanation } from '../coach/api.ts';
import type { CoachDependencies, CoachLog, CoachOutcome } from '../coach/api.ts';
import type { CoachReviewRecords } from '../coach/review.ts';
import type { CatalogueImageStore } from '../images/catalogue-store.ts';
import type { PictureService } from '../pictures/service.ts';
import { deleteAccount } from './account.ts';
import type { AccountDeletionConfig } from './account.ts';
import { csvResponse, exportCsv } from './export.ts';
import { getBeanCommunity } from './community.ts';
import type { CommunityReader } from './community.ts';
import { RANKING_QUERY, listRankings } from './rankings.ts';
import { TOP_RECIPES_QUERY, getBeanTopRecipes } from './top-recipes.ts';
import type { TopRecipesReader } from './top-recipes.ts';
import type { RankingReader } from './rankings.ts';
import { DEFAULT_FEEDBACK_DAILY_LIMIT, parseFeedback, postFeedback } from './feedback.ts';
import type { FeedbackConfig } from './feedback.ts';
import { DEFAULT_PLACEMENT_DAILY_CAP, parsePlacementEvents, postPlacementEvents } from './placement-events.ts';
import type { PlacementConfig, PlacementStore } from './placement-events.ts';
import {
  DEFAULT_ENVIRONMENTS,
  PLACEHOLDER_PRODUCTS,
  parseNotificationRequest,
  parseTransactionRequest,
  postAppleNotification,
  postSubscriptionTransaction,
} from './subscription.ts';
import type { SubscriptionConfig, SubscriptionOutcome, SubscriptionStore } from './subscription.ts';
import { BarcodeParameterSchema, createBean, getBean, getBeanRecord, lookupBarcode, parseBeanCreate } from './catalogue.ts';
import {
  CoffeeDbCallerCapError,
  CoffeeDbNotReachableError,
  ROASTERS_QUERY,
  ROASTER_COFFEES_QUERY,
  getCatalogueCoffee,
  listRoasterCoffees,
  listRoasterCountries,
  listRoasters,
  withCatalogueCoffee,
} from './catalogue-coffees.ts';
import type { CoffeeDbDependencies, PickFlowOutcome } from './catalogue-coffees.ts';
import { getCatalogueDaily } from './catalogue-daily.ts';
import { LOOK_CANDIDATE_DEFAULT, LOOK_CANDIDATE_MAX } from '../coffeedb/daily.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';
import { putLookResult } from './look-result.ts';
import { ENTITLEMENT_REQUIRED, requirePaid } from './paid.ts';
import { writeRateRetryAfter } from './write-rate-limit.ts';
import type { WriteRateLimit } from './write-rate-limit.ts';
import type { LookResultStore } from './look-result.ts';
import { getCatalogueImage } from './catalogue-images.ts';
import { getTutorialPicture, getTutorials } from './tutorials.ts';
import type { TutorialsDependencies } from './tutorials.ts';
import { getCataloguePicture } from './catalogue-pictures.ts';
import { completeLabelPhoto, createLabelPhotoUpload } from './label-photos.ts';
import type { LabelPhotoConfig, LabelPhotoOutcome } from './label-photos.ts';
import { lookupOpenFoodFacts } from './open-food-facts.ts';
import type { LookupResult, OpenFoodFactsLookupConfig } from './open-food-facts.ts';
import type { CursorSigner } from './cursor.ts';
import { empty, hasNoBody, json, parseBody, parseJsonBody, parseLimit, parseQuery, privateJson } from './http.ts';
import type { ApiEvent, ApiResult } from './http.ts';
import { brewResource, recipeResource, shelfResource } from './resources.ts';
import type { ApiStore, Resource } from './resources.ts';

/** The contract's LookLimitQuery (M7-T150): the look candidates of GET /catalogue_daily. */
const LOOK_LIMIT_QUERY = { minimum: 1, maximum: LOOK_CANDIDATE_MAX, default: LOOK_CANDIDATE_DEFAULT } as const;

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
  /** The coach routes' outcome code, token counts and duration (M15-T7; ADR 0078 point 9). Never a prompt, an answer or a user id. */
  readonly outcome?: string;
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly duration_ms?: number;
  readonly answer_rule?: string;
  readonly model_failure?: string;
  readonly spend_warning?: true;
  /** On a 500 only: a short hash of the error class and the first frames of its stack, paths stripped (M19-T25). Never a message. */
  readonly fingerprint?: string;
}

export interface ApiDependencies {
  readonly store: ApiStore;
  /** The cursor signer, or undefined if the key is unavailable (list routes then answer 500). */
  readonly cursorSigner: () => Promise<CursorSigner | undefined>;
  /** The Open Food Facts client and the daily cap. Absent: the lookup answers from the cache only, else 503. */
  readonly openFoodFacts?: OpenFoodFactsLookupConfig;
  /**
   * The CoffeeDB lookup and the kept records (M7-T22, M7-T23, M7-T13). Absent:
   * as lookups off (the pick flow answers not_available, an empty page or 404);
   * a bean read of a bean from a catalogue coffee then answers 200 with the
   * bean as stored. With the kept records but no lookup: the kept name.
   */
  readonly coffeeDb?: CoffeeDbDependencies;
  /** "New today" (M7-T100): GET /catalogue_daily. Absent: the route answers 503, as with the feature off. */
  readonly daily?: DailyService;
  /** The Highlight flags and the account's daily report count (M7-T146): PUT .../look_result. Absent: the route answers 404 after the entitlement check. */
  readonly lookReports?: LookResultStore;
  /** The look reports per account and UTC day (LOOK_REPORT_DAILY_CAP, M7-T156). Absent: the contract's 30. */
  readonly lookReportDailyCap?: number;
  /** The catalogue image store in the photo bucket; absent without a usable PHOTO_BUCKET (no copies, GET is 404). */
  readonly catalogueImages?: CatalogueImageStore;
  /** The picture service of CoffeeDB coffees (M7-T93): the switch, the way back, the bucket and the fetch. Absent: pictures are off (the route is 404). */
  readonly pictures?: PictureService;
  /** The published tutorials and their switch (M10-T15; ADR 0092). Absent: GET /tutorials answers `available: false`. */
  readonly tutorials?: TutorialsDependencies;
  /**
   * The AI coach (M15-T7; ADR 0078): its configuration, switch, counters and model. Absent (the API function: the gateway
   * sends the coach routes to the coach function, M15-T8): POST /coach/explanations answers not_available and GET
   * /coach/status 500.
   */
  readonly coach?: CoachDependencies;
  /**
   * The coach's session records (M15-T19; ADR 0078 addendum section 7): deleted when a PUT /profile sets
   * `consent.coach_review` to false and on DELETE /account. Required: an unwired store would silently skip a deletion.
   */
  readonly coachReview: CoachReviewRecords;
  /** The label photo store in the photo bucket and its daily cap; absent without a usable PHOTO_BUCKET (both routes 500). */
  readonly labelPhotos?: LabelPhotoConfig;
  /** The photo bucket, deletion log and user pool for DELETE /account; a missing part makes it 500 before anything changes. */
  readonly accountDeletion?: AccountDeletionConfig;
  /** The daily limit of POST /feedback. Absent: the default (5); present with an undefined limit (a bad setting): the route is 503. */
  readonly feedback?: FeedbackConfig;
  /** The one read path of aggregate data (AggregateRepository); absent, the community route answers 500. */
  readonly aggregates?: CommunityReader & RankingReader & TopRecipesReader;
  /** The placement counters (M4-T16): the registry read and the counter write; absent, the route answers 500. */
  readonly placements?: PlacementStore;
  /** The daily cap of POST /placement_events. Absent: the default; present with an undefined cap (a bad setting): the route is 503. */
  readonly placementConfig?: PlacementConfig;
  /** The subscription writes (M4-T10); absent, both subscription routes answer 500. */
  readonly subscriptions?: SubscriptionStore;
  /** The stage's accepted App Store environments and product map. Absent: the sandbox only and the placeholder products. */
  readonly subscriptionConfig?: SubscriptionConfig;
  readonly log?: (entry: LogEntry) => void;
  /** The per-user write rate limit (M19-T28). Absent: off, the default in both stages; no counter is written. */
  readonly writeRateLimit?: WriteRateLimit;
  /** The audit writer (M4-T35). Absent: nothing is recorded. It never throws. */
  readonly audit?: Audit;
  /** Receives the line of an audit step that could not be read (the writer logs its own failed writes); for tests. */
  readonly auditLog?: (line: string) => void;
  /** The clock of the entitlement (the trial and the subscription expiry); for tests. Default: the system clock. */
  readonly now?: () => Date;
  /** Wait before retry number `retry` (1, 2) of a write that raced; for tests. Default: 10 to 50 ms, then 20 to 100 ms. */
  readonly retryDelayMs?: (retry: number) => number;
}

function defaultNow(): Date {
  return new Date();
}

/** A write that raced (WriteConflictError) is tried this many times in total. */
export const WRITE_ATTEMPTS = 3;

function jitteredDelay(retry: number): number {
  return retry * (10 + Math.random() * 40);
}

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface Call {
  readonly event: ApiEvent;
  readonly user: UserId;
  /** Path parameters, already checked against the contract pattern. */
  readonly params: Readonly<Record<string, string>>;
  readonly deps: ApiDependencies;
  /** The bean `beforePaid` found (community routes); undefined elsewhere. */
  readonly bean?: Bean;
  /**
   * True when the caller has paid access (trial or subscribed) or the route is not paid. False only when
   * the route's `paidUnless` let a free caller in; the handler then serves the reduced answer.
   */
  readonly entitled: boolean;
}

/** What an operation returns: the response, and the error class name for the log if it failed. */
interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
  readonly reason?: string;
  readonly image?: string;
  readonly dropped?: number;
  readonly coach?: CoachLog;
  /** Set on a 500 that was thrown (M19-T25). */
  readonly fingerprint?: string;
}

interface Route {
  readonly method: HttpMethod;
  /** Path template as in contracts/openapi.yaml, split on `/`. */
  readonly segments: readonly string[];
  /** The contract schema of each path parameter. */
  readonly parameters: Readonly<Record<string, z.ZodType<string>>>;
  readonly operation: string;
  /**
   * The paid tier (M19-T18): `createApi` checks the entitlement once, before the handler and before
   * any read, and answers 403 entitlement_required for anyone else. Must equal the contract's
   * `x-cupmark-entitlement: paid` (a test compares both ways). Handlers never call `requirePaid`.
   */
  readonly paid?: true;
  /**
   * A write route (M19-T28): when the stage has switched the write rate limit on (`deps.writeRateLimit`),
   * `createApi` counts one write of the token's user per UTC minute before the handler and answers 429
   * with `Retry-After` over the limit. Set on every non-GET route of the user except DELETE /account
   * (which must always work) and the coach routes (their own brake); a test lists the exceptions.
   */
  readonly rateLimited?: true;
  /**
   * Runs before the paid check, after the path parameters. The contract answers 404 for an unknown or
   * rejected bean before the entitlement (bean existence is public), so these routes look the bean up here
   * once and hand it to the handler. `refuse` is the answer to return as is.
   */
  readonly beforePaid?: (call: Omit<Call, 'entitled' | 'bean'>) => Promise<{ readonly refuse: Outcome } | { readonly bean: Bean }>;
  /** An exception to `paid`: a free caller for whom this is true is let in, with `entitled` false on the call. */
  readonly paidUnless?: (call: Omit<Call, 'entitled' | 'bean'>) => Promise<boolean>;
  /**
   * The coach routes only: the order of their checks (switch, brake, entitlement, consent, body) and
   * their own 403 error body are fixed by the contract, so their handler decides the entitlement itself.
   */
  readonly paidInHandler?: true;
  readonly handle: (call: Call) => Promise<Outcome>;
}

/** beforePaid of the two community routes: the bean from the catalogue, or the 404 (also for a rejected bean). */
async function knownBean({ params, deps }: Omit<Call, 'entitled' | 'bean'>): Promise<{ readonly refuse: Outcome } | { readonly bean: Bean }> {
  const bean = await getBean(deps.store, params.bean_id ?? '');
  return bean === undefined ? { refuse: NOT_FOUND } : { bean };
}

const BAD_REQUEST: Outcome = { result: empty(400) };
const NOT_FOUND: Outcome = { result: empty(404) };

function failed(status: number, error: unknown): Outcome {
  return { result: empty(status), error: error instanceof Error ? error.name : 'unknown', ...(status === 500 ? { fingerprint: fingerprintOf(error) } : {}) };
}

/** Maps a repository error to its status. Messages are never used (they are safe, but the status is the answer). */
function outcomeOf(error: unknown): Outcome {
  if (error instanceof AccountDeletedError) return failed(401, error);
  if (error instanceof ItemNotFoundError || error instanceof BeanNotFoundError || error instanceof ShelfEntryNotFoundError) {
    return failed(404, error);
  }
  if (
    error instanceof ShelfEntryInUseError ||
    error instanceof BarcodeTakenError ||
    error instanceof CatalogueCoffeeTakenError ||
    error instanceof OpenFoodFactsHitMissingError
  ) {
    return failed(409, error);
  }
  // Only POST /beans with a catalogue coffee throws these (M7-T23); a bean read never does.
  if (error instanceof CoffeeDbNotReachableError) return failed(503, error);
  if (error instanceof CoffeeDbCallerCapError) return failed(429, error);
  if (error instanceof InvalidCursorError || error instanceof InvalidKeyError || error instanceof InvalidValuesError) {
    return failed(400, error);
  }
  return failed(500, error);
}

/**
 * Runs a repository call, again after a short random wait if it raced another
 * write: a failed condition that names a change in between, or a transaction
 * cancelled by a concurrent one on the same item (hot shelf entry, ADR 0012).
 * Such a write wrote nothing, so repeating it is safe.
 */
async function attempt<T>(call: () => Promise<T>, delayMs: (retry: number) => number): Promise<T> {
  for (let retry = 1; ; retry += 1) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof WriteConflictError) || retry >= WRITE_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs(retry)));
    }
  }
}

async function run(operation: () => Promise<ApiResult>): Promise<Outcome> {
  try {
    return { result: await operation() };
  } catch (error) {
    return outcomeOf(error);
  }
}

// ---- audit records (M4-T35; ADR 0048 points 3, 4 and 7) ----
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

/** Whether the caller consented before a PUT /profile that says no; 'unread' if that could not be read. */
async function consentBefore(deps: ApiDependencies, user: UserId, input: ProfileInput): Promise<boolean | 'unread'> {
  if (deps.audit === undefined || input.consent.contribute_to_aggregates) return false;
  try {
    return (await deps.store.getProfileRecord(user))?.values.consent.contribute_to_aggregates === true;
  } catch {
    return 'unread';
  }
}

/** A withdrawal is a PUT /profile that turns consent from yes to no. */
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

/**
 * What a subscription route decided about a payload. A record of an applied
 * payload is written every time; an ignored or rejected one at most once per UTC
 * day and account, because anyone can send those at will (ADR 0048 point 3).
 */
async function auditPayload(deps: ApiDependencies, process: AuditProcess, outcome: SubscriptionOutcome, account: string | undefined): Promise<void> {
  const decided = payloadDecision(outcome);
  if (decided === undefined) return;
  await deps.audit?.(
    {
      actor: 'payload',
      process,
      ...(account === undefined ? {} : { subject: { kind: 'user' as const, id: account } }),
      ...decided,
      at: (deps.now ?? defaultNow)(),
    },
    { oncePerDay: decided.decision !== 'payload_applied' },
  );
}

function defaultAuditLog(line: string): void {
  console.log(line);
}

/** True if the request has no query string and no body, as get, delete and (for the query) create and replace must. */
function noQuery(event: ApiEvent): boolean {
  return parseQuery(event, [])?.size === 0;
}

function routesOf<I extends { vocabulary_version: number }, O>(resource: Resource<I, O>): Route[] {
  const collection = ['', resource.collection];
  const item = [...collection, `{${resource.idParam}}`];
  // Every item id in these paths is a server-generated `Id` (contracts/openapi.yaml, *IdPath).
  const none = {};
  const id = { [resource.idParam]: IdSchema };
  const idOf = (call: Call): string => call.params[resource.idParam] ?? '';
  const body = (event: ApiEvent): I | undefined =>
    parseBody(event, resource.inputSchema, resource.inputSchemaName, resource.accepts);

  return [
    {
      method: 'GET',
      segments: collection,
      parameters: none,
      operation: resource.operations.list,
      handle: async ({ event, user, deps }) => {
        const query = parseQuery(event, ['cursor', 'limit']);
        if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
        const limit = parseLimit(query.get('limit'));
        if (limit === undefined) return BAD_REQUEST;
        // Fail closed: without the key no cursor is accepted or issued.
        const signer = await deps.cursorSigner();
        if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
        const given = query.get('cursor');
        const inner = given === undefined ? undefined : signer.verify(resource.collection, user, given);
        if (given !== undefined && inner === undefined) return { result: empty(400), error: 'InvalidCursorError' };
        return run(async () => {
          const page = await resource.list(deps.store, user, inner === undefined ? { limit } : { limit, cursor: inner });
          const next = page.nextCursor === undefined ? {} : { next_cursor: signer.sign(resource.collection, user, page.nextCursor) };
          return json(200, { items: page.items, ...next });
        });
      },
    },
    {
      method: 'POST',
      segments: collection,
      parameters: none,
      operation: resource.operations.create,
      rateLimited: true,
      handle: async ({ event, user, deps }) => {
        const input = noQuery(event) ? body(event) : undefined;
        if (input === undefined) return BAD_REQUEST;
        return run(async () => json(201, await attempt(() => resource.create(deps.store, user, input), deps.retryDelayMs ?? jitteredDelay)));
      },
    },
    {
      method: 'GET',
      segments: item,
      parameters: id,
      operation: resource.operations.get,
      handle: async (call) => {
        if (!noQuery(call.event) || !hasNoBody(call.event)) return BAD_REQUEST;
        return run(async () => {
          const found = await resource.get(call.deps.store, call.user, idOf(call));
          return found === undefined ? empty(404) : json(200, found);
        });
      },
    },
    {
      method: 'PUT',
      segments: item,
      parameters: id,
      operation: resource.operations.replace,
      rateLimited: true,
      handle: async (call) => {
        const input = noQuery(call.event) ? body(call.event) : undefined;
        if (input === undefined) return BAD_REQUEST;
        return run(async () => json(200, await attempt(() => resource.replace(call.deps.store, call.user, idOf(call), input), call.deps.retryDelayMs ?? jitteredDelay)));
      },
    },
    {
      method: 'DELETE',
      segments: item,
      parameters: id,
      operation: resource.operations.delete,
      rateLimited: true,
      handle: async (call) => {
        if (!noQuery(call.event) || !hasNoBody(call.event)) return BAD_REQUEST;
        return run(async () => {
          await attempt(() => resource.remove(call.deps.store, call.user, idOf(call)), call.deps.retryDelayMs ?? jitteredDelay);
          return empty(204);
        });
      },
    },
  ];
}

/** A bean answer: `private, no-store` when it carries CoffeeDB text (M7-T13). */
function beanAnswer(status: number, bean: Bean): ApiResult {
  return bean.catalogue_coffee === undefined ? json(status, bean) : privateJson(status, bean);
}

/** The bean catalogue (M1-T4a). Shared, not user-scoped: the caller only has to be signed in. */
const catalogueRoutes: Route[] = [
  {
    method: 'GET',
    segments: ['', 'barcodes', '{barcode}'],
    parameters: { barcode: BarcodeParameterSchema },
    operation: 'lookupBarcode',
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return run(async () => {
        const found = await lookupBarcode(deps.store, params.barcode ?? '');
        return found === undefined ? empty(404) : beanAnswer(200, await withCatalogueCoffee(found, deps.coffeeDb, user));
      });
    },
  },
  {
    method: 'GET',
    segments: ['', 'barcodes', '{barcode}', 'open_food_facts'],
    parameters: { barcode: BarcodeParameterSchema },
    operation: 'lookupOpenFoodFacts',
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      let found: LookupResult;
      try {
        found = await lookupOpenFoodFacts(deps.store, deps.openFoodFacts, deps.catalogueImages, user, params.barcode ?? '');
      } catch (error) {
        return outcomeOf(error);
      }
      const imageCode = found.status === 200 || found.status === 404 || found.status === 503 ? found.image : undefined;
      const image = imageCode === undefined ? {} : { image: imageCode };
      if (found.status === 200) return { result: json(200, found.product), ...image };
      return {
        result: empty(found.status),
        ...('error' in found ? { error: found.error } : {}),
        ...('reason' in found ? { reason: found.reason } : {}),
        ...image,
      };
    },
  },
  {
    method: 'POST',
    segments: ['', 'beans'],
    parameters: {},
    operation: 'createBean',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = noQuery(event) ? parseBeanCreate(event) : undefined;
      if (input === undefined) return BAD_REQUEST;
      const now = (deps.now ?? defaultNow)();
      return run(async () => beanAnswer(201, await attempt(() => createBean(deps.store, input, user, deps.coffeeDb, now), deps.retryDelayMs ?? jitteredDelay)));
    },
  },
  {
    method: 'GET',
    segments: ['', 'beans', '{bean_id}'],
    parameters: { bean_id: IdSchema },
    operation: 'getBean',
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return run(async () => {
        const found = await getBeanRecord(deps.store, params.bean_id ?? '');
        return found === undefined ? empty(404) : beanAnswer(200, await withCatalogueCoffee(found, deps.coffeeDb, user));
      });
    },
  },
  {
    method: 'GET',
    segments: ['', 'catalogue_images', '{image_id}'],
    // ImageIdPath: the contract's `Id`.
    parameters: { image_id: IdSchema },
    operation: 'getCatalogueImage',
    handle: async ({ event, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return getCatalogueImage(deps.catalogueImages, params.image_id ?? '');
    },
  },
  {
    method: 'GET',
    segments: ['', 'tutorials'],
    parameters: {},
    operation: 'getTutorials',
    // No caller is read: the answer is the same for every signed-in user (the token only limits the rate).
    handle: async ({ event, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return getTutorials(deps.tutorials, event);
    },
  },
  {
    method: 'GET',
    segments: ['', 'tutorial_pictures', '{picture_id}'],
    // PictureIdPath: the contract's `Id`.
    parameters: { picture_id: IdSchema },
    operation: 'getTutorialPicture',
    handle: async ({ event, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return getTutorialPicture(deps.tutorials, params.picture_id ?? '');
    },
  },
  {
    method: 'GET',
    segments: ['', 'catalogue_pictures', '{image_id}'],
    // ImageIdPath: the contract's `Id`.
    parameters: { image_id: IdSchema },
    operation: 'getCataloguePicture',
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      try {
        // A write that raced another (the picture counter, hot when several pictures load at once) is repeated, as the
        // other writes are (`attempt`). It wrote nothing, so repeating is safe; still racing, the picture is 503 (one
        // picture unavailable), never 500, which would read as a failed request.
        return await attempt(
          () => getCataloguePicture(deps.pictures, user, params.image_id ?? '', (deps.now ?? defaultNow)()),
          deps.retryDelayMs ?? jitteredDelay
        );
      } catch (error) {
        if (error instanceof WriteConflictError) return { result: empty(503), error: 'WriteConflictError' };
        // Only a deleted account (401) or a table failure (500) reaches here; the copy's own failures are 503 inside.
        return outcomeOf(error);
      }
    },
  },
];

async function pickFlowOutcome(operation: () => Promise<PickFlowOutcome>): Promise<Outcome> {
  try {
    return await operation();
  } catch (error) {
    return outcomeOf(error);
  }
}

/** The pick flow (M7-T22; ADR 0067, ADR 0053 point 7). Free, shared: the caller only has to be signed in; the token's subject counts for the day cap. */
const pickFlowRoutes: Route[] = [
  {
    method: 'GET',
    segments: ['', 'roaster_countries'],
    parameters: {},
    operation: 'listRoasterCountries',
    handle: async ({ event, user, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return pickFlowOutcome(() => listRoasterCountries(deps.coffeeDb, user));
    },
  },
  {
    method: 'GET',
    segments: ['', 'roasters'],
    parameters: {},
    operation: 'listRoasters',
    handle: async ({ event, user, deps }) => {
      const query = parseQuery(event, ROASTERS_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      // Fail closed: without the key no cursor is accepted or issued.
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      return pickFlowOutcome(() => listRoasters(deps.coffeeDb, signer, user, query));
    },
  },
  {
    method: 'GET',
    segments: ['', 'roasters', '{roaster_id}', 'coffees'],
    // RoasterIdPath: the contract's `Id`.
    parameters: { roaster_id: IdSchema },
    operation: 'listRoasterCoffees',
    handle: async ({ event, user, params, deps }) => {
      const query = parseQuery(event, ROASTER_COFFEES_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      return pickFlowOutcome(() => listRoasterCoffees(deps.coffeeDb, signer, user, params.roaster_id ?? '', query));
    },
  },
  {
    method: 'GET',
    segments: ['', 'catalogue_daily'],
    parameters: {},
    operation: 'getCatalogueDaily',
    paid: true,
    handle: async ({ event, deps }) => {
      const query = parseQuery(event, ['country_id', 'look_limit']);
      const rawCountry = query?.get('country_id');
      const country = rawCountry === undefined ? undefined : IdSchema.safeParse(rawCountry);
      // look_limit: 1 to 300, default 30 (M7-T150, M7-T162: the contract's LookLimitQuery); anything else is 400.
      const lookLimit = query === undefined ? undefined : parseLimit(query.get('look_limit'), LOOK_LIMIT_QUERY);
      if (query === undefined || country?.success === false || lookLimit === undefined || !hasNoBody(event)) return BAD_REQUEST;
      const now = (deps.now ?? defaultNow)();
      // Paid since ADR 0093: the router's central check has run before this.
      return pickFlowOutcome(() => getCatalogueDaily(deps.daily, deps.coffeeDb, now, country?.data, lookLimit));
    },
  },
  {
    method: 'PUT',
    segments: ['', 'catalogue_coffees', '{catalogue_coffee_id}', 'look_result'],
    parameters: { catalogue_coffee_id: IdSchema },
    operation: 'putCatalogueCoffeeLookResult',
    rateLimited: true,
    paid: true,
    handle: async ({ event, user, params, deps }) => {
      const body = noQuery(event) ? parseJsonBody(event, LookResultReportSchema) : undefined;
      if (body === undefined) return BAD_REQUEST;
      return pickFlowOutcome(() =>
        putLookResult(
          deps.lookReports,
          user,
          params.catalogue_coffee_id ?? '',
          body.result,
          (deps.now ?? defaultNow)(),
          deps.lookReportDailyCap,
          (call) => attempt(call, deps.retryDelayMs ?? jitteredDelay),
        ),
      );
    },
  },
  {
    method: 'GET',
    segments: ['', 'catalogue_coffees', '{catalogue_coffee_id}'],
    // CatalogueCoffeeIdPath: the contract's `Id`.
    parameters: { catalogue_coffee_id: IdSchema },
    operation: 'getCatalogueCoffee',
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return pickFlowOutcome(() => getCatalogueCoffee(deps.store, deps.coffeeDb, user, params.catalogue_coffee_id ?? ''));
    },
  },
];

async function labelPhotoOutcome(operation: () => Promise<LabelPhotoOutcome>): Promise<Outcome> {
  try {
    return await operation();
  } catch (error) {
    return outcomeOf(error);
  }
}

/** The label photo upload (M1-T4d, ADR 0016). User-scoped: every item is in the caller's partition. */
const labelPhotoRoutes: Route[] = [
  {
    method: 'POST',
    segments: ['', 'beans', '{bean_id}', 'label_photos'],
    parameters: { bean_id: IdSchema },
    operation: 'createLabelPhotoUpload',
    rateLimited: true,
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return labelPhotoOutcome(() => createLabelPhotoUpload(deps.store, deps.labelPhotos, user, params.bean_id ?? ''));
    },
  },
  {
    method: 'POST',
    segments: ['', 'label_photos', '{photo_id}', 'complete'],
    // PhotoIdPath: the contract's `Id`.
    parameters: { photo_id: IdSchema },
    operation: 'completeLabelPhoto',
    rateLimited: true,
    handle: async ({ event, user, params, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      const retry = <T>(call: () => Promise<T>): Promise<T> => attempt(call, deps.retryDelayMs ?? jitteredDelay);
      return labelPhotoOutcome(() => completeLabelPhoto(deps.store, deps.labelPhotos, user, params.photo_id ?? '', retry));
    },
  },
];

/** The caller's profile, export and account deletion (M1-T6, ADR 0017). User-scoped. */
const accountRoutes: Route[] = [
  {
    method: 'GET',
    segments: ['', 'profile'],
    parameters: {},
    operation: 'getProfile',
    handle: async ({ event, user, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      return run(async () => {
        const record = await deps.store.getProfileRecord(user);
        // No profile before the first PUT: the app runs onboarding.
        if (record === undefined) return empty(404);
        // The entitlement is computed here at the request's time, never stored (ADR 0046).
        return json(200, { ...record.values, entitlement: computeEntitlement(record, (deps.now ?? defaultNow)()) });
      });
    },
  },
  {
    method: 'PUT',
    segments: ['', 'profile'],
    parameters: {},
    operation: 'putProfile',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = noQuery(event) ? parseJsonBody(event, ProfileInputSchema) : undefined;
      if (input === undefined) return BAD_REQUEST;
      const before = await consentBefore(deps, user, input);
      let outcome = await run(async () => json(200, await attempt(() => deps.store.putProfile(user, input), deps.retryDelayMs ?? jitteredDelay)));
      // Switching the coach review off deletes the session records at once (ADR 0078 addendum section 7; M15-T19 owns the store).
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
    segments: ['', 'export'],
    parameters: {},
    operation: 'exportData',
    handle: async ({ event, user, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      let outcome: Outcome;
      try {
        outcome = { result: csvResponse(exportCsv(await deps.store.exportItems(user))) };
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
    segments: ['', 'account'],
    parameters: {},
    operation: 'deleteAccount',
    // Exempt from the tombstone check: a retry, and a repeat after the 204, must run again.
    handle: async ({ event, user, deps }) => {
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      let outcome: Outcome;
      try {
        outcome = await deleteAccount(deps.store, deps.accountDeletion, deps.coachReview, user, cognitoUsernameFromEvent(event));
      } catch (error) {
        outcome = failed(500, error);
      }
      // The record is outside the user's partition, so it outlives the deletion (ADR 0048 point 5).
      await auditUserRequest(deps, user, 'account_deletion', outcome.result.statusCode === 204);
      return outcome;
    },
  },
];

/** The paid community numbers (M4-T11, M4-T13, ADR 0046, ADR 0047). The caller is the token's subject; nothing about the caller comes from the request. */
const communityRoutes: Route[] = [
  {
    method: 'GET',
    segments: ['', 'beans', '{bean_id}', 'community'],
    parameters: { bean_id: IdSchema },
    operation: 'getBeanCommunity',
    paid: true,
    beforePaid: knownBean,
    // Give-to-get (ADR 0046): a free caller who logged a brew of this bean is let in and gets the overall only.
    paidUnless: ({ user, params, deps }) => deps.store.hasRatedBrewOfBean(user, params.bean_id ?? ''),
    handle: async ({ event, bean, deps, entitled }) => {
      if (bean === undefined) return { result: empty(404) };
      if (!noQuery(event) || !hasNoBody(event)) return BAD_REQUEST;
      // Fail closed: without the aggregate store nothing is answered.
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      const reader = deps.aggregates;
      try {
        return await getBeanCommunity(reader, bean, entitled);
      } catch (error) {
        // CorruptItemError and any store failure: 500 with no body; the log has the class name only.
        return outcomeOf(error);
      }
    },
  },
  {
    method: 'GET',
    segments: ['', 'beans', '{bean_id}', 'recipes', 'top'],
    parameters: { bean_id: IdSchema },
    operation: 'getBeanTopRecipes',
    paid: true,
    beforePaid: knownBean,
    handle: async ({ event, params, deps }) => {
      const query = parseQuery(event, TOP_RECIPES_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      try {
        return await getBeanTopRecipes(deps.aggregates, params.bean_id ?? '', query);
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

/** The paid rankings (M4-T12, ADR 0046, ADR 0035 point 14): one filter at most, read through the aggregate store only. */
const rankingRoutes: Route[] = [
  {
    method: 'GET',
    segments: ['', 'rankings'],
    parameters: {},
    operation: 'listRankings',
    paid: true,
    handle: async ({ event, user, deps }) => {
      const query = parseQuery(event, RANKING_QUERY);
      if (query === undefined || !hasNoBody(event)) return BAD_REQUEST;
      if (deps.aggregates === undefined) return { result: empty(500), error: 'AggregatesUnavailable' };
      // Fail closed: without the key no cursor is accepted or issued.
      const signer = await deps.cursorSigner();
      if (signer === undefined) return { result: empty(500), error: 'CursorKeyUnavailable' };
      try {
        return await listRankings(deps.aggregates, signer, user, query);
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

/** The feedback message (M4-T14, ADR 0043). Write-only: nothing here returns a message, and nothing logs one. */
const feedbackRoutes: Route[] = [
  {
    method: 'POST',
    segments: ['', 'feedback'],
    parameters: {},
    operation: 'postFeedback',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = noQuery(event) ? parseFeedback(event) : undefined;
      if (input === undefined) return BAD_REQUEST;
      const config = deps.feedback ?? { dailyLimit: DEFAULT_FEEDBACK_DAILY_LIMIT };
      try {
        return await attempt(() => postFeedback(deps.store, config, user, input, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay);
      } catch (error) {
        return outcomeOf(error);
      }
    },
  },
];

/** The anonymous placement counters (M4-T16, ADR 0043). Write-only: nothing here returns a counter. */
const placementRoutes: Route[] = [
  {
    method: 'POST',
    segments: ['', 'placement_events'],
    parameters: {},
    operation: 'postPlacementEvents',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = noQuery(event) ? parsePlacementEvents(event) : undefined;
      if (input === undefined) return BAD_REQUEST;
      if (deps.placements === undefined) return { result: empty(500), error: 'PlacementsUnavailable' };
      const store = deps.placements;
      const config = deps.placementConfig ?? { dailyCap: DEFAULT_PLACEMENT_DAILY_CAP };
      try {
        // No `attempt` here (M19-T24): the repository repeats the counter write itself (12 transactions, about 1.5 s of waits at most).
        return await postPlacementEvents(store, config, user, input, (deps.now ?? defaultNow)());
      } catch (error) {
        // Still racing after that, the event is dropped with 503, never 500.
        if (error instanceof WriteConflictError) return { result: empty(503), error: 'WriteConflictError' };
        return outcomeOf(error);
      }
    },
  },
];

/** The subscription transaction (M4-T10, ADR 0046 point 7). The caller is the token's subject; the body names no user. */
const subscriptionRoutes: Route[] = [
  {
    method: 'POST',
    segments: ['', 'subscription', 'transactions'],
    parameters: {},
    operation: 'postSubscriptionTransaction',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const signed = noQuery(event) ? parseTransactionRequest(event) : undefined;
      if (signed === undefined) return BAD_REQUEST;
      if (deps.subscriptions === undefined) return { result: empty(500), error: 'SubscriptionsUnavailable' };
      const store = deps.subscriptions;
      const config = deps.subscriptionConfig ?? DEFAULT_SUBSCRIPTION_CONFIG;
      let outcome: SubscriptionOutcome;
      try {
        outcome = await attempt(() => postSubscriptionTransaction(store, config, user, signed, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay);
      } catch (error) {
        return outcomeOf(error);
      }
      await auditPayload(deps, 'subscription_transaction', outcome, user.value);
      return outcome;
    },
  },
];

const DEFAULT_SUBSCRIPTION_CONFIG: SubscriptionConfig = { environments: DEFAULT_ENVIRONMENTS, products: PLACEHOLDER_PRODUCTS };

/** A route that needs no token: Apple calls it, and Apple's signature is the check (ADR 0046). It never reads the authorizer. */
interface PublicCall {
  readonly event: ApiEvent;
  readonly deps: ApiDependencies;
}

interface PublicRoute {
  readonly method: HttpMethod;
  readonly segments: readonly string[];
  readonly operation: string;
  readonly handle: (call: PublicCall) => Promise<SubscriptionOutcome>;
}

const publicRoutes: readonly PublicRoute[] = [
  {
    method: 'POST',
    segments: ['', 'apple', 'notifications'],
    operation: 'postAppleNotification',
    handle: async ({ event, deps }: PublicCall): Promise<SubscriptionOutcome> => {
      const signed = noQuery(event) ? parseNotificationRequest(event) : undefined;
      if (signed === undefined) return BAD_REQUEST;
      if (deps.subscriptions === undefined) return { result: empty(500), error: 'SubscriptionsUnavailable' };
      const store = deps.subscriptions;
      const config = deps.subscriptionConfig ?? DEFAULT_SUBSCRIPTION_CONFIG;
      let outcome: SubscriptionOutcome;
      try {
        outcome = await attempt(() => postAppleNotification(store, config, signed, (deps.now ?? defaultNow)()), deps.retryDelayMs ?? jitteredDelay);
      } catch (error) {
        return outcomeOf(error);
      }
      await auditPayload(deps, 'subscription_notification', outcome, outcome.account);
      return outcome;
    },
  },
];

function coachOutcome(outcome: CoachOutcome): Outcome {
  return { result: outcome.result, ...(outcome.error === undefined ? {} : { error: outcome.error }), ...(outcome.coach === undefined ? {} : { coach: outcome.coach }) };
}

/** The AI coach (M15-T7; ADR 0078): paid and trial, with consent; the order of checks is in coach/api.ts. The user is the token's subject only. */
const coachRoutes: Route[] = [
  {
    method: 'POST',
    segments: ['', 'coach', 'explanations'],
    parameters: {},
    operation: 'postCoachExplanation',
    paid: true,
    paidInHandler: true,
    handle: async ({ event, user, deps }) => coachOutcome(await postCoachExplanation(deps.coach, deps.store, event, user, deps.now === undefined ? {} : { now: deps.now })),
  },
  {
    method: 'GET',
    segments: ['', 'coach', 'status'],
    parameters: {},
    operation: 'getCoachStatus',
    paid: true,
    paidInHandler: true,
    handle: async ({ event, user, deps }) => coachOutcome(await getCoachStatus(deps.coach, deps.store, event, user, deps.now === undefined ? {} : { now: deps.now })),
  },
];

/** The routes served without a token (exported for the router tests: they are in the contract with `security: []`). */
export const PUBLIC_ROUTES: readonly PublicRoute[] = publicRoutes;

/** Every route this Lambda serves. */
export const ROUTES: readonly Route[] = [
  ...routesOf(shelfResource),
  ...routesOf(brewResource),
  ...routesOf(recipeResource),
  ...catalogueRoutes,
  ...pickFlowRoutes,
  ...labelPhotoRoutes,
  ...accountRoutes,
  ...communityRoutes,
  ...rankingRoutes,
  ...feedbackRoutes,
  ...placementRoutes,
  ...subscriptionRoutes,
  ...coachRoutes,
];

const PARAMETER = /^\{([a-z][a-z0-9_]*)\}$/;

/** The parameters if `path` has the shape of `template` (literal segments equal, parameters non-empty); else undefined. */
function matchPath(template: readonly string[], path: readonly string[]): Record<string, string> | undefined {
  if (template.length !== path.length) return undefined;
  const params: Record<string, string> = {};
  for (const [index, segment] of template.entries()) {
    const actual = path[index] ?? '';
    const parameter = PARAMETER.exec(segment)?.[1];
    if (parameter === undefined) {
      if (actual !== segment) return undefined;
    } else {
      if (actual === '') return undefined;
      params[parameter] = actual;
    }
  }
  return params;
}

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
    const path = typeof rawPath === 'string' ? rawPath.split('/') : [];
    const open = PUBLIC_ROUTES.find((candidate) => candidate.method === method && matchPath(candidate.segments, path) !== undefined);
    if (open !== undefined) {
      try {
        return done(open.operation, await open.handle({ event, deps }));
      } catch (error) {
        return done(open.operation, failed(500, error));
      }
    }
    let route: Route | undefined;
    let params: Record<string, string> | undefined;
    for (const candidate of ROUTES) {
      if (candidate.method !== method) continue;
      params = matchPath(candidate.segments, path);
      if (params !== undefined) {
        route = candidate;
        break;
      }
    }
    if (route === undefined || params === undefined) return done('unknown', NOT_FOUND);

    const user = userIdFromEvent(event);
    if (user === undefined) return done(route.operation, { result: empty(401) });

    for (const [name, value] of Object.entries(params)) {
      const schema = Object.hasOwn(route.parameters, name) ? route.parameters[name] : undefined;
      if (schema?.safeParse(value).success !== true) return done(route.operation, BAD_REQUEST);
    }

    try {
      // The write rate limit (M19-T28): one counter write per write request, only when switched on.
      if (route.rateLimited === true && deps.writeRateLimit !== undefined) {
        const now = (deps.now ?? defaultNow)();
        const within = await countWrite(deps.writeRateLimit, user, log, requestId, route.operation);
        if (!within) {
          const result = empty(429);
          return done(route.operation, { result: { ...result, headers: { ...result.headers, 'retry-after': String(writeRateRetryAfter(now)) } }, error: 'WriteRateLimited' });
        }
      }
      // The central paid check (M19-T18): once, before the handler, so before any data read.
      let entitled = true;
      let bean: Bean | undefined;
      if (route.beforePaid !== undefined) {
        const before = await route.beforePaid({ event, user, params, deps });
        if ('refuse' in before) return done(route.operation, before.refuse);
        bean = before.bean;
      }
      if (route.paid === true && route.paidInHandler !== true) {
        const denied = await requirePaid(deps.store, user, (deps.now ?? defaultNow)());
        if (denied !== undefined) {
          const base = { event, user, params, deps };
          if (route.paidUnless === undefined || !(await route.paidUnless(base))) return done(route.operation, { result: denied.result, error: ENTITLEMENT_REQUIRED });
          entitled = false;
        }
      }
      return done(route.operation, await route.handle({ event, user, params, deps, entitled, ...(bean === undefined ? {} : { bean }) }));
    } catch (error) {
      return done(route.operation, failed(500, error));
    }
  };
}
