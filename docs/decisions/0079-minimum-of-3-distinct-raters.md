# 0079 Minimum of 3 distinct raters

- Status: superseded in part by ADR 0111 (the number)
- Date: 2026-12-08
- Decided by: owner (2026-12-07, as recorded in backlog task M2-T184)
- Supersedes in part: the 5-rater rule of ADR [0020](0020-no-local-only-mode-for-now.md), [0027](0027-personal-statistics-set.md), [0034](0034-reference-recipes-published-numbers-not-community-data.md), [0035](0035-nightly-rebuild-of-community-aggregates.md), [0039](0039-paid-tier-owner-decisions-and-a-first-month-trial.md), [0043](0043-feedback-text-and-placement-counters.md), [0046](0046-paid-tier-entitlement-and-subscription-design.md), [0047](0047-top-recipes-from-the-community.md), [0048](0048-admin-page-login-hosting-audit-and-validation.md), [0050](0050-taste-reference-from-cupping-data-and-roast-tendencies.md), [0052](0052-editing-bean-characteristics-after-creation.md), [0053](0053-coffeedb-as-a-second-catalogue-source.md), [0057](0057-ratings-in-beans-1-to-5.md), [0064](0064-change-a-bags-coffee-with-brews.md), [0071](0071-method-tiers-and-machine-brews.md).

## Context
Community numbers were shown only from 5 distinct raters (invariant 4). The owner decided on 2026-12-07 that the threshold for every aggregate and community number is 3.

## Decision
A minimum of 3 distinct raters applies to every aggregate endpoint and every aggregate item, without exception: bean, method, recipe ranges, top groups, rankings, community numbers, intensities and the diagram numbers on the phone. Where an earlier ADR says 5 (or five) for this rule, read 3. Each optional part keeps its own count of distinct raters. Invariant 4 reads "Aggregates need 3 distinct raters before any endpoint returns them".

Quality floors that are not privacy rules are not changed, for example `TOP_MIN_METHOD_RATERS` = 20 (ADR 0047 point 5). The burst rule of ADR 0035 (5 brews in 60 seconds) is an anti-abuse rule and is not changed either.

## Privacy trade-off
With 3 raters one person's rating is less hidden than with 5: each rater is one third of a mean, and two raters who work together could infer the third one's rating. It is still weaker identifiability than showing a single rating, and the data stay pseudonymous ids with no free text. The lawyer check is task M2-T187 and does not block.

## Alternatives
Keeping 5: hides each rater better, but fewer coffees have community numbers. The owner chose 3.

## Consequences
More coffees show community numbers, and each number protects its raters less and rests on fewer cups. No cloud cost and no new resource.

## Transition
This ADR and the product documents said 3 before everything else did.

Done with M2-T185 (2026-12-08): `contracts/openapi.yaml` (API 0.28.1, `RaterTotal.minimum` 3), `contracts/README.md`, the generated schemas and `ios/Cupmark/Generated/API.swift`, `backend/README.md`, the backend (`MIN_RATERS = 3`) and its tests. `contracts/lib/admin.mjs` states no number and is unchanged. This is in the code only: a deployed stage keeps 5 until the backend is deployed. The read paths apply the threshold when they read, so stored bean and method items with 3 or 4 raters are served right after the deploy; ranking lists include such beans only after the next nightly rebuild (or a manual run).

Still open. Until each item below is done, the old value is what actually applies there:

- The app (`CommunityState.minimumRaters`, its texts and tests, `ios/README.md`): M2-T186.
- The privacy and web pages in `site/` (and `scripts/site.test.mjs`, which asserts "at least five different people") and the lawyer checklist: M2-T187. The `site/` pages are deferred to the website rework before launch (owner, 2026-12-08).
