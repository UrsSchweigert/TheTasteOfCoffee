// The entitlement of a user (task M4-T8, ADR 0046 point 1, ADR 0039): a pure
// function of what the profile item stores, and the time of the request. Nothing
// is stored for it and nothing is cached: a stored `trial` flag could go stale,
// and the trial needs no write.
//
// Evaluation order, first match wins:
// 1. subscribed: a subscription record, not revoked, whose effective expiry
//    (the billing grace period is already folded into `expires_at`) is later
//    than now. It wins over the trial.
// 2. trial: the profile has a creation time and now is earlier than that time
//    plus 30 days (30 x 24 hours, exact to the millisecond). A clock before the
//    creation time (skew between servers) is still earlier than the end, so it
//    reads as trial; it never extends past creation + 30 days.
// 3. expired: not subscribed, not in trial, and a subscription record exists
//    (lapsed, refunded or revoked).
// 4. free: everything else, including a user without a profile (no profile,
//    no trial clock).
import type { Entitlement, Subscription } from '../generated/contract.ts';

/** The trial lasts this long from the profile's creation time (ADR 0039). */
export const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;

/** The subscription record of the profile item. `revoked_at` is set by a refund or revocation. */
export interface StoredSubscription extends Subscription {
  readonly revoked_at?: string | undefined;
}

/** What the entitlement is computed from: the profile item's server-set creation time and subscription record. */
export interface EntitlementInput {
  /** The server time of the first profile write (UTC timestamp), absent if the item has none. */
  readonly createdAt?: string | undefined;
  readonly subscription?: StoredSubscription | undefined;
}

/** True for states that give paid access (ADR 0046 point 1). */
export function isPaid(entitlement: Entitlement): boolean {
  return entitlement.state === 'trial' || entitlement.state === 'subscribed';
}

function dateOf(instant: number): string {
  return new Date(instant).toISOString().slice(0, 10);
}

/**
 * The entitlement at `now`. `trial_ends_on` is the UTC date of the instant the
 * trial ends (the last day shown to the user); `expires_on` the UTC date of the
 * effective expiry of the subscription record. The record is returned without
 * `revoked_at`.
 */
export function computeEntitlement(input: EntitlementInput, now: Date): Entitlement {
  const at = now.getTime();
  const created = input.createdAt === undefined ? Number.NaN : Date.parse(input.createdAt);
  const trialEnd = created + TRIAL_MS;
  const sub = input.subscription;
  const expires = sub === undefined ? Number.NaN : Date.parse(sub.expires_at);

  const extra: { trial_ends_on?: string; expires_on?: string; subscription?: Subscription } = {};
  if (!Number.isNaN(trialEnd)) extra.trial_ends_on = dateOf(trialEnd);
  if (sub !== undefined) {
    if (!Number.isNaN(expires)) extra.expires_on = dateOf(expires);
    extra.subscription = { product_id: sub.product_id, expires_at: sub.expires_at, source: sub.source, environment: sub.environment };
  }

  const subscribed = sub !== undefined && sub.revoked_at === undefined && expires > at;
  if (subscribed) return { state: 'subscribed', ...extra };
  if (at < trialEnd) return { state: 'trial', ...extra };
  return { state: sub === undefined ? 'free' : 'expired', ...extra };
}
