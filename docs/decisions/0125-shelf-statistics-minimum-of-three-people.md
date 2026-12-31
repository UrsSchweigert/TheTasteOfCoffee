# 0125 Shelf statistics: a minimum of 3 distinct people

- Status: accepted
- Date: 2026-12-31
- Decided by: owner ("lawyer said needs to be 3"; "yes, 3 for shelf statistics only")
- Supersedes: ADR 0086 where it gives exact numbers below any minimum (point 1, "Privacy trade-off", "Alternatives rejected: keeping the minimum of 3"), and the last sentence of its addendum of 2026-12-21 about the number. ADR 0111 (community numbers, 5 raters) is unchanged.

## Decision
The lawyer accepts the operator shelf statistics with a minimum of 3 distinct people. The stage switch is not changed by this decision.

1. **Listing.** A coffee that fewer than 3 distinct people (with answer 2 on) have on a shelf has no statistics. The nightly pass stores no item for it and deletes a stored one.
2. **Days.** `days_until_finished` (percentiles and `n`) is given only when the bags behind it (finished, with a finished date not before the day added) belong to at least 3 distinct people. Otherwise it is `{ "n": 0 }`, the same answer as for no such bag, so the answer does not say whether one or two people finished one. When given, `n` counts bags (at least 3).
3. **No bag counts.** `bags`, `finished_bags`, `finished_with_date` and `left_out` are removed from the contract, the stored item and the admin page. Their differences (unfinished bags, finished bags without a date, left-out dates) could each describe one person. What the owner asked for stays: how many people, how long bags lasted, and behind the days the number of finished bags (`n`).
4. **One number.** `SHELF_STATS_MIN_PEOPLE` in `backend/src/shelf-stats/minimum.ts`; the contract states it as `people.minimum` and the admin page holds its own constant (it imports nothing from the backend); tests compare.
5. **Old items.** Every stored coffee item carries `min_people`. An item without the current value (written before this decision) is not served, even before the next nightly run replaces or deletes it. The admin read also refuses a current item below the minimum.
6. **Contract.** Admin API 0.23.0. Removing fields is breaking for the admin page only; server and page are deployed together. No app route, no vocabulary, no stored user value changes.
7. **Consent version.** The sharing text version (ADR 0112 point 7) is not raised. The processing gets narrower than the text people agreed to, so no new agreement is needed, and the app does not ask again on a new number. The app texts that say a few people's numbers are exact are changed by M16-T24.

## What remains (accepted, for the lawyer's file)
- With 3 people the percentiles of 3 bags are close to the three values themselves. They carry no name or id.
- `people` next to `n` can show that not every person of a coffee has a finished bag (4 people, `n` 3). It never says who, or anything else about them. Hiding the days unless the rest is also 0 or at least 3 people would hide them for most coffees.
- Numbers are rebuilt every night. Comparing two nights, when one person joins or leaves a coffee, can show that person's days. There is no history in the system; only an admin who writes numbers down could compare.
- An admin who is also a counted person knows their own share.

## Cost and invariants
No new resource. Invariant 1: no string field added. Invariant 4: the exception of ADR 0086 now has its own minimum; the lead changes the wording in `CLAUDE.md`.
