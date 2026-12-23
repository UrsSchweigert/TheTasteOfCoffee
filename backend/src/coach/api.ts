// The coach routes (M15-T7; ADR 0078 points 2, 3, 6, 10 and the addendum of 2026-12-09,
// sections 1, 3, 5, 6): POST /coach/explanations, POST /coach/shop_explanations (addendum of
// 2026-12-19), POST /coach/brew_steps (addendum of 2026-12-20) and GET /coach/status (contracts/openapi.yaml,
// postCoachExplanation, postCoachShopExplanation, postCoachBrewStep and getCoachStatus). The three explanation
// routes run the same code below with their own request, prompt and answer form.
//
// Order of checks before any model call, each refusal before any credit is touched:
//  1. token: the user id is the token's subject only (the router or createCoachApi reads it);
//  2. switch: `/cupmark/<stage>/coach-enabled` (and a usable configuration), else not_available;
//  3. error brake, else not_available;
//  4. paid or trial entitlement, else not_entitled;
//  5. consent `consent.ai_coach`, else no_consent;
//  6. validation: no query, the contract schema (unknown properties refused; no picture field
//     exists, so a picture is refused here before any other work), the vocabulary version, the
//     method rules and the dial-in rules; then the fixed prompt is built (400 on any failure);
//  7. to 11. the lock and spacing (busy), the 3-minute window, the day limit, the month allowance and
//     the global cap (not_available), checked and reserved by the store in that order. The brew route
//     first has its brew session checked by the store (an id that is not one of the caller's live
//     sessions: 400; a session at the cap: brew_cap_reached), and is counted in its own 3-minute
//     window and day; the lock, the spacing, the month and the global cap are shared by all routes.
// Then the model is called with its own deadline (the model timeout, cut so that the call ends
// before the API's timeout counted from the start of the request; with too little time left no call
// is made and the reservation is given back) and the answer form is checked. An answer dropped by the
// form check for a reason another sample may not repeat (retryableDrop) is asked for once more with
// the same prompt, if no more than RETRY_LATEST_START_MS have passed and the store can raise the
// reservation by one more worst case (the month allowance and the global cap must fit it). A model
// error, a timeout, a refusal and a "not coffee" answer are never asked again. The reservation is
// then settled: a charged answer at its real units (the month: the answer given; the windows and the
// global spend: every call); a failed, timed-out or dropped request is released from the person's
// month and counted for the brake once, and only for a failed call, not for a dropped answer.
//
// A brew question may carry the sealed memory of the step's earlier exchanges (ADR 0115): it is opened
// with the session's key after the validation and before the reservation (a block that does not open:
// 400), and the answer's response may carry the next block. Neither the block nor anything in it is
// logged, stored or put in an error.
//
// The answer is returned and never written anywhere: not to the table, a bucket or a log, with one
// exception (M15-T19; ADR 0078 addendum section 7): while the review switch
// `/cupmark/<stage>/coach-review-enabled` is on and the person's `consent.coach_review` was true
// when the request was read, one session record of a model answer (shown or dropped by the form
// check) is written through the CoachReviewRecords port, under the person's review key and without
// a user id; a failed record write never fails the answer. The shop route writes none: the review
// list's item cannot hold a shop request. Every answer is `Cache-Control: no-store`. The log line holds the outcome, the token counts and the
// duration, and never a user id, a prompt, an answer or a request value.
import type { UserId } from '../auth/user-id.ts';
import { userIdFromEvent } from '../auth/user-id.ts';
import { computeEntitlement, isPaid } from '../entitlement/entitlement.ts';
import { CoachBrewStepRequestSchema, CoachBrewStepSchema, CoachExplanationRequestSchema, CoachExplanationSchema, CoachShopExplanationSchema, CoachShopRequestSchema, CoachStatusSchema } from '../generated/contract.ts';
import type { CoachBrewStepRequest, CoachErrorCode, CoachExplanationRequest, CoachShopRequest, Entitlement } from '../generated/contract.ts';
import { AccountDeletedError, WriteConflictError } from '../repository/errors.ts';
import type { ProfileRecord } from '../repository/repository.ts';
import { empty, hasNoBody, json, parseBody, parseQuery } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import { methodRulesHold } from '../vocabulary/method-rules.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';
import { isRecordableRule, retryableDrop } from './answer.ts';
import { buildBrewPrompt, brewRulesHold } from './brew.ts';
import { checkBrewContent, checkDialinAnswer, checkShopContent } from './content-checks.ts';
import type { CheckedAnswer, CheckedBrewAnswer, CheckedShopAnswer, DropRule } from './answer.ts';
import { COACH_FUNCTION_TIMEOUT_MS, MEMORY_INPUT_TOKEN_BOUND, MIN_MODEL_CALL_MS, MODEL_DEADLINE_MARGIN_MS, RETRY_LATEST_START_MS, RETRY_SETTLE_MARGIN_MS, UNITS_PER_CREDIT, unitsOf, wholeCredits } from './config.ts';
import type { CoachConfig } from './config.ts';
import { changesAllowed } from './dialin.ts';
import { globalWarning } from './limits.ts';
import { MAX_EXCHANGES, openMemory, sealMemory } from './memory.ts';
import type { Exchange } from './memory.ts';
import type { Refusal } from './limits.ts';
import { CoachModelError } from './model-client.ts';
import type { CoachModelClient, CoachModelResponse, ModelFailureKind } from './model-client.ts';
import { buildCoachPrompt } from './prompt.ts';
import { buildShopPrompt, shopRulesHold } from './shop.ts';
import type { CoachPrompt } from './prompt.ts';
import type { CoachReview, CoachReviewEntry } from './review.ts';
import type { BrewSessionRequest, CoachStore, Reservation } from './store.ts';

export interface CoachDependencies {
  /** The stage configuration; undefined (missing or invalid) means the coach is off. */
  readonly config: CoachConfig | undefined;
  /** The kill switch, at most 60 seconds old. */
  readonly enabled: () => Promise<boolean>;
  readonly store: CoachStore;
  readonly model: CoachModelClient;
  /** The session records and their stage switch (M15-T19). Required, so that no coach can be built without it. */
  readonly review: CoachReview;
}

/** What the coach reads of the profile: the consent and the entitlement's inputs. */
export interface CoachProfiles {
  getProfileRecord(user: UserId): Promise<ProfileRecord | undefined>;
}

/** The fields of the one log line of a coach request. Ids, codes and numbers only. */
export interface CoachLog {
  readonly outcome: string;
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly duration_ms?: number;
  readonly answer_rule?: DropRule;
  readonly model_failure?: ModelFailureKind;
  /** How many model calls the request made (2 after the one retry of a dropped answer); absent when none was made. */
  readonly attempts?: 1 | 2;
  /** The rule that dropped the first answer, when the second call was made. A fixed id, never text. */
  readonly first_rule?: DropRule;
  readonly spend_warning?: true;
  /** Only when a session record should have been written and its write failed. Never the record or the review key. */
  readonly review_record?: 'failed';
}

export interface CoachOutcome {
  readonly result: ApiResult;
  /** An error class name or fixed code for the log. */
  readonly error?: string;
  readonly coach?: CoachLog;
  /** Hash of the thrown error's place, set on a caught 500 (M19-T25). */
  readonly fingerprint?: string;
}

const STATUS_OF: Readonly<Record<CoachErrorCode, number>> = {
  not_entitled: 403,
  no_consent: 403,
  busy: 409,
  short_window_limit: 429,
  day_limit: 429,
  allowance_used_up: 429,
  unusable_answer: 502,
  not_available: 503,
  brew_cap_reached: 409,
};

/** A CoachError answer; the log's outcome is the code unless `log` names another. */
function refused(code: CoachErrorCode, retryAfterSeconds?: number, log: Partial<CoachLog> = {}): CoachOutcome {
  return {
    result: json(STATUS_OF[code], { code, ...(retryAfterSeconds === undefined ? {} : { retry_after_seconds: retryAfterSeconds }) }),
    coach: { outcome: code, ...log },
  };
}

const NOT_AVAILABLE = (): CoachOutcome => refused('not_available');

function refusalOutcome(refusal: Refusal): CoachOutcome {
  // A brew session id that is not one of the caller's live sessions is a bad request, like any other unknown id.
  if (refusal.code === 'brew_session_unknown') return { result: empty(400), coach: { outcome: 'brew_session_unknown' } };
  // Only busy and the two windows say how long to wait (the contract); the month, the global and the brew cap reasons do not.
  const wait = refusal.code === 'busy' || refusal.code === 'short_window_limit' || refusal.code === 'day_limit' ? refusal.retryAfterSeconds : undefined;
  return refused(refusal.code, wait);
}

const FREE: Entitlement = { state: 'free' };

/** The allowance in units for paid or trial access; undefined for anyone else. */
function allowanceUnits(entitlement: Entitlement, config: CoachConfig): number | undefined {
  if (!isPaid(entitlement)) return undefined;
  return (entitlement.state === 'subscribed' ? config.allowancePaidCredits : config.allowanceTrialCredits) * UNITS_PER_CREDIT;
}

function creditsLeft(allowance: number, monthUnits: number): number {
  return Math.min(allowance / UNITS_PER_CREDIT, wholeCredits(allowance - monthUnits));
}

function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,64}$/.test(error.name) ? error.name : 'Error';
}

export interface CoachRequestOptions {
  readonly now?: () => Date;
  /** A monotonic clock in milliseconds, for the duration and the deadline; for tests. */
  readonly clock?: () => number;
  /** The signal that fires after `ms`; for tests. Default AbortSignal.timeout. */
  readonly deadlineSignal?: (ms: number) => AbortSignal;
}

/**
 * The model call's deadline: the configured model timeout, but never past the API's timeout counted
 * from the start of the request, less the margin the settlement needs. Undefined when less than
 * MIN_MODEL_CALL_MS is left: then the model is not called at all (slow work before it, such as a cold
 * switch read or a reservation that raced, must not let the call outlive the API, which would charge
 * the person for an answer that never reaches the app).
 */
export function modelDeadlineMs(config: Pick<CoachConfig, 'modelTimeoutMs' | 'apiTimeoutMs'>, elapsedMs: number): number | undefined {
  const left = config.apiTimeoutMs - MODEL_DEADLINE_MARGIN_MS - elapsedMs;
  const deadline = Math.min(config.modelTimeoutMs, left);
  return deadline < MIN_MODEL_CALL_MS ? undefined : Math.floor(deadline);
}

/**
 * The deadline of the retry's model call: the model timeout, but never past the earlier of the API's
 * timeout (less the margin) and the Lambda's own timeout, less the time the settlement and the log
 * line need; the function is killed at its timeout, which would leave the reservation open and the
 * person with a gateway error instead of the fixed answer. Undefined when less than MIN_MODEL_CALL_MS
 * is left. Counted from the start of the request, so it is called after the reservation was raised.
 */
export function retryDeadlineMs(config: Pick<CoachConfig, 'modelTimeoutMs' | 'apiTimeoutMs'>, elapsedMs: number): number | undefined {
  const ceiling = Math.min(config.apiTimeoutMs - MODEL_DEADLINE_MARGIN_MS, COACH_FUNCTION_TIMEOUT_MS) - RETRY_SETTLE_MARGIN_MS;
  const deadline = Math.min(config.modelTimeoutMs, ceiling - elapsedMs);
  return deadline < MIN_MODEL_CALL_MS ? undefined : Math.floor(deadline);
}

/**
 * Writes the session record when the person's review flag was on at the request and the stage switch
 * is on; nothing otherwise (the switch is not even read). Never throws: a failure is one log field.
 */
async function recordForReview(review: CoachReview, consented: boolean, user: UserId, entry: CoachReviewEntry, now: Date): Promise<Partial<CoachLog>> {
  if (!consented) return {};
  try {
    if (!(await review.enabled())) return {};
    await review.records.record(user, entry, now);
    return {};
  } catch {
    return { review_record: 'failed' };
  }
}

/** Runs `settle` and swallows its failure: the lock expires by itself and is then closed like a failed call. */
async function settleQuietly(work: () => Promise<number>): Promise<number | undefined> {
  try {
    return await work();
  } catch {
    return undefined;
  }
}

/**
 * Runs the extension and swallows its failure: no retry is made then, and the first reservation
 * stands. If the write went through but its response was lost, the global spend keeps one extra
 * worst case until the month ends (the safe side: the counter is never below what was spent), and
 * the person's lock, month, day and window carry it until the settlement of the first call, which
 * reads the stored state.
 */
async function extendQuietly(work: () => Promise<Reservation | undefined>): Promise<Reservation | undefined> {
  try {
    return await work();
  } catch {
    return undefined;
  }
}

/** What one explanation route is: how it reads its request, builds its prompt, checks the answer and shapes the response. Everything else is shared. */
interface ExplanationKind<Request, Answer> {
  /** The request, or undefined for a 400 (the contract schema, the vocabulary and the rules the schema cannot state). */
  readonly parse: (event: ApiEvent) => Request | undefined;
  /** What the request needs from the store before its prompt is built, before any reservation; undefined: a 400. Absent: nothing. */
  readonly open?: (request: Request, user: UserId, store: CoachStore, now: Date) => Promise<Request | undefined>;
  /** The sealed memory to return with an answer; absent: the route has none. */
  readonly seal?: (request: Request, answer: Answer, context: { readonly reservation: Reservation; readonly store: CoachStore; readonly user: UserId; readonly now: Date }) => Promise<string | undefined>;
  readonly prompt: (request: Request, inputTokenBound: number) => CoachPrompt;
  /** `promptUser` is the user text of the prompt that was sent: the numbers of the data the answer may use. */
  readonly check: (output: CoachModelResponse, request: Request, promptUser: string) => { readonly ok: true; readonly answer: Answer } | { readonly ok: false; readonly rule: DropRule };
  /** The response body, parsed against the contract schema. */
  readonly body: (
    answer: Answer,
    request: Request,
    credits: { readonly left: number; readonly allowance: number },
    context: { readonly reservation: Reservation; readonly config: CoachConfig; readonly memory: string | undefined },
  ) => { readonly success: true; readonly data: unknown } | { readonly success: false };
  /** The brew session the store checks and counts with the reservation; absent: not a brew step (the explanation routes' windows). */
  readonly brewSession?: (request: Request) => BrewSessionRequest;
  readonly isNotCoffee: (answer: Answer) => boolean;
  /** The session record of an answer or a dropped answer; absent: this route keeps no session record (the switch is not even read). */
  readonly review?: (request: Request, result: { readonly answer: Answer } | { readonly rule: DropRule }, units: number) => CoachReviewEntry | undefined;
}

const DIALIN: ExplanationKind<CoachExplanationRequest, CheckedAnswer> = {
  parse: (event) =>
    parseQuery(event, [])?.size === 0 ? parseBody(event, CoachExplanationRequestSchema, 'CoachExplanationRequest', (value) => methodRulesHold(value) && changesAllowed(value)) : undefined,
  prompt: buildCoachPrompt,
  check: (output, request, promptUser) => checkDialinAnswer(output, request, promptUser),
  body: (answer, request, credits) =>
    CoachExplanationSchema.safeParse({
      topic: answer.topic,
      change_ids: [...answer.change_ids],
      ...(answer.text === undefined ? {} : { text: answer.text }),
      language: request.language,
      credits_left_this_month: credits.left,
      credits_allowance_this_month: credits.allowance,
    }),
  isNotCoffee: (answer) => answer.topic === 'not_coffee',
  review: (request, result, units) =>
    'rule' in result
      ? // The admin contract's list of rules is closed: a drop by a content rule has no id there and keeps no record (the log line has the rule).
        isRecordableRule(result.rule)
        ? { request, outcome: 'unusable_answer', answerRule: result.rule, units }
        : undefined
      : {
          request,
          outcome: result.answer.topic === 'not_coffee' ? 'not_coffee' : 'answered',
          topic: result.answer.topic,
          changeIds: result.answer.change_ids,
          ...(result.answer.text === undefined ? {} : { text: result.answer.text }),
          units,
        },
};

/**
 * The shop explanation keeps no session record: the review list's item (admin contract 0.15.0,
 * AdminCoachSession) can only hold a dial-in request, and a shop record would need a contract change.
 * So `review` is absent here, and the review switch is not read for this route.
 */
const SHOP: ExplanationKind<CoachShopRequest, CheckedShopAnswer> = {
  parse: (event) => (parseQuery(event, [])?.size === 0 ? parseBody(event, CoachShopRequestSchema, 'CoachShopRequest', shopRulesHold) : undefined),
  prompt: buildShopPrompt,
  check: (output, request) => checkShopContent(output, request),
  body: (answer, request, credits) =>
    CoachShopExplanationSchema.safeParse({
      topic: answer.topic,
      candidate_positions: [...answer.candidate_positions],
      ...(answer.text === undefined ? {} : { text: answer.text }),
      language: request.language,
      credits_left_this_month: credits.left,
      credits_allowance_this_month: credits.allowance,
    }),
  isNotCoffee: (answer) => answer.topic === 'not_coffee',
};

/** POST /coach/explanations. `deps` undefined: the coach is not set up here, which reads as off. */
export function postCoachExplanation(deps: CoachDependencies | undefined, profiles: CoachProfiles, event: ApiEvent, user: UserId, options: CoachRequestOptions = {}): Promise<CoachOutcome> {
  return explain(DIALIN, deps, profiles, event, user, options);
}

/** POST /coach/shop_explanations: the same checks in the same order, with its own request, prompt and answer form. */
export function postCoachShopExplanation(deps: CoachDependencies | undefined, profiles: CoachProfiles, event: ApiEvent, user: UserId, options: CoachRequestOptions = {}): Promise<CoachOutcome> {
  return explain(SHOP, deps, profiles, event, user, options);
}

/** A brew step request, with what its memory holds (none until it was opened) and the session's key if it was read. */
interface BrewStep {
  readonly body: CoachBrewStepRequest;
  readonly earlier: readonly Exchange[];
  readonly key?: Uint8Array | undefined;
}

/** Opens the request's memory with the key of the caller's session; undefined if there is no key or it does not open. */
async function openBrewStep(step: BrewStep, user: UserId, store: CoachStore, now: Date): Promise<BrewStep | undefined> {
  const { memory, brew_session: session } = step.body;
  if (memory === undefined) return step;
  // `brewRulesHold` has refused a memory without a session.
  if (session === undefined) return undefined;
  const key = await store.brewSessionKey(user, session, now);
  if (key === undefined) return undefined;
  const earlier = openMemory(key, { ...step.body, session }, memory);
  return earlier === undefined ? undefined : { ...step, earlier, key };
}

/**
 * The block for the next follow-up: the earlier exchanges and this one. None without an answer text (not_coffee adds
 * nothing), after MAX_EXCHANGES earlier ones, or without the session's key. Never fails the answer.
 */
async function sealBrewStep(
  step: BrewStep,
  answer: CheckedBrewAnswer,
  context: { readonly reservation: Reservation; readonly store: CoachStore; readonly user: UserId; readonly now: Date },
): Promise<string | undefined> {
  const session = context.reservation.brew?.session;
  const { question } = step.body;
  if (session === undefined || question === undefined || answer.text === undefined || step.earlier.length >= MAX_EXCHANGES) return undefined;
  try {
    const key = step.key ?? (await context.store.brewSessionKey(context.user, session, context.now));
    return key === undefined ? undefined : sealMemory(key, { ...step.body, session }, [...step.earlier, { question, answer: answer.text }]);
  } catch {
    return undefined;
  }
}

/**
 * The brew step: the same flow with its own request, prompt and answer form `{topic, text}`, and no session record
 * (the review switch is not even read). The store checks the brew session with the reservation and counts the
 * request on it (a request without a session, at whatever step it is asked, starts one), so
 * every admitted request counts toward the cap whatever its answer: a dropped answer, a failed call or no time left
 * for a call still used a step, and going Back and Next cannot ask more. `brew_session` is the session's id and
 * `steps_left` the cap less the requests counted on it. A request with a memory reserves the larger worst case and
 * has the larger input bound, whether or not its exchanges fit the prompt.
 */
const BREW: ExplanationKind<BrewStep, CheckedBrewAnswer> = {
  parse: (event) => {
    const body = parseQuery(event, [])?.size === 0 ? parseBody(event, CoachBrewStepRequestSchema, 'CoachBrewStepRequest', brewRulesHold) : undefined;
    return body === undefined ? undefined : { body, earlier: [] };
  },
  open: openBrewStep,
  prompt: (step, inputTokenBound) =>
    buildBrewPrompt(step.body, step.body.memory === undefined ? inputTokenBound : Math.max(inputTokenBound, MEMORY_INPUT_TOKEN_BOUND), step.earlier),
  check: (output, step) => checkBrewContent(output, step.body, step.earlier.map((exchange) => exchange.question)),
  brewSession: ({ body }) => ({ session: body.brew_session, ...(body.memory === undefined ? {} : { memory: true }) }),
  seal: sealBrewStep,
  body: (answer, step, credits, context) =>
    CoachBrewStepSchema.safeParse({
      topic: answer.topic,
      ...(answer.text === undefined ? {} : { text: answer.text }),
      brew_session: context.reservation.brew?.session,
      steps_left: context.reservation.brew === undefined ? undefined : context.config.brewStepCap - context.reservation.brew.stepsUsed,
      language: step.body.language,
      credits_left_this_month: credits.left,
      credits_allowance_this_month: credits.allowance,
      ...(context.memory === undefined ? {} : { memory: context.memory }),
    }),
  isNotCoffee: (answer) => answer.topic === 'not_coffee',
};

/** POST /coach/brew_steps: the same checks in the same order, with its own request, prompt and answer form. */
export function postCoachBrewStep(deps: CoachDependencies | undefined, profiles: CoachProfiles, event: ApiEvent, user: UserId, options: CoachRequestOptions = {}): Promise<CoachOutcome> {
  return explain(BREW, deps, profiles, event, user, options);
}

async function explain<Request, Answer>(
  kind: ExplanationKind<Request, Answer>,
  deps: CoachDependencies | undefined,
  profiles: CoachProfiles,
  event: ApiEvent,
  user: UserId,
  options: CoachRequestOptions,
): Promise<CoachOutcome> {
  const nowOf = options.now ?? ((): Date => new Date());
  const clock = options.clock ?? ((): number => performance.now());
  const started = clock();
  const elapsed = (): number => Math.max(0, Math.round(clock() - started));
  const now = nowOf();

  // 2. the switch (a missing configuration is off), 3. the brake.
  const config = deps?.config;
  if (deps === undefined || config === undefined) return NOT_AVAILABLE();
  if (!(await deps.enabled())) return NOT_AVAILABLE();
  if (await deps.store.brakeHolds(now)) return NOT_AVAILABLE();

  // 4. entitlement, 5. consent.
  const record = await profiles.getProfileRecord(user);
  const entitlement = record === undefined ? FREE : computeEntitlement(record, now);
  const allowance = allowanceUnits(entitlement, config);
  if (record === undefined || allowance === undefined) return refused('not_entitled');
  // The AI-terms answer (ADR 0114) is the only consent read, on every coach route, on every request, so a withdrawal
  // holds from the next one. The stored `ai_terms_version` is not compared with a current text version in the preview:
  // a newer text only makes the app ask again. The three sharing answers play no part here.
  if (record.values.consent.ai_coach !== true) return refused('no_consent');
  // The review flag at the time of the request (ADR 0078 addendum section 7); the store checks it again when it writes.
  const reviewConsented = kind.review !== undefined && record.values.consent.coach_review === true;

  // 6. validation, what the request needs from the store, then the fixed prompt.
  const parsed = kind.parse(event);
  const request = parsed === undefined || kind.open === undefined ? parsed : await kind.open(parsed, user, deps.store, now);
  if (request === undefined) return { result: empty(400), coach: { outcome: 'bad_request' } };
  const entryOf = (entry: CoachReviewEntry | undefined): Promise<Partial<CoachLog>> => (entry === undefined ? Promise.resolve({}) : recordForReview(deps.review, reviewConsented, user, entry, nowOf()));
  const review = (result: Parameters<NonNullable<typeof kind.review>>[1], units: number): Promise<Partial<CoachLog>> =>
    entryOf(kind.review?.(request, result, units));
  let prompt: CoachPrompt;
  try {
    prompt = kind.prompt(request, config.inputTokenBound);
  } catch (error) {
    return { result: empty(400), error: errorName(error), coach: { outcome: 'bad_request' } };
  }

  // 7 to 11. the lock, the windows, the month and the global cap, reserved together.
  let reservation: Reservation;
  try {
    const brew = kind.brewSession?.(request);
    const reserved = brew === undefined ? await deps.store.reserve(user, now, allowance) : await deps.store.reserve(user, now, allowance, brew);
    if (!reserved.ok) return refusalOutcome(reserved.refusal);
    reservation = reserved.reservation;
  } catch (error) {
    if (error instanceof AccountDeletedError) return { result: empty(401), error: error.name, coach: { outcome: 'account_deleted' } };
    // Still racing after the retries: the same answer as a request in flight.
    if (error instanceof WriteConflictError) return { ...refused('busy', 1), error: error.name };
    throw error;
  }
  const warning = globalWarning(reservation.spendNano, config) ? ({ spend_warning: true } as const) : {};

  // The model call, with its own deadline below the API's, counted from the start of the request.
  const deadline = modelDeadlineMs(config, elapsed());
  if (deadline === undefined) {
    // No call is made, so nothing is billed: the reservation is given back everywhere (month, windows, global spend).
    await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'charged', units: 0 }, { inputTokens: 0, outputTokens: 0 }, nowOf()));
    return refused('unusable_answer', undefined, { outcome: 'no_time_left', duration_ms: elapsed() });
  }
  const signalOf = options.deadlineSignal ?? ((ms: number): AbortSignal => AbortSignal.timeout(ms));
  /** A failed call: one failure for the brake, the reservation released (the retry's too, if it was made), the fixed answer. */
  const failedCall = async (error: unknown, attempts: 1 | 2, extra: Partial<CoachLog>): Promise<CoachOutcome> => {
    const failure: ModelFailureKind = error instanceof CoachModelError ? error.kind : 'error';
    try {
      await deps.store.recordFailure(nowOf());
    } catch {
      // The brake is best effort; the failure is in the log line.
    }
    await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'released' }, undefined, nowOf()));
    return { ...refused('unusable_answer', undefined, { model_failure: failure, attempts, duration_ms: elapsed(), ...extra, ...warning }), error: error instanceof CoachModelError ? error.errorClass : errorName(error) };
  };
  let response: CoachModelResponse;
  try {
    response = await deps.model.explain({ ...prompt, signal: signalOf(deadline) });
  } catch (error) {
    return failedCall(error, 1, {});
  }

  let checked = kind.check(response, request, prompt.user);
  let attempts: 1 | 2 = 1;
  let firstRule: DropRule | undefined;
  // What was used by every call of this request: the windows and the global spend count all of it, the month only the answer given.
  let used = { inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens };
  let usedUnits = unitsOf(config, used.inputTokens, used.outputTokens);
  if (!checked.ok && retryableDrop(checked.rule, response.stopReason) && elapsed() <= RETRY_LATEST_START_MS) {
    // One more call, with the same prompt (nothing of the first answer goes into it), if the time, the month and the global cap allow it.
    const raised = retryDeadlineMs(config, elapsed()) === undefined ? undefined : await extendQuietly(() => deps.store.extend(user, reservation, allowance, nowOf()));
    // The deadline is cut after the extension, which can take several attempts with a wait between them.
    const retryDeadline = raised === undefined ? undefined : retryDeadlineMs(config, elapsed());
    if (raised !== undefined && retryDeadline === undefined) {
      // The extension itself used up the time: no call is made. The raised reservation is settled below at the real units of the first call; the global spend keeps the extra worst case (the safe side).
      reservation = raised;
    } else if (raised !== undefined && retryDeadline !== undefined) {
      reservation = raised;
      attempts = 2;
      firstRule = checked.rule;
      try {
        response = await deps.model.explain({ ...prompt, signal: signalOf(retryDeadline) });
      } catch (error) {
        return failedCall(error, 2, { first_rule: firstRule });
      }
      used = { inputTokens: used.inputTokens + response.usage.inputTokens, outputTokens: used.outputTokens + response.usage.outputTokens };
      usedUnits = unitsOf(config, used.inputTokens, used.outputTokens);
      checked = kind.check(response, request, prompt.user);
    }
  }

  const units = unitsOf(config, response.usage.inputTokens, response.usage.outputTokens);
  const tokens = { input_tokens: used.inputTokens, output_tokens: used.outputTokens };
  const retried = { attempts, ...(firstRule === undefined ? {} : { first_rule: firstRule }) };
  if (!checked.ok) {
    await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'released', units: usedUnits }, undefined, nowOf()));
    const reviewLog = await review({ rule: checked.rule }, usedUnits);
    return refused('unusable_answer', undefined, { answer_rule: checked.rule, ...retried, ...tokens, duration_ms: elapsed(), ...warning, ...reviewLog });
  }

  const settledUnits = await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'charged', units, billedUnits: usedUnits }, used, nowOf()));
  const memory = await kind.seal?.(request, checked.answer, { reservation, store: deps.store, user, now });
  const body = kind.body(checked.answer, request, { left: creditsLeft(allowance, settledUnits ?? reservation.monthUnits), allowance: allowance / UNITS_PER_CREDIT }, { reservation, config, memory });
  if (!body.success) return { result: empty(500), error: 'ResponseInvalid', coach: { outcome: 'response_invalid', ...retried, ...tokens, duration_ms: elapsed() } };
  const outcome = kind.isNotCoffee(checked.answer) ? 'not_coffee' : 'answered';
  const reviewLog = await review({ answer: checked.answer }, usedUnits);
  return {
    result: json(200, body.data),
    ...(settledUnits === undefined ? { error: 'SettleFailed' } : {}),
    coach: { outcome, ...retried, ...tokens, duration_ms: elapsed(), ...warning, ...reviewLog },
  };
}

/**
 * GET /coach/status: paid tier (the trial counts), consent not needed. `available` is false when
 * the switch is off, the brake holds or the global cap is reached, and says nothing about which.
 * `deps` or its configuration missing: 500, since the allowance is unknown (the API function has no
 * coach; the gateway sends these routes to the coach function, M15-T8).
 */
export async function getCoachStatus(deps: CoachDependencies | undefined, profiles: CoachProfiles, event: ApiEvent, user: UserId, options: CoachRequestOptions = {}): Promise<CoachOutcome> {
  if (parseQuery(event, [])?.size !== 0 || !hasNoBody(event)) return { result: empty(400) };
  const now = (options.now ?? ((): Date => new Date()))();
  const record = await profiles.getProfileRecord(user);
  const entitlement = record === undefined ? FREE : computeEntitlement(record, now);
  if (!isPaid(entitlement)) return refused('not_entitled');
  const config = deps?.config;
  if (deps === undefined || config === undefined) return { result: empty(500), error: 'CoachNotConfigured' };
  const allowance = allowanceUnits(entitlement, config) ?? 0;
  const available = (await deps.enabled()) && !(await deps.store.brakeHolds(now)) && (await deps.store.globalAvailable(now));
  const body = CoachStatusSchema.safeParse({
    available,
    credits_left_this_month: creditsLeft(allowance, await deps.store.monthUnits(user, now)),
    credits_allowance_this_month: allowance / UNITS_PER_CREDIT,
  });
  if (!body.success) return { result: empty(500), error: 'ResponseInvalid' };
  return { result: json(200, body.data) };
}

// ---- the coach function (M15-T8 deploys it): the three coach routes, nothing else ----

export interface CoachLogEntry extends Partial<CoachLog> {
  readonly operation: string;
  readonly status: number;
  readonly request_id: string;
  readonly error?: string;
  readonly fingerprint?: string;
}

export interface CoachApiDependencies extends CoachRequestOptions {
  readonly coach: CoachDependencies | undefined;
  readonly profiles: CoachProfiles;
  readonly log?: (entry: CoachLogEntry) => void;
}

const ROUTES = [
  { method: 'POST', path: '/coach/explanations', operation: 'postCoachExplanation', handle: postCoachExplanation },
  { method: 'POST', path: '/coach/shop_explanations', operation: 'postCoachShopExplanation', handle: postCoachShopExplanation },
  { method: 'POST', path: '/coach/brew_steps', operation: 'postCoachBrewStep', handle: postCoachBrewStep },
  { method: 'GET', path: '/coach/status', operation: 'getCoachStatus', handle: getCoachStatus },
] as const;

/** The log line of one request: the router's fields and the coach's codes and numbers. Never a user id. */
export function coachLogEntry(operation: string, requestId: string, outcome: CoachOutcome): CoachLogEntry {
  return {
    operation,
    status: outcome.result.statusCode ?? 500,
    request_id: requestId,
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    ...outcome.coach,
    ...fingerprintFields(outcome.result.statusCode ?? 500, outcome),
  };
}

/**
 * The handler of the coach function (ADR 0078 point 7): POST /coach/explanations, POST
 * /coach/shop_explanations, POST /coach/brew_steps and GET /coach/status. The user is the token's subject only; no match is 404, no token 401, a failure
 * 500. It never throws.
 */
export function createCoachApi(deps: CoachApiDependencies): (event: ApiEvent) => Promise<ApiResult> {
  const log =
    deps.log ??
    ((entry: CoachLogEntry): void => {
      console.log(JSON.stringify(entry));
    });
  return async (event) => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const rawRequestId: unknown = event.requestContext?.requestId;
    const requestId = typeof rawRequestId === 'string' ? rawRequestId : '';
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a malformed event may lack these
    const method = event.requestContext?.http?.method;
    const route = ROUTES.find((candidate) => candidate.method === method && candidate.path === event.rawPath);
    const done = (operation: string, outcome: CoachOutcome): ApiResult => {
      log(coachLogEntry(operation, requestId, outcome));
      return outcome.result;
    };
    if (route === undefined) return done('unknown', { result: empty(404) });
    const user = userIdFromEvent(event);
    if (user === undefined) return done(route.operation, { result: empty(401) });
    try {
      return done(route.operation, await route.handle(deps.coach, deps.profiles, event, user, deps));
    } catch (error) {
      return done(route.operation, { result: empty(500), error: errorName(error), fingerprint: fingerprintOf(error) });
    }
  };
}
