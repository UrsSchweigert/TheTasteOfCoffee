# 0086 Operator-only shelf statistics per coffee

- Status: accepted for planning; the build waits for the consent wording and the owner's go (M16-T15). Superseded in part by [ADR 0125](0125-shelf-statistics-minimum-of-three-people.md) (2026-12-31): a minimum of 3 distinct people, no bag counts; the sentences below about exact numbers for one or two people no longer hold
- Date: 2026-12-09
- Decided by: owner (request of 2026-12-09, exact numbers and no minimum chosen by the owner)
- Exception to: invariant 4 (minimum of 3 distinct raters, ADR 0079), for this one operator-only view. `CLAUDE.md` is changed by the lead after the owner approves the wording; this ADR does not edit it.

## Context
The operator wants to know, for every coffee (bean id): how many different people have it on a shelf, how many of those bags are finished (used up), and how long bags stayed on the shelf before they were used up.

What is stored today (checked 2026-12-09):
- A shelf entry (`USER#<id>` / `SHELF#<shelfEntryId>`) holds its `values` (bean, `purchase_date`, `roast_date`, bag size, price band, `finished` (boolean, ADR 0038), `position`, `attribute_overrides`) and, set by the server, `createdAt` (written once by `createShelfEntry` from the server clock; the shelf entry id is a server-made ULID) and `updatedAt` (every replace). The decode schema `ShelfItem` does not list them, but they are stored and the nightly Scan can read them. A bag created offline is stamped when it syncs, not when the person added it.
- So "people per coffee", "finished bags per coffee" and the day a bag was added can be computed today. "Days until used up" cannot: the moment `finished` flips to true is not stored anywhere (`updatedAt` changes on every edit, so it is no substitute).
- A consent to share exists only as the boolean `contribute_to_aggregates` on the profile (no version). It was given for community aggregates, not for this view.
- The nightly job (ADR 0035) already scans every item once and reads the profile consent, so a per-bean shelf pass costs no new read path.

## Decision
1. **What the operator sees.** For each bean id: `people` (distinct people with at least one bag of it), `bags` (their bags), `finished_bags`, `finished_with_date` (finished bags that have a finished date), and, from those, the whole days between the day the bag was added to the shelf (server `createdAt` day) and its finished date as five percentiles `p5`, `p25`, `p50` (the median), `p75`, `p95` plus `n` (the number of finished bags with a finished date). No mean is given anywhere. Exact numbers, also below 3 people. Percentile method: linear interpolation between the closest ranks (rank = 1 + p/100 x (n - 1) on the sorted whole days, the same as the common spreadsheet function PERCENTILE.INC), stated in the contract and the page. With n = 0 no percentile is given; with n = 1 all five equal that value; with n = 2 the five are interpolated between the two values, and the page marks any n below 5 as "few bags: the box is only indicative" and draws it dashed. No names, no user ids, no shelf entry ids, no per-person list, no per-person view, no filter that can single a person out.
2. **Where.** One read route in the admin API (`GET /admin/shelf_stats`), reached only through the operator login and authorizer (M4-T38). No route of the app API, no export column, no aggregate endpoint, no field in any user-facing response reads or returns it. A structural test (M16-T12) fails if a user-facing handler imports the stats item or its key prefix.
3. **How long "on the shelf" is.** Owner decision, 2026-12-09: the start is the day the bag was added to the shelf, not the purchase date. That day is the server's `createdAt` of the shelf entry (UTC calendar day). A bag created offline is stamped when it syncs, usually the same day or a few days later; this is accepted and written down. No new start field is added, and a bag's start cannot be changed by a later edit. The end is one new optional calendar date `finished_date`, set by the app to the device's local calendar date on the day the person switches a bag to finished, and cleared when the person puts it back. It is not server-set because an offline switch would then take the sync day and a later edit of another field could move it. A person can fake it by changing the phone's date; this is accepted. Days = `finished_date` minus the `createdAt` day. A finished bag without a `finished_date` (every bag finished before the field) counts as a bag and as finished but has no duration, and is not estimated from `updatedAt`. A `finished_date` before the `createdAt` day is left out of the durations and counted in `left_out`. The app does not guess a date and the person is not asked for one.
4. **Whose shelves count.** Only people who have given a new, separate opt-in: `contribute_shelf_statistics` (boolean on the profile's consent, default false, absent means false) for "my shelf contents feed combined statistics per coffee that only the operator sees". Nobody has it today. Existing consent to community aggregates is not reused: it was given for another purpose, so counting those people would break purpose limitation. A person who consented only to aggregates is not counted, and a person who has the new flag but not the aggregates flag is counted here (the flags are independent). Withdrawing the flag or deleting the account removes the person at the next nightly run. The owner decided on 2026-12-09 that only people with a sharing consent are counted; this is the narrowest reading and what a lawyer can defend. An older app build that sends a profile without the new field sets it to false (a full replace): the safe direction.
5. **How it is computed.** One extra pass in the existing nightly job (the Scan is already done): per bean, the counts are summed and the day differences are collected and sorted in memory, written as one item per bean under an admin-only key prefix, and the whole set is replaced every night (a bean without a counted bag disappears). The item holds no user id or shelf entry id. If the nightly run is missed the page shows the time of the last run. Account deletion removes the shelf entries, so the person is gone at the next successful run (the same rule as the aggregates, docs/05 point on deletion).
6. **Built dark.** A stage switch of the existing kind, off by default in every stage. While it is off the job does not compute the pass and deletes the stored set, the route answers "not enabled" and the page hides the view. A nightly run that fails part-way writes no statistics items (the old set stays only until the next successful run or switch-off, and carries its `computed_at`). The owner switches it on per stage after M16-T15.

## Standing rule for admin panel evaluations (owner, 2026-12-09)
For every evaluation or statistic built from now on in the admin panel, a quantity is never summarised by a mean. It is always given as a boxplot of five percentiles (P5, P25, P50, P75, P95) plus the count n, with the method above. The admin page draws one boxplot per coffee (whiskers P5 and P95, box P25 to P75, line P50) with the numbers under it and on hover, and shows n. This ADR applies it to the days until used up. The rule applies to the admin panel only. In the app, averages stay as they are today (owner clarification, 2026-12-09); nothing in the app, its aggregates (ADR 0035, 0079) or its API changes.

## Privacy trade-off, in plain words
Below 3 people the numbers describe real people. For a coffee that only one person has on a shelf (for example the single tester), the operator sees that person's bag count, whether it is finished and how long it lasted. The numbers carry no name or id, but an operator who knows the tester can infer who it is. Admins are a group (ADR 0060 addendum; docs/05: any user of the operator pool passes the guard), so every admin sees these numbers, not only the owner. This ADR keeps the group and says so; whether the route should be limited to the owner is a question for the lawyer and the owner (M16-T15). The owner accepted this on 2026-12-09. It is acceptable because: only the operator sees it (the admin login with TOTP, ADR 0048); there is no per-person view and no id; the data is already in the operator's table; and the people are told in the consent text. It is not acceptable to show it to anyone else, so the numbers never reach the app, a paid endpoint or the export. If the operator is not the owner, or a second operator is added, this ADR is read again.

## Consent wording needed
The consent text (onboarding screen two, the full text behind the info icon, and the privacy page) must say, in plain words in en and de, that the contents of the shelf (which coffees, whether a bag is finished and when) feed combined statistics per coffee that only the operator sees, without a name. A lawyer check is a human task (M16-T15); the wording belongs to the new separate switch `contribute_shelf_statistics` (default off for everyone; offered once to existing people as a fresh choice, M16-T10; never pre-set unless ADR 0087 is approved). Until a person turns it on their shelf is not counted. No data is counted before the wording is live.

Purpose and honesty (owner, 2026-12-09, wording in ADR 0087): the consent text names why the choice matters: combined numbers help the operator evaluate coffees and negotiate deals and discounts with roasters, to the benefit of users. It says "helps us", never that the choice is required to use the app, because it can stay off. No personal or per-person data goes to roasters; the exact numbers of this ADR never leave the operator, and anything given to a roaster is combined with at least 3 people (ADR 0079).

## Cost
No new resource. One extra in-memory pass in the nightly job and at most a few thousand small items (one per bean) written each night: well under a cent a month. One admin read per page view. Invariant 5 holds.

## Alternatives rejected
- A per-person shelf view or list: names or ids reach the operator; far beyond the request.
- Numbers visible in the app (for example "12 people have this"): a different decision with a lawyer check, and it would need the minimum of 3.
- Keeping the minimum of 3 for this view: the owner chose exact numbers.
- A server time for "finished": an offline switch would take the sync day and a later edit could move it; the device's local date is kept (fakeable, accepted).
- A new app-set `added_date`: the server already stores `createdAt`; a second field would add a contract, store and sync change for the same day (the offline stamp difference is accepted).
- Reusing the aggregates consent: a different purpose, so a separate opt-in.
- `purchase_date` as the start: the owner chose the day the bag was added.
- Computing on every page view: a scan per view; the nightly pass is already there.

## Invariant checks
1. No free text: `finished_date` is a calendar date, the consent flag is a boolean, the route returns bean ids, numbers, a timestamp and a boolean only. `scripts/check-no-free-text.sh` must pass.
2. Vocabulary untouched; no new version.
3. The user id comes from the token everywhere; the job reads ids from the stored keys and never emits them.
4. Exception, as above: operator-only, no ids or names, no per-person view. All user-facing aggregates keep the minimum of 3.
5. Pay-per-use only, no new resource.
6. Region eu-central-1, nothing leaves it.
7. No third-party SDK.
8. No secrets.
9. Only `cupmark-` resources, the existing nightly job and admin API.

## Consequences
Tasks M16-T1 to M16-T15 in `backlog/BACKLOG.md`. `docs/04-specification.md` and `docs/05-system-design.md` get a short entry now; the lead changes invariant 4 in `CLAUDE.md` after the owner approves the wording (proposed: "...One exception, ADR 0086, owner 2026-12-09: the operator-only per-coffee shelf statistics, exact numbers, no ids").

## Addendum (2026-12-19)
Point 1 means no names of people. The coffee's own catalogue name (read-only catalogue or published curated text) may be shown next to its numbers on the admin page, response only. A person's name, or a person's own bag name, never is. Beans made from a CoffeeDB coffee hold no name on the bean item and show none.

## Addendum: the approved consent wording (owner, 2026-12-19)
The owner approved this wording for the separate choice `contribute_shelf_statistics` (off by default; the lawyer check M16-T15 can still change it). The app task M16-T10 uses it as written; the strings go through the catalogue, German uses "du".

1. **Short line** (onboarding screen two, next to the switch).
   - en: "Count my shelf in combined statistics. Only we see them, without your name. They help us negotiate deals and discounts with roasters."
   - de: "Mein Regal in gemeinsamen Statistiken mitzählen. Nur wir sehen sie, ohne deinen Namen. Sie helfen uns, Angebote und Rabatte mit Röstereien auszuhandeln."
2. **Line under the switch** (shared with the other sharing choice).
   - en: "Everything works with this off. You can change it any time in Settings."
   - de: "Alles funktioniert auch ohne. Du kannst das jederzeit in den Einstellungen ändern."
3. **Full text** (behind the info icon).
   - en: "If you switch this on, we count which coffees are on your shelf, whether a bag is finished and how many days it lasted. Only we see these statistics, per coffee, without your name or account. They help us negotiate deals and discounts with roasters. Roasters get nothing about you personally. For a coffee that only a few people have, the numbers are exact and describe those few people. It is off until you switch it on, and you can switch it off any time in Settings."
   - de: "Wenn du das einschaltest, zählen wir, welche Kaffees in deinem Regal sind, ob eine Packung leer ist und wie viele Tage sie gehalten hat. Nur wir sehen diese Statistiken, pro Kaffee, ohne deinen Namen und dein Konto. Sie helfen uns, Angebote und Rabatte mit Röstereien auszuhandeln. Röstereien bekommen nichts über dich persönlich. Bei einem Kaffee, den nur wenige Menschen haben, sind die Zahlen genau und beschreiben genau diese wenigen Menschen. Es ist aus, bis du es einschaltest, und du kannst es jederzeit in den Einstellungen ausschalten."
4. **Settings row.**
   - en: title "Count my shelf in statistics", subtitle "Only we see them, without your name."
   - de: title "Mein Regal in Statistiken mitzählen", subtitle "Nur wir sehen sie, ohne deinen Namen."
5. **Privacy page paragraph.**
   - en: "Shelf statistics (only if you switch them on). We count which coffees are on your shelf, whether a bag is finished and for how many days, per coffee, without name or account number. Only the operator sees them. Purpose: to evaluate coffees and negotiate deals and discounts with roasters. Basis: your consent, which you can withdraw any time in Settings. After that your shelf is no longer counted."
   - de: "Regal-Statistiken (nur wenn du sie einschaltest). Wir zählen pro Kaffee, welche Kaffees in deinem Regal sind, ob eine Packung leer ist und wie viele Tage sie gehalten hat, ohne Namen und ohne Kontonummer. Nur der Betreiber sieht sie. Zweck: Kaffees zu bewerten und Angebote und Rabatte mit Röstereien auszuhandeln. Grundlage: deine Einwilligung, die du jederzeit in den Einstellungen widerrufen kannst. Danach wird dein Regal nicht mehr mitgezählt."

The wording never calls the choice required or necessary, names the commercial purpose, says roasters get nothing personal, and says plainly that for a coffee few people have the numbers describe those few people (the point of the lawyer question below). The privacy paragraph does not say what happens to numbers already counted; that is a lawyer question (checklist, section "Shelf statistics").

## Addendum: the app's choice and a yes that the server drops (M16-T10, 2026-12-19)
Onboarding does not ask again and does not warn when a profile the server never confirmed meets an explicit off on the server and the merge ("on only if both say on") drops a yes given offline or on a new device. Settings shows what the profile holds after the first server answer, so the switch is seen off there; the simplest honest option, with nothing new to say about a rare case. People who used the app before see the choice once as a sheet (a phone-only "shown" marker, nothing pre-set); new people see it on onboarding screen two.

## Addendum (2026-12-21): ADR 0111 and ADR 0112
The number is 5 since ADR 0111: where this ADR says "below 3 people", read "below 5 people"; the operator view stays an exception to the new minimum. Answer 2 of ADR 0112 ("my shelf goes into the exact statistics that only the Mokiva Team sees") replaces the opt-in switch of point 4 in the preview; the stored value `contribute_shelf_statistics` is reused and not rewritten.
