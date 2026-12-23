# 0111 Minimum of 5 distinct raters

- Status: accepted
- Date: 2026-12-21
- Decided by: owner (2026-12-21, backlog M21)
- Supersedes in part: ADR [0079](0079-minimum-of-3-distinct-raters.md) (the number only; 0079 stays as the record of the earlier step from 5 to 3)

## Context
ADR 0079 set the minimum for every aggregate to 3 distinct raters. With 3, each rater is a third of a mean, and two people who work together can infer the third one's rating. The owner decided on 2026-12-21 that the number goes back up, to 5, because the sharing choices of M22 (ADR 0112) ask people to put their ratings into numbers other people see, and the promise "at least 5 different people" protects them better.

## Decision
A minimum of 5 distinct raters applies to every aggregate endpoint, every aggregate item and every part of one: bean, method, recipe ranges, top groups, rankings, community numbers, intensities, the community on your bags and the diagram numbers on the phone. Each optional part keeps its own count of distinct raters. There is no exception, except the operator-only shelf statistics of ADR 0086 (the admin panel, exact numbers also below 5 people, no user ids or names, never in the app or a user-facing endpoint), which stay as decided. Where ADR 0079 or an earlier ADR says 3 (or 5, in the ADRs 0079 superseded) for this rule, read 5.

## What does not change
- `TOP_MIN_METHOD_RATERS` = 20, the quality floor of ADR 0047 point 5.
- The burst rule of ADR 0035 (5 brews in 60 seconds), which is an anti-abuse rule and only happens to share the number.
- `STRAIGHT_LINING_MIN_BREWS`.
- The operator-only shelf statistics of ADR 0086.

## Privacy trade-off
5 raters hide each rater better than 3: each rater is a fifth of a mean, and it takes four people who work together to infer the fifth one's rating. The data stay pseudonymous ids with no free text. The trade-off of ADR 0079 gets weaker, not worse. The lawyer check (checklist) names the number 5.

## Alternatives
Staying at 3: more coffees show numbers sooner, but each number protects its raters less. The owner chose 5.

## Consequences
Fewer coffees have community numbers at the start, and each appears later. ADR 0083 already treats "empty at launch" as the normal case. No cloud cost and no new resource. The sentence a person sees is "Community numbers appear once 5 people have rated this coffee." / "Community-Werte erscheinen, sobald 5 Personen diesen Kaffee bewertet haben."

## Transition
- The read side withholds below the minimum, so stored items with 3 or 4 raters are hidden at once when the server with `MIN_RATERS` = 5 is deployed. Nothing is deleted: the nightly rebuild still stores items below the minimum (they are never served, and the rankings leave them out), and old items age out after `MAX_AGE_DAYS`.
- Ranking lists are written by the nightly rebuild; a bean with 3 or 4 raters leaves them at once on the read side and for good after the next nightly run.
- The app's guard (`CommunityState.minimumRaters`) also hides an older cached answer.
- The work is M21-T2 to T10 (contract, server, dev seed tool, app, texts, docs, site).

## Addenda
One line, "the number is 5 since ADR 0111", is added to ADR 0081, 0083, 0085, 0086, 0093, 0094, 0098 and 0102. ADR 0079 gets the status line "superseded in part by ADR 0111 (the number)". The ADRs that only say "ADR 0079 supersedes" (0053, 0073, 0087, 0089, 0104, 0105 and the ten ADRs named in 0079) get no addendum; the pointer in 0079 is enough.

## Wording applied by the lead (owner go, 2026-12-21; agents do not edit CLAUDE.md or `.claude/`)
The owner approved the number on 2026-12-21. The lead committed these three edits with the owner's go of 2026-12-21:

1. `CLAUDE.md`, invariant 4, first sentence and exception (the rest unchanged): "4. **Aggregates need 5 distinct raters** before any endpoint returns them (ADR 0111, which supersedes the number of ADR 0079). One exception, decided by the owner on 2026-12-09 (ADR 0086): the operator-only per-coffee shelf statistics on the admin panel, exact numbers also below 5 people, no user ids or names, a boxplot of days on the shelf, never in the app or any user-facing endpoint; built dark until the lawyer check and the consent text are done."
2. `.claude/agents/backend-engineer.md` line 18: "nothing below 5 distinct raters".
3. `.claude/agents/reviewer.md` line 21: "Any aggregate returned below 5 raters".
