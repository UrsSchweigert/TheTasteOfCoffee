// The coach routes (M15-T7; ADR 0078 points 2, 3, 6, 10 and the addendum of 2026-12-09,
// sections 1, 3, 5, 6): POST /coach/explanations and GET /coach/status (contracts/openapi.yaml
// 0.35.0, postCoachExplanation and getCoachStatus).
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
//     the global cap (not_available), checked and reserved by the store in that order.
// Then the model is called once with its own deadline (the model timeout, cut so that the call ends
// before the API's timeout counted from the start of the request; with too little time left no call
// is made and the reservation is given back), the answer form is checked, and the
// reservation settled: a charged answer at its real units; a failed, timed-out or dropped call is
// released from the person's month and counted for the brake (failures only).
//
// The answer is returned and never written anywhere: not to the table, a bucket or a log, with one
// exception (M15-T19; ADR 0078 addendum section 7): while the review switch
// `/cupmark/<stage>/coach-review-enabled` is on and the person's `consent.coach_review` was true
// when the request was read, one session record of a model answer (shown or dropped by the form
// check) is written through the CoachReviewRecords port, under the person's review key and without
// a user id; a failed record write never fails the answer. Every answer is `Cache-Control: no-store`. The log line holds the outcome, the token counts and the
// duration, and never a user id, a prompt, an answer or a request value.
import type { UserId } from '../auth/user-id.ts';
import { userIdFromEvent } from '../auth/user-id.ts';
import { computeEntitlement, isPaid } from '../entitlement/entitlement.ts';
import { CoachExplanationRequestSchema, CoachExplanationSchema, CoachStatusSchema } from '../generated/contract.ts';
import type { CoachErrorCode, Entitlement } from '../generated/contract.ts';
import { AccountDeletedError, WriteConflictError } from '../repository/errors.ts';
import type { ProfileRecord } from '../repository/repository.ts';
import { empty, hasNoBody, json, parseBody, parseQuery } from '../api/http.ts';
import type { ApiEvent, ApiResult } from '../api/http.ts';
import { methodRulesHold } from '../vocabulary/method-rules.ts';
import { checkAnswer } from './answer.ts';
import type { AnswerRule } from './answer.ts';
import { MIN_MODEL_CALL_MS, MODEL_DEADLINE_MARGIN_MS, UNITS_PER_CREDIT, unitsOf, wholeCredits } from './config.ts';
import type { CoachConfig } from './config.ts';
import { changesAllowed } from './dialin.ts';
import { globalWarning } from './limits.ts';
import type { Refusal } from './limits.ts';
import { CoachModelError } from './model-client.ts';
import type { CoachModelClient, CoachModelResponse, ModelFailureKind } from './model-client.ts';
import { buildCoachPrompt } from './prompt.ts';
import type { CoachPrompt } from './prompt.ts';
import type { CoachReview, CoachReviewEntry } from './review.ts';
import type { CoachStore, Reservation } from './store.ts';
import { fingerprintFields, fingerprintOf } from '../log/fingerprint.ts';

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
  readonly answer_rule?: AnswerRule;
  readonly model_failure?: ModelFailureKind;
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
  // Only busy and the two windows say how long to wait (the contract); the month and the global reasons do not.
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

/** POST /coach/explanations. `deps` undefined: the coach is not set up here, which reads as off. */
export async function postCoachExplanation(deps: CoachDependencies | undefined, profiles: CoachProfiles, event: ApiEvent, user: UserId, options: CoachRequestOptions = {}): Promise<CoachOutcome> {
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
  if (record.values.consent.ai_coach !== true) return refused('no_consent');
  // The review flag at the time of the request (ADR 0078 addendum section 7); the store checks it again when it writes.
  const reviewConsented = record.values.consent.coach_review === true;

  // 6. validation, then the fixed prompt.
  const request =
    parseQuery(event, [])?.size === 0
      ? parseBody(event, CoachExplanationRequestSchema, 'CoachExplanationRequest', (value) => methodRulesHold(value) && changesAllowed(value))
      : undefined;
  if (request === undefined) return { result: empty(400), coach: { outcome: 'bad_request' } };
  let prompt: CoachPrompt;
  try {
    prompt = buildCoachPrompt(request, config.inputTokenBound);
  } catch (error) {
    return { result: empty(400), error: errorName(error), coach: { outcome: 'bad_request' } };
  }

  // 7 to 11. the lock, the windows, the month and the global cap, reserved together.
  let reservation: Reservation;
  try {
    const reserved = await deps.store.reserve(user, now, allowance);
    if (!reserved.ok) return refusalOutcome(reserved.refusal);
    reservation = reserved.reservation;
  } catch (error) {
    if (error instanceof AccountDeletedError) return { result: empty(401), error: error.name, coach: { outcome: 'account_deleted' } };
    // Still racing after the retries: the same answer as a request in flight.
    if (error instanceof WriteConflictError) return { ...refused('busy', 1), error: error.name };
    throw error;
  }
  const warning = globalWarning(reservation.spendNano, config) ? ({ spend_warning: true } as const) : {};

  // The one model call, with its own deadline below the API's, counted from the start of the request.
  const deadline = modelDeadlineMs(config, elapsed());
  if (deadline === undefined) {
    // No call is made, so nothing is billed: the reservation is given back everywhere (month, windows, global spend).
    await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'charged', units: 0 }, { inputTokens: 0, outputTokens: 0 }, nowOf()));
    return refused('unusable_answer', undefined, { outcome: 'no_time_left', duration_ms: elapsed() });
  }
  let response: CoachModelResponse;
  try {
    response = await deps.model.explain({ ...prompt, signal: (options.deadlineSignal ?? ((ms: number): AbortSignal => AbortSignal.timeout(ms)))(deadline) });
  } catch (error) {
    const kind: ModelFailureKind = error instanceof CoachModelError ? error.kind : 'error';
    try {
      await deps.store.recordFailure(nowOf());
    } catch {
      // The brake is best effort; the failure is in the log line.
    }
    await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'released' }, undefined, nowOf()));
    return { ...refused('unusable_answer', undefined, { model_failure: kind, duration_ms: elapsed(), ...warning }), error: error instanceof CoachModelError ? error.errorClass : errorName(error) };
  }

  const usage = response.usage;
  const units = unitsOf(config, usage.inputTokens, usage.outputTokens);
  const tokens = { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens };
  const checked = checkAnswer(response, request);
  if (!checked.ok) {
    await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'released', units }, undefined, nowOf()));
    const reviewLog = await recordForReview(deps.review, reviewConsented, user, { request, outcome: 'unusable_answer', answerRule: checked.rule, units }, nowOf());
    return refused('unusable_answer', undefined, { answer_rule: checked.rule, ...tokens, duration_ms: elapsed(), ...warning, ...reviewLog });
  }

  const settledUnits = await settleQuietly(() => deps.store.settle(user, reservation, { kind: 'charged', units }, usage, nowOf()));
  const body = CoachExplanationSchema.safeParse({
    topic: checked.answer.topic,
    change_ids: [...checked.answer.change_ids],
    ...(checked.answer.text === undefined ? {} : { text: checked.answer.text }),
    language: request.language,
    credits_left_this_month: creditsLeft(allowance, settledUnits ?? reservation.monthUnits),
    credits_allowance_this_month: allowance / UNITS_PER_CREDIT,
  });
  if (!body.success) return { result: empty(500), error: 'ResponseInvalid', coach: { outcome: 'response_invalid', ...tokens, duration_ms: elapsed() } };
  const outcome = checked.answer.topic === 'not_coffee' ? 'not_coffee' : 'answered';
  const reviewLog = await recordForReview(
    deps.review,
    reviewConsented,
    user,
    { request, outcome, topic: checked.answer.topic, changeIds: checked.answer.change_ids, ...(checked.answer.text === undefined ? {} : { text: checked.answer.text }), units },
    nowOf(),
  );
  return {
    result: json(200, body.data),
    ...(settledUnits === undefined ? { error: 'SettleFailed' } : {}),
    coach: { outcome, ...tokens, duration_ms: elapsed(), ...warning, ...reviewLog },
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

// ---- the coach function (M15-T8 deploys it): the two coach routes, nothing else ----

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
 * The handler of the coach function (ADR 0078 point 7): POST /coach/explanations and GET
 * /coach/status. The user is the token's subject only; no match is 404, no token 401, a failure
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
