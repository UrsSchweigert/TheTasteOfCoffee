// What every route module shares: the route and call shapes, the outcome of an operation, the mapping of
// repository errors to a status and the retry of a write that raced another. The modules in this folder each
// return the route entries of one group for the table in router.ts (route-table.ts has the matcher).
import type { z } from 'zod';
import type { UserId } from '../../auth/user-id.ts';
import type { Bean } from '../../generated/contract.ts';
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
} from '../../repository/index.ts';
import type { CoachLog } from '../../coach/api.ts';
import { fingerprintOf } from '../../log/fingerprint.ts';
import { CoffeeDbCallerCapError, CoffeeDbNotReachableError } from '../catalogue-coffees.ts';
import { empty } from '../http.ts';
import type { ApiEvent, ApiResult } from '../http.ts';
import type { SwitchGate } from '../coffeedb-gate.ts';
import type { InputGuard, PathRoute } from '../route-table.ts';
import type { ApiDependencies } from '../router.ts';

export function defaultNow(): Date {
  return new Date();
}

/** A write that raced (WriteConflictError) is tried this many times in total. */
export const WRITE_ATTEMPTS = 3;

export function jitteredDelay(retry: number): number {
  return retry * (10 + Math.random() * 40);
}

export interface Call {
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
export interface Outcome {
  readonly result: ApiResult;
  readonly error?: string;
  readonly reason?: string;
  readonly image?: string;
  readonly dropped?: number;
  readonly coach?: CoachLog;
  /** Set on a 500 that was thrown (M19-T25). */
  readonly fingerprint?: string;
}

export interface RouteDef extends PathRoute {
  /** Path template as in contracts/openapi.yaml (the matcher is route-table.ts). */
  readonly path: string;
  /**
   * What the request may carry (route-table.ts): `bare` is no query and no body, `no_query` no query with the body
   * checked by the handler. Checked once by `createApi`, after the paid check and before the handler. Absent: the
   * handler checks its own input (the list and filter routes, the coach routes).
   */
  readonly guard?: InputGuard;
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
   * A write that adds to or changes what others can see or count, or a community read (ADR 0120): while the sharing
   * switch is on, `createApi` refuses a caller without all three sharing answers, before `beforePaid`, the paid check
   * and the handler. Must equal the contract's operations that declare `ConsentError` (a test compares both ways).
   * Never on a DELETE: taking data back always works.
   */
  readonly sharingConsent?: true;
  /**
   * Runs before the paid check, after the path parameters. The contract answers 404 for an unknown or
   * rejected bean before the entitlement (bean existence is public), so these routes look the bean up here
   * once and hand it to the handler. `refuse` is the answer to return as is (the editorial list route only needs the 404).
   */
  readonly beforePaid?: (call: Omit<Call, 'entitled' | 'bean'>) => Promise<{ readonly refuse: Outcome } | { readonly bean?: Bean }>;
  /**
   * The stage switch that comes before the entitlement (ADR 0093 point 2; coffeedb-gate.ts). Only with `paid`:
   * `createApi` reads the switch first; while it is off the entitlement is not read and the handler runs with the
   * dependencies of "nothing set up", which is the route's off answer for everyone. Every CoffeeDB read route has one.
   */
  readonly gate?: SwitchGate;
  /** An exception to `paid`: a free caller for whom this is true is let in, with `entitled` false on the call. */
  readonly paidUnless?: (call: Omit<Call, 'entitled' | 'bean'>) => Promise<boolean>;
  /**
   * The coach routes only: the order of their checks (switch, brake, entitlement, consent, body) and
   * their own 403 error body are fixed by the contract, so their handler decides the entitlement itself.
   */
  readonly paidInHandler?: true;
  readonly handle: (call: Call) => Promise<Outcome>;
}


export const BAD_REQUEST: Outcome = { result: empty(400) };
export const NOT_FOUND: Outcome = { result: empty(404) };

export function failed(status: number, error: unknown): Outcome {
  return { result: empty(status), error: error instanceof Error ? error.name : 'unknown', ...(status === 500 ? { fingerprint: fingerprintOf(error) } : {}) };
}

/** Maps a repository error to its status. Messages are never used (they are safe, but the status is the answer). */
export function outcomeOf(error: unknown): Outcome {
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
export async function attempt<T>(call: () => Promise<T>, delayMs: (retry: number) => number): Promise<T> {
  for (let retry = 1; ; retry += 1) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof WriteConflictError) || retry >= WRITE_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs(retry)));
    }
  }
}

export async function run(operation: () => Promise<ApiResult>): Promise<Outcome> {
  try {
    return { result: await operation() };
  } catch (error) {
    return outcomeOf(error);
  }
}
