// Retry-After for the daily limits (feedback, placement events): the limits
// count per UTC day, so a refused caller may send again at the next UTC midnight.
const DAY_MS = 24 * 60 * 60 * 1000;

/** The seconds left to the next UTC midnight, rounded up, at least 1 (HTTP Retry-After is in seconds, RFC 9110 10.2.3). */
export function retryAfterSeconds(now: Date): number {
  return Math.max(1, Math.ceil((DAY_MS - (now.getTime() % DAY_MS)) / 1000));
}
