// The coach's per-account limits, the global spend and the error brake as pure functions
// (M15-T6; ADR 0078 point 11 and the addendum of 2026-12-09, sections 1, 2 and 5). The store
// (repository/coach-repository.ts) reads an item, asks these functions, and writes the result with
// a condition on the revision it read, so a decision is always made on a consistent state and two
// requests can never both pass.
//
// Per account, in one state:
// - the one-in-flight lock: an open reservation that expires after the API timeout by itself;
// - the spacing: the start of the last admitted request;
// - the month counter (UTC month), the day counter (UTC day) and the 3-minute window, all in token
//   units (whole numbers). Each counts open reservations at their worst case. A settled answer
//   counts its real units everywhere. A failed, timed-out or dropped call is released from the month
//   counter (the person is not charged) and keeps its real units, or the worst case where none are
//   known, in the day counter and the window, so repeating it is still bounded.
//
// Two window sets: the dial-in and shop routes count in `window`, `day` and `dayUnits` against
// `window_credits` and `day_credits`; the brew route counts in its own `brewWindow`, `brewDay` and
// `brewDayUnits` against `brew_window_credits` (in `brew_window_seconds`) and `brew_day_credits` (ADR 0078
// addendum of 2026-12-20).
// So a brew never fills the windows of an explanation, and the other routes behave exactly as before
// the brew route existed. The lock, the spacing and the month are one per account for all routes; the
// lock names the window set its reservation was counted in, so the settlement and the retry move the
// same set.
//
// Check order of `admit` (the route's order after validation): lock and spacing (busy), the
// 3-minute window, the day, the month allowance. The windows admit a request while they are under
// their limit; the month allowance needs the whole worst case to fit. A refusal changes nothing.
// The worst case is the request's own (a brew question with memory reserves more); the default is
// the configured one.
import { UNITS_PER_CREDIT, worstCaseNano, worstCaseUnits } from './config.ts';
import type { CoachConfig } from './config.ts';

export interface WindowEntry {
  /** The reservation it belongs to. */
  readonly id: string;
  readonly atMs: number;
  readonly units: number;
}

/** The window set a request counts in: the explanation routes' (dial-in and shop) or the brew route's. */
export type WindowSet = 'explanations' | 'brew';

export interface CoachLock {
  /** A random id of this reservation, so only its own call settles it. */
  readonly id: string;
  /** The window set of the reservation; absent: the explanation routes' (every lock written before the brew route). */
  readonly windows?: 'brew' | undefined;
  readonly untilMs: number;
  readonly startedMs: number;
  readonly reservedUnits: number;
  readonly month: string;
  readonly day: string;
}

export interface CoachAccountState {
  readonly lastStartMs?: number | undefined;
  readonly lock?: CoachLock | undefined;
  readonly month?: string | undefined;
  readonly monthUnits: number;
  readonly day?: string | undefined;
  readonly dayUnits: number;
  readonly window: readonly WindowEntry[];
  /** The brew route's day (absent until the brew route was used that day) and its units. */
  readonly brewDay?: string | undefined;
  readonly brewDayUnits: number;
  /** The brew route's 3-minute window. */
  readonly brewWindow: readonly WindowEntry[];
}

export const EMPTY_ACCOUNT: CoachAccountState = { monthUnits: 0, dayUnits: 0, window: [], brewDayUnits: 0, brewWindow: [] };

export type LimitCode = 'busy' | 'short_window_limit' | 'day_limit' | 'allowance_used_up';

/** The brew session's refusals: the cap is reached (409), or the id is not one of the caller's live sessions (400). */
export type BrewSessionCode = 'brew_cap_reached' | 'brew_session_unknown';

export interface Refusal {
  readonly code: LimitCode | BrewSessionCode | 'not_available';
  readonly retryAfterSeconds?: number;
}

type Limits = Pick<
  CoachConfig,
  'spacingMs' | 'apiTimeoutMs' | 'windowMs' | 'windowCredits' | 'dayCredits' | 'brewWindowCredits' | 'brewWindowMs' | 'brewDayCredits' | 'outputWeight' | 'inputTokenBound' | 'maxOutputTokens'
>;

/** One window set as the limit checks see it. */
interface Windows {
  readonly day?: string | undefined;
  readonly dayUnits: number;
  readonly window: readonly WindowEntry[];
}

function windowsOf(state: CoachAccountState, set: WindowSet): Windows {
  return set === 'brew' ? { day: state.brewDay, dayUnits: state.brewDayUnits, window: state.brewWindow } : { day: state.day, dayUnits: state.dayUnits, window: state.window };
}

function withWindows(state: CoachAccountState, set: WindowSet, windows: Windows): CoachAccountState {
  return set === 'brew'
    ? { ...state, brewDay: windows.day, brewDayUnits: windows.dayUnits, brewWindow: windows.window }
    : { ...state, day: windows.day, dayUnits: windows.dayUnits, window: windows.window };
}

function setOf(lock: CoachLock): WindowSet {
  return lock.windows === 'brew' ? 'brew' : 'explanations';
}

function limitsOf(
  config: Pick<CoachConfig, 'windowCredits' | 'windowMs' | 'dayCredits' | 'brewWindowCredits' | 'brewWindowMs' | 'brewDayCredits'>,
  set: WindowSet,
): { readonly windowCredits: number; readonly windowMs: number; readonly dayCredits: number } {
  return set === 'brew'
    ? { windowCredits: config.brewWindowCredits, windowMs: config.brewWindowMs, dayCredits: config.brewDayCredits }
    : { windowCredits: config.windowCredits, windowMs: config.windowMs, dayCredits: config.dayCredits };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function monthOf(now: Date): string {
  return now.toISOString().slice(0, 7);
}

export function dayOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function secondsUntil(ms: number, nowMs: number): number {
  return Math.min(86_400, Math.max(1, Math.ceil((ms - nowMs) / 1000)));
}

/** The state at `now` with the month and day rolled over and the window trimmed; the lock is left as it is. */
export function rolled(state: CoachAccountState, now: Date, config: Pick<CoachConfig, 'windowMs' | 'brewWindowMs'>): CoachAccountState {
  const nowMs = now.getTime();
  const month = monthOf(now);
  const day = dayOf(now);
  return {
    ...state,
    month,
    monthUnits: state.month === month ? state.monthUnits : 0,
    day,
    dayUnits: state.day === day ? state.dayUnits : 0,
    window: state.window.filter((entry) => entry.atMs > nowMs - config.windowMs),
    // The brew day is set only once the brew route was used that day, so an account that never brews keeps its item as before.
    brewDay: state.brewDay === day ? day : undefined,
    brewDayUnits: state.brewDay === day ? state.brewDayUnits : 0,
    brewWindow: state.brewWindow.filter((entry) => entry.atMs > nowMs - config.brewWindowMs),
  };
}

/**
 * A lock past its end belongs to a call that never settled (a crash, or the function's timeout):
 * it is closed like a failed call. The person's month allowance gets the reservation back; the day
 * and the window keep the worst case, which is what they hold already.
 */
function withoutStaleLock(state: CoachAccountState, nowMs: number): CoachAccountState {
  const lock = state.lock;
  if (lock === undefined || lock.untilMs > nowMs) return state;
  return { ...state, lock: undefined, monthUnits: lock.month === state.month ? Math.max(0, state.monthUnits - lock.reservedUnits) : state.monthUnits };
}

/** The state as read at `now`: rolled over, a stale lock closed. */
export function current(state: CoachAccountState, now: Date, config: Pick<CoachConfig, 'windowMs' | 'brewWindowMs'>): CoachAccountState {
  return withoutStaleLock(rolled(state, now, config), now.getTime());
}

function windowSum(window: readonly WindowEntry[]): number {
  return window.reduce((sum, entry) => sum + entry.units, 0);
}

/** Seconds until the window is under its limit again: the oldest entries leave first. */
function windowRetry(window: readonly WindowEntry[], limit: number, nowMs: number, windowMs: number): number {
  const ordered = [...window].sort((a, b) => a.atMs - b.atMs);
  let sum = windowSum(ordered);
  for (const entry of ordered) {
    sum -= entry.units;
    if (sum < limit) return secondsUntil(entry.atMs + windowMs, nowMs);
  }
  return secondsUntil(nowMs + windowMs, nowMs);
}

export type Admission = { readonly ok: true; readonly state: CoachAccountState; readonly lock: CoachLock } | { readonly ok: false; readonly refusal: Refusal };

/** Whether a new request of the account is admitted at `now`, and the state with its reservation. */
export function admit(stored: CoachAccountState, now: Date, config: Limits, allowanceUnits: number, lockId: string, set: WindowSet = 'explanations', worst: number = worstCaseUnits(config)): Admission {
  const nowMs = now.getTime();
  const state = current(stored, now, config);
  const windows = windowsOf(state, set);
  const limits = limitsOf(config, set);

  if (state.lock !== undefined) return { ok: false, refusal: { code: 'busy', retryAfterSeconds: secondsUntil(Math.max(state.lock.untilMs, (state.lastStartMs ?? 0) + config.spacingMs), nowMs) } };
  if (state.lastStartMs !== undefined && nowMs - state.lastStartMs < config.spacingMs && nowMs >= state.lastStartMs) {
    return { ok: false, refusal: { code: 'busy', retryAfterSeconds: secondsUntil(state.lastStartMs + config.spacingMs, nowMs) } };
  }
  const windowLimit = limits.windowCredits * UNITS_PER_CREDIT;
  if (windowSum(windows.window) >= windowLimit) return { ok: false, refusal: { code: 'short_window_limit', retryAfterSeconds: windowRetry(windows.window, windowLimit, nowMs, limits.windowMs) } };
  if (windows.dayUnits >= limits.dayCredits * UNITS_PER_CREDIT) return { ok: false, refusal: { code: 'day_limit', retryAfterSeconds: secondsUntil(nowMs - (nowMs % DAY_MS) + DAY_MS, nowMs) } };
  if (allowanceUnits - state.monthUnits < worst) return { ok: false, refusal: { code: 'allowance_used_up' } };

  const lock: CoachLock = { id: lockId, ...(set === 'brew' ? { windows: 'brew' as const } : {}), untilMs: nowMs + config.apiTimeoutMs, startedMs: nowMs, reservedUnits: worst, month: monthOf(now), day: dayOf(now) };
  return {
    ok: true,
    lock,
    state: withWindows({ ...state, lastStartMs: nowMs, lock, monthUnits: state.monthUnits + worst }, set, {
      day: dayOf(now),
      dayUnits: windows.dayUnits + worst,
      window: [...windows.window, { id: lockId, atMs: nowMs, units: worst }],
    }),
  };
}

/** How a call ended: charged at its real units, or released (not charged) with its real units if known. */
export type Settlement =
  | {
      readonly kind: 'charged';
      /** What the person's month is charged: the answer the person gets. */
      readonly units: number;
      /** What the day and the 3-minute window count when more than that was used (a second call after a dropped answer); default `units`. */
      readonly billedUnits?: number | undefined;
    }
  | { readonly kind: 'released'; readonly units?: number | undefined };

/**
 * The state after the call of `lockId` ended, or undefined if that lock is no longer there (closed
 * as stale by a later request, or the account was deleted): then nothing is written.
 */
export function settled(stored: CoachAccountState, lockId: string, settlement: Settlement, now: Date, config: Pick<CoachConfig, 'windowMs' | 'brewWindowMs'>): CoachAccountState | undefined {
  const state = rolled(stored, now, config);
  const lock = state.lock;
  if (lock?.id !== lockId) return undefined;
  const real = settlement.units ?? lock.reservedUnits;
  const monthDelta = settlement.kind === 'charged' ? real - lock.reservedUnits : -lock.reservedUnits;
  const billed = settlement.kind === 'charged' ? (settlement.billedUnits ?? real) : real;
  const set = setOf(lock);
  const windows = windowsOf(state, set);
  return withWindows({ ...state, lock: undefined, monthUnits: lock.month === state.month ? Math.max(0, state.monthUnits + monthDelta) : state.monthUnits }, set, {
    day: windows.day,
    dayUnits: lock.day === windows.day ? Math.max(0, windows.dayUnits + billed - lock.reservedUnits) : windows.dayUnits,
    window: windows.window.map((entry) => (entry.id === lockId ? { ...entry, units: billed } : entry)),
  });
}

/**
 * The state with the reservation of `lockId` raised by one more worst case, for the one retry of a
 * dropped answer; undefined if the retry must not be made: the lock is gone or past its end, the
 * month or the day rolled over meanwhile, or one more worst case does not fit the month allowance.
 * The month, the day and the window all carry the raised reservation until the settlement.
 */
export function extended(stored: CoachAccountState, lockId: string, now: Date, config: Limits, allowanceUnits: number, worst: number = worstCaseUnits(config)): CoachAccountState | undefined {
  const state = rolled(stored, now, config);
  const lock = state.lock;
  if (lock?.id !== lockId || lock.untilMs <= now.getTime() || lock.month !== state.month) return undefined;
  const set = setOf(lock);
  const windows = windowsOf(state, set);
  if (lock.day !== windows.day) return undefined;
  if (allowanceUnits - state.monthUnits < worst) return undefined;
  return withWindows({ ...state, lock: { ...lock, reservedUnits: lock.reservedUnits + worst }, monthUnits: state.monthUnits + worst }, set, {
    day: windows.day,
    dayUnits: windows.dayUnits + worst,
    window: windows.window.map((entry) => (entry.id === lockId ? { ...entry, units: entry.units + worst } : entry)),
  });
}

/** The units left of the month allowance at `now`. */
export function unitsLeft(stored: CoachAccountState, now: Date, config: Pick<CoachConfig, 'windowMs' | 'brewWindowMs'>, allowanceUnits: number): number {
  return Math.max(0, allowanceUnits - current(stored, now, config).monthUnits);
}

// ---- the global spend (addendum section 2) ----

/** True if one more worst-case call fits under the cap. */
export function globalFits(
  spendNano: number,
  config: Pick<CoachConfig, 'globalCapNano' | 'inputNanoPerToken' | 'outputNanoPerToken' | 'inputTokenBound' | 'maxOutputTokens'>,
  worstNano: number = worstCaseNano(config),
): boolean {
  return spendNano + worstNano <= config.globalCapNano;
}

/** True once the spend is at or above the warning share of the cap (the alarm of M15-T8 watches the same line). */
export function globalWarning(spendNano: number, config: Pick<CoachConfig, 'globalCapNano' | 'warnPercent'>): boolean {
  return spendNano * 100 >= config.globalCapNano * config.warnPercent;
}

// ---- the error brake (addendum section 5) ----

export interface BrakeState {
  /** The times of the recent model failures. */
  readonly failures: readonly number[];
  readonly untilMs?: number | undefined;
}

export const NO_BRAKE: BrakeState = { failures: [] };

export function brakeHolds(state: BrakeState, now: Date): boolean {
  return state.untilMs !== undefined && state.untilMs > now.getTime();
}

/** The brake after one more model failure at `now`: the brake engages at the configured number of failures within the window. */
export function withFailure(state: BrakeState, now: Date, config: Pick<CoachConfig, 'brakeFailures' | 'brakeWindowMs' | 'brakeMs'>): BrakeState {
  const nowMs = now.getTime();
  const failures = [...state.failures.filter((at) => at > nowMs - config.brakeWindowMs && at <= nowMs), nowMs];
  if (failures.length >= config.brakeFailures) return { failures: [], untilMs: nowMs + config.brakeMs };
  return { failures, untilMs: brakeHolds(state, now) ? state.untilMs : undefined };
}
