// Who counts in the community numbers while the sharing switch is on (ADR 0112; the entitlement rule of ADR 0102 is superseded and
// stays here only for the computed `sharing` object until it is removed). One function decides it for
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

/** What the rebuild's decision reads of a profile: the three sharing answers (ADR 0112). */
export interface SharingAnswers {
  readonly consent: {
    readonly contribute_to_aggregates?: boolean | undefined;
    readonly contribute_shelf_statistics?: boolean | undefined;
    readonly contribute_roaster_talks?: boolean | undefined;
  };
}

/**
 * Whether a person counts in the combined numbers while the sharing switch is on (ADR 0112 point 4): only with all
 * three answers true (coffees and ratings, shelf statistics, combined numbers in roaster talks). One function for
 * the nightly rebuild and its tests; an absent answer is false, and the entitlement and `sharing_opt_out` are not read.
 * The decision is made from the stored profile at the rebuild, so a change shows from the next nightly update (ADR 0035).
 */
export function countsInAggregates(values: SharingAnswers): boolean {
  const { contribute_to_aggregates, contribute_shelf_statistics, contribute_roaster_talks } = values.consent;
  return contribute_to_aggregates === true && contribute_shelf_statistics === true && contribute_roaster_talks === true;
}

/**
 * Whether a person's combined numbers may be used in talks with roasters (ADR 0112, answer 3): the answer alone.
 * The numbers themselves reach a roaster only from the nightly aggregates, which already hold only people with all
 * three answers. No code path hands a roaster a number today; any later one must use this.
 */
export function countsForRoasterTalks(values: SharingAnswers): boolean {
  return values.consent.contribute_roaster_talks === true;
}

/** Whether a person's shelf enters the operator's exact shelf statistics (ADR 0086, answer 2): the answer alone. */
export function countsInShelfStatistics(values: SharingAnswers): boolean {
  return values.consent.contribute_shelf_statistics === true;
}
