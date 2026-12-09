# 0086 Operator-only shelf statistics per coffee

- Status: accepted for planning; the build waits for the consent wording and the owner's go (M16-T10)
- Date: 2026-12-09
- Decided by: owner (request of 2026-12-09, exact numbers and no minimum chosen by the owner)
- Exception to: invariant 4 (minimum of 3 distinct raters, ADR 0079), for this one operator-only view. `CLAUDE.md` is changed by the lead after the owner approves the wording; this ADR does not edit it.

## Context
The operator wants to know, for every coffee (bean id): how many different people have it on a shelf, how many of those bags are finished (used up), and how long bags stayed on the shelf before they were used up.

What is stored today (checked 2026-12-09):
- A shelf entry (`USER#<id>` / `SHELF#<shelfEntryId>`) holds only its `values`: bean, `purchase_date`, `roast_date`, bag size, price band, `finished` (boolean, ADR 0038), `position`, `attribute_overrides`. It has no `createdAt` or `updatedAt` and no date for "finished". The shelf entry id is made by the app, so its time is not trustworthy.
- So "people per coffee" and "finished bags per coffee" can be computed today. "Days until used up" cannot: the moment `finished` flips to true is not stored anywhere.
- The nightly job (ADR 0035) already scans every item once and reads the profile consent, so a per-bean shelf pass costs no new read path.

## Decision
1. **What the operator sees.** For each bean id: `people` (distinct people with at least one bag of it), `bags` (their bags), `finished_bags`, `finished_with_date` (finished bags that have both an added date and a finished date), and, from those, the whole days between the day the bag was added to the shelf and its finished date as five percentiles `p5`, `p25`, `p50` (the median), `p75`, `p95` plus `n` (the number of finished bags with both dates). No mean is given anywhere. Exact numbers, also below 3 people. Percentile method: linear interpolation between the closest ranks (rank = 1 + p/100 x (n - 1) on the sorted whole days, the same as the common spreadsheet function PERCENTILE.INC), stated in the contract and the page. With n = 0 no percentile is given; with n = 1 all five equal that value; with n = 2 the five are interpolated between the two values, and the page marks any n below 5 as "few bags: the box is only indicative" and draws it dashed. No names, no user ids, no shelf entry ids, no per-person list, no per-person view, no filter that can single a person out.
2. **Where.** One read route in the admin API (`GET /admin/shelf_stats`), reached only through the operator login and authorizer (M4-T38). No route of the app API, no export column, no aggregate endpoint, no field in any user-facing response reads or returns it. A structural test (M16-T6) fails if a user-facing handler imports the stats item or its key prefix.
3. **How long "on the shelf" is.** Owner decision, 2026-12-09: the start is the day the bag was added to the shelf, not the purchase date. Two new optional fields on the shelf entry, both calendar dates: `added_date`, set once by the app when the bag is added and never changed afterwards (a PUT must send the stored value back unchanged; the server rejects a change once set), and `finished_date`, set on the day the person switches a bag to finished and cleared when the person puts it back. Days = `finished_date` minus `added_date`. Both are the device's local calendar date, so a person can fake them by changing the phone's date; this is accepted. A bag without `added_date` (every bag that exists before the field) counts as a bag and, if finished, as finished, but has no duration; it is not filled in from `purchase_date`. `finished_with_date` shows how many finished bags have both dates. A finished date before the added date is left out of the durations and counted in `left_out`. The app does not guess a date and the person is not asked for one.
4. **Whose shelves count.** Only people who have given the sharing consent (the same consent flag the aggregates use, ADR 0035 filter 1), after the new consent wording is live. Someone without consent is not in the numbers. The owner asked for "every coffee"; this reading is the one a lawyer can defend, and it is the owner's to overrule. A person who withdraws consent or deletes the account leaves the numbers at the next nightly run.
5. **How it is computed.** One extra pass in the existing nightly job (the Scan is already done): per bean, the counts are summed and the day differences are collected and sorted in memory, written as one item per bean under an admin-only key prefix, and the whole set is replaced every night (a bean without a counted bag disappears). The item holds no user id or shelf entry id. If the nightly run is missed the page shows the time of the last run. Account deletion removes the shelf entries, so the person is gone at the next successful run (the same rule as the aggregates, docs/05 point on deletion).
6. **Built dark.** A stage switch of the existing kind, off by default in every stage. While it is off the job does not compute the pass, the route answers "not enabled" and the page hides the view. The owner switches it on per stage after M16-T10.

## Standing rule for admin panel evaluations (owner, 2026-12-09)
For every evaluation or statistic built from now on in the admin panel, a quantity is never summarised by a mean. It is always given as a boxplot of five percentiles (P5, P25, P50, P75, P95) plus the count n, with the method above. The admin page draws one boxplot per coffee (whiskers P5 and P95, box P25 to P75, line P50) with the numbers under it and on hover, and shows n. This ADR applies it to the days until used up. The rule applies to the admin panel only. In the app, averages stay as they are today (owner clarification, 2026-12-09); nothing in the app, its aggregates (ADR 0035, 0079) or its API changes.

## Privacy trade-off, in plain words
Below 3 people the numbers describe real people. For a coffee that only one person has on a shelf (for example the single tester), the operator sees that person's bag count, whether it is finished and how long it lasted. The numbers carry no name or id, but an operator who knows the tester can infer who it is. The owner accepted this on 2026-12-09. It is acceptable because: only the operator sees it (the admin login with TOTP, ADR 0048); there is no per-person view and no id; the data is already in the operator's table; and the people are told in the consent text. It is not acceptable to show it to anyone else, so the numbers never reach the app, a paid endpoint or the export. If the operator is not the owner, or a second operator is added, this ADR is read again.

## Consent wording needed
The consent text (onboarding screen two, the full text behind the info icon, and the privacy page) must say, in plain words in en and de, that the contents of the shelf (which coffees, whether a bag is finished and when) feed combined statistics per coffee that only the operator sees, without a name. A lawyer check is a human task (M16-T10); the new wording is shown again to people who already consented (the consent version rises), and until a person accepts it their shelf is not counted. No data is counted before the wording is live.

## Cost
No new resource. One extra in-memory pass in the nightly job and at most a few thousand small items (one per bean) written each night: well under a cent a month. One admin read per page view. Invariant 5 holds.

## Alternatives rejected
- A per-person shelf view or list: names or ids reach the operator; far beyond the request.
- Numbers visible in the app (for example "12 people have this"): a different decision with a lawyer check, and it would need the minimum of 3.
- Keeping the minimum of 3 for this view: the owner chose exact numbers.
- A server time for "finished": the date the person finishes matters, not the sync time (an offline app syncs days later); a server time also needs a new item field and conflict handling.
- Computing on every page view: a scan per view; the nightly pass is already there.

## Invariant checks
1. No free text: one boolean already exists, `added_date` and `finished_date` are calendar dates, the route returns integers and bean ids only. `scripts/check-no-free-text.sh` must pass.
2. Vocabulary untouched; no new version.
3. The user id comes from the token everywhere; the job reads ids from the stored keys and never emits them.
4. Exception, as above: operator-only, no ids or names, no per-person view. All user-facing aggregates keep the minimum of 3.
5. Pay-per-use only, no new resource.
6. Region eu-central-1, nothing leaves it.
7. No third-party SDK.
8. No secrets.
9. Only `cupmark-` resources, the existing nightly job and admin API.

## Consequences
Tasks M16-T1 to M16-T11 in `backlog/BACKLOG.md`. `docs/04-specification.md` and `docs/05-system-design.md` get a short entry now; the lead changes invariant 4 in `CLAUDE.md` after the owner approves the wording (proposed: "...One exception, ADR 0086, owner 2026-12-09: the operator-only per-coffee shelf statistics, exact numbers, no ids").
