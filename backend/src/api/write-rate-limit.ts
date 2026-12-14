// The per-user write rate limit (M19-T28, docs/05 Security). Off by default in both stages: the stage
// sets WRITE_RATE_LIMIT_ENABLED to exactly `true` to switch it on. When on, every route marked
// `rateLimited` in the route table counts one write request of the token's user per UTC minute with one
// conditional DynamoDB update (Repository.countWrite); over the limit the route answers 429 with
// `Retry-After` and no body, and the handler does not run.
//
// What counts, and why a retry is not punished twice where it can be avoided: the counter is one
// request-level write made once in the router, before the handler and outside every business
// transaction. The repository's own repeats of a raced business write (WriteConflictError) happen
// inside the handler and so never count again. A client's retry of a request is a new API call and
// counts as one (there is no per-request item to tell it apart, ADR 0010); the default limit is far
// above what a sync of the app's own writes needs, and a 429 itself is not counted (the conditional
// update fails), so a client that waits for Retry-After starts clean in the next minute.
//
// Fail open: a counter write that fails (throttled table, outage) is logged as a fixed word and the
// request goes on; the limit is a brake, not a gate, and must not turn a counter problem into an outage.
import type { UserId } from '../auth/user-id.ts';

/** The limit when the setting is on and the number is missing or bad. */
export const DEFAULT_WRITE_RATE_LIMIT_PER_MINUTE = 120;
export const MAX_WRITE_RATE_LIMIT_PER_MINUTE = 10_000;

/** What the router needs: the repository's counter. */
export interface WriteRateCounter {
  readonly countWrite: (user: UserId, limit: number) => Promise<boolean>;
}

export interface WriteRateLimit {
  readonly counter: WriteRateCounter;
  readonly perMinute: number;
}

/**
 * WRITE_RATE_LIMIT_ENABLED exactly `true` switches the limit on; anything else is off (undefined).
 * The limit is a plain integer 1..MAX; otherwise DEFAULT_WRITE_RATE_LIMIT_PER_MINUTE.
 */
export function writeRateLimitFromEnv(counter: WriteRateCounter, enabled: string | undefined, perMinute: string | undefined): WriteRateLimit | undefined {
  if (enabled !== 'true') return undefined;
  const text = perMinute?.trim() ?? '';
  const valid = /^[1-9][0-9]{0,4}$/.test(text) && Number(text) <= MAX_WRITE_RATE_LIMIT_PER_MINUTE;
  return { counter, perMinute: valid ? Number(text) : DEFAULT_WRITE_RATE_LIMIT_PER_MINUTE };
}

/** Whole seconds to the next UTC minute, 1 to 60 (RFC 9110 Retry-After). */
export function writeRateRetryAfter(now: Date): number {
  return 60 - Math.floor((now.getTime() % 60_000) / 1000);
}
