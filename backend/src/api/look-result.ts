// PUT /catalogue_coffees/{catalogue_coffee_id}/look_result (M7-T146; ADR 0095
// addendum; contracts/openapi.yaml, putCatalogueCoffeeLookResult).
//
// A phone reports whether the bag look of a coffee's picture worked: `good` or
// `poor`. Order of checks:
// 1. Paid (requirePaid, ADR 0093): 403 entitlement_required before anything else.
// 2. The coffee is known to the server (its flag, 24-hour cache or way back; no
//    source call): 404 otherwise.
// 3. The account's reports of the UTC day are below LOOK_REPORT_DAILY_CAP: 429
//    otherwise. The count is in the caller's own partition.
// 4. The flag with source `phones` is set (the latest result and its time per
//    coffee). A flag the operator set stays as it is; the answer is 204 all the
//    same. The flag holds no user id, no device id.
// 5. A good result builds the day's lists when the day has no global list yet
//    (M7-T160; write-once, no CoffeeDB call).
// Writes that race another (WriteConflictError) are repeated by the router, three
// tries in all; still racing, the answer is 503 (not 500) and nothing is counted.
// The body was validated by the router (strict schema). Nothing is logged but
// the operation, status and request id.
import type { UserId } from '../auth/user-id.ts';
import { buildDayListsIfMissing, highlightSourceOf } from '../coffeedb/highlight.ts';
import type { HighlightQuality, HighlightStore } from '../repository/coffeedb-store.ts';
import { WriteConflictError } from '../repository/errors.ts';
import type { PickFlowOutcome } from './catalogue-coffees.ts';
import { empty } from './http.ts';
import { requirePaid } from './paid.ts';
import type { ApiStore } from './resources.ts';

/** Reports per account and UTC day by default (the contract's 30); LOOK_REPORT_DAILY_CAP sets another value (config.ts, M7-T156). */
export const LOOK_REPORT_DAILY_CAP = 30;

/** The part of the CoffeeDB store this route uses. */
export type LookResultStore = HighlightStore & {
  reserveLookReport(user: UserId, cap: number): Promise<'reserved' | 'caller_cap'>;
  releaseLookReport(user: UserId): Promise<void>;
};

/** Repeats a call that raced another write (the router's `attempt`); the default calls once. */
export type RaceRetry = <T>(call: () => Promise<T>) => Promise<T>;

export async function putLookResult(
  profiles: Pick<ApiStore, 'getProfileRecord'>,
  store: LookResultStore | undefined,
  user: UserId,
  catalogueCoffeeId: string,
  result: HighlightQuality,
  now: Date,
  dailyCap: number = LOOK_REPORT_DAILY_CAP,
  retry: RaceRetry = (call) => call(),
): Promise<PickFlowOutcome> {
  const denied = await requirePaid(profiles, user, now);
  if (denied !== undefined) return denied;
  if (store === undefined) return { result: empty(404), error: 'LookReportsOff' };
  const existing = await store.readHighlightFlag(catalogueCoffeeId);
  const source = existing === undefined ? await highlightSourceOf(store, catalogueCoffeeId) : undefined;
  if (existing === undefined && source === undefined) return { result: empty(404), error: 'ItemNotFoundError' };
  // Count first (the cap is checked in the same write), then set the flag. Each write that raced is repeated by `retry`:
  // a conflicting write wrote nothing. If the flag write fails after the count, the count is given back, so only
  // reports that took effect count against the cap (M7-T159).
  let counted = false;
  try {
    if ((await retry(() => store.reserveLookReport(user, dailyCap))) === 'caller_cap') return { result: empty(429), error: 'LookReportCapReached' };
    counted = true;
    await retry(() => store.setHighlightQuality(catalogueCoffeeId, result, source, now, 'phones'));
    counted = false;
  } catch (error) {
    if (counted) await retry(() => store.releaseLookReport(user)).catch(() => undefined);
    if (error instanceof WriteConflictError) return { result: empty(503), error: error.name };
    throw error;
  }
  // A good report on a day with no global list builds the day's lists now (M7-T160), so the list is there whether or
  // not anyone opens Home. The report is already stored: a failure here is not the caller's (the next request builds it).
  if (result === 'good') await buildDayListsIfMissing(store, now).catch(() => undefined);
  return { result: empty(204) };
}
