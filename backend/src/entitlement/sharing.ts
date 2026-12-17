// Who counts in the community numbers while the sharing switch is on (ADR 0102). One function decides it for
// both callers, the profile routes (the `sharing` object) and the nightly rebuild (the consent of each user), so
// the two cannot disagree. Nothing is stored: the answer is computed from the profile item at the given time,
// so an opted-out subscriber who lapses counts again, with every past rating, at the next rebuild.
//
// - Opting out is possible only while the entitlement is subscribed. The 30-day trial counts as free.
// - A person counts unless subscribed at that time and opted out. `contribute_to_aggregates` is not read.
import type { Entitlement, Sharing } from '../generated/contract.ts';
import { computeEntitlement } from './entitlement.ts';
import type { EntitlementInput } from './entitlement.ts';

/** What the decision reads of a profile item: the stored opt-out and what the entitlement is computed from. */
export interface SharingInput extends EntitlementInput {
  readonly values: { readonly consent: { readonly sharing_opt_out?: boolean | undefined } };
}

/** True only while the person is subscribed: the only state that may opt out (and keep an opt-out). */
export function canOptOut(entitlement: Entitlement): boolean {
  return entitlement.state === 'subscribed';
}

/** The computed state for a profile at `now`. */
export function sharingOf(input: SharingInput, now: Date): Sharing {
  const optOutAvailable = canOptOut(computeEntitlement(input, now));
  return { opt_out_available: optOutAvailable, counts_in_aggregates: !(optOutAvailable && input.values.consent.sharing_opt_out === true) };
}
