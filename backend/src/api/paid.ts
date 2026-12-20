// The one check of every paid route (task M4-T8, ADR 0046 point 6): read the
// caller's profile, compute the entitlement at `now`, and refuse with
// 403 entitlement_required unless it is trial or subscribed. The user id is a
// verified UserId (the token's subject, invariant 3): the guard has no other
// input to take a user from. The 403 has no body and says nothing about
// whether the data exists. A store failure propagates (the router answers 500).
import type { UserId } from '../auth/user-id.ts';
import { computeEntitlement, isPaid } from '../entitlement/entitlement.ts';
import type { ApiStore } from './resources.ts';
import { empty } from './http.ts';
import type { ApiResult } from './http.ts';

/** The log code of a refused paid call. */
export const ENTITLEMENT_REQUIRED = 'entitlement_required';

/** A refused call: the 403 with no body, and the fixed error code for the log. */
export interface PaidDenied {
  readonly result: ApiResult;
  readonly error: typeof ENTITLEMENT_REQUIRED;
}

/** Whether `user` has paid access at `now` (trial or subscribed): the same check as requirePaid, as a yes or no. */
export async function hasPaidAccess(store: Pick<ApiStore, 'getProfileRecord'>, user: UserId, now: Date): Promise<boolean> {
  return (await requirePaid(store, user, now)) === undefined;
}

/** Undefined when `user` has paid access at `now`; otherwise the 403 to return as is. */
export async function requirePaid(store: Pick<ApiStore, 'getProfileRecord'>, user: UserId, now: Date): Promise<PaidDenied | undefined> {
  const record = await store.getProfileRecord(user);
  // No profile: no trial clock and no subscription, so `free`.
  if (record !== undefined && isPaid(computeEntitlement(record, now))) return undefined;
  return { result: empty(403), error: ENTITLEMENT_REQUIRED };
}
