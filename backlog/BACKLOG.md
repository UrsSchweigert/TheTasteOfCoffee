# Backlog

The work queue for the agent team. `/next-task` takes the first task with `status: todo` whose dependencies are `done`.

Status values (the first word after `- status:`; anything after it is a note; `scripts/backlog.test.mjs` fails on any other word). Counted 2026-12-14 from the `^- status:` lines:

- `todo`: not started; `/next-task` takes the first one whose dependencies are `done`.
- `in-progress`: an agent is building it now, or a branch with it is open.
- `in-review`: built and waiting for the reviewer, the owner's reading or the pull request.
- `done`: acceptance criteria met, tests pass, reviewer approved, merged.
- `blocked`: cannot start or finish until something named in the status note (an owner decision, a person, another task) happens.
- `needs-mac-verification`: written and reviewed on Linux or merged, but the Xcode tests have not yet run on the Mac.
- `removed`: taken out of the plan on purpose; the status note says why and which task replaces it.
- `superseded`: replaced by the tasks named in the status note.
- `split`: cut into smaller tasks (suffix letters); the note says where each part stands.
- `dropped`: the owner decided not to do it; the note keeps the reason in case it is reopened.
- `idea`: a thought of the owner, not yet a task; nothing is built until it becomes `todo`.

Finished tasks (status `done`) live in `backlog/DONE.md`, unchanged, under the same milestone headings (M19-T85). When a task becomes `done`, move its whole block there, at the end of its milestone's group. Task ids resolve across both files; `scripts/lib/backlog.mjs` reads both.

Owners: `contract-keeper`, `backend-engineer`, `infra-engineer`, `ios-engineer`, `planner`, `human`.

Milestones M0 to M4 are broken into tasks. M5 to M6 are planned with `/plan-milestone` when their turn comes, so the plan can use what was learned before. M7 (CoffeeDB by direct lookup, ADR 0067) is broken into tasks and sits after M6 in this file; the lead may start its unblocked tasks before M5 and M6 (see the M7 header). M12 (early appeal and offers, built dark), M13 (roaster outreach research) M14 (design review: flow, density and delight) and M15 (AI coach, ADR 0078; built after the dial-in tasks M12-T20 to T22 and before the release gates of M6) and M16 (operator shelf statistics, ADR 0086, built dark) sit at the end of this file, followed by M17 (deploy role hardening) and M18 (companion site hosting, ADR 0094), and M19 (quality: checks, alarms, refactors, test diet, sync and store work; see `docs/design/quality-plan-2026-12.md`).

---

## M0 Foundations

Goal: the repo builds, tests and checks itself; the shared contract exists.

### M0-T11 TypeScript 7 for backend and infra
- status: blocked (2026-12-01, lead: the newest `typescript-eslint` (8.74.0) declares the peer range `typescript >=4.8.4 <6.1.0`, so `npm ci` fails with ERESOLVE on TypeScript 7.0.2 (Dependabot PRs #182 and #184, closed unmerged). Do not force it with `--legacy-peer-deps` or an override. Unblock: a `typescript-eslint` release whose peer range allows TypeScript 7; Dependabot opens the PRs again by itself.)
- owner: infra-engineer (backend and infra together, one PR; contracts has its own lockfile, check it too)
- depends: none
- implements: Dependabot review of 2026-12-01 (the minor and patch updates #180, #181 and #183 were merged the same day)
- acceptance:
  - `typescript` is raised to 7.x in `backend/` and `infra/` with `npm ci` clean (no peer overrides), `tsc`, lint, tests and `cdk synth` passing, and the generated-code checks unchanged.
  - Any compiler option or type change that TypeScript 7 requires is listed in the PR, with the strict-mode rules of CLAUDE.md kept (no `any`).
  - The licence allowlist check (M0-T10) passes on the new lockfile.

### M0-T12 CI: run the admin page tests
- status: todo (added 2026-12-09 with M4-T56, which could not add the job because scripts/check-workflows.test.mjs pins the job list)
- owner: infra-engineer
- depends: M4-T56
- implements: CLAUDE.md definition of done (`npm test` in every package)
- acceptance:
  - `.github/workflows/ci.yml` has an `admin` job like `infra` (checkout, setup-node with `admin/package-lock.json` cache, `npm ci`, licence check `node scripts/check-licences.mjs admin`, `npm run typecheck`, `npm test`, `npm run build`) and `ci-ok` needs it; `scripts/check-workflows.mjs` and its tests are updated for the new job (pinned action SHAs, timeout, read-only token); `scripts/licence-policy.json` or the default project list covers `admin`.

---

## M1 Personal log, backend

Goal: a signed-in user can store and read their own shelf, brews and recipes through the API, in the dev account.

---

## M2 Personal log, iOS

Goal: scan, shelf, brew, rate and personal statistics work offline and sync.

Scope: Sign in with Apple, barcode scanner, Open Food Facts lookup, pick-list bean entry with label photo, shelf, brew form per method, timer, rating screen, recipes and one-tap repeat, local store and sync outbox, personal statistics, CSV export, account deletion, onboarding with consent, accessibility pass.

Planning notes (planned 2026-11-25):

- **Order.** Contract and backend first (M2-T2 to M2-T5), then CI (M2-T6), then iOS. The iOS tasks follow the vertical slice sign in (T11), scan and lookup (T13, T14), store and sync (T15 to T17), shelf (T18), brew (T19), rate (T20). Everything else builds on that slice.
- **Backend gaps.** The only contract and backend change M2 needs is D13 (M2-T2 to M2-T5). The app needs no review-queue listing route: the review queue belongs to the operator (D3, M5 CLI), and the app reads its own unverified beans with `GET /beans/{bean_id}`, which carries `verified`. Paging already exists on `/shelf`, `/brews` and `/recipes` (`cursor`, `limit` up to 100), and that is enough for a full pull. Possible additions are listed in the M2 plan report and are not in this backlog.
- **Mac verification.** The CI job `ios` (macos-15, Xcode 16.4, iOS Simulator, signing off) builds the `Cupmark` scheme and runs its tests: `CupmarkTests`, plus `CupmarkUITests` from M2-T33. On a pull request it runs only when a path under `ios/`, `contracts/vocabulary/` or `contracts/i18n/` changes, or `scripts/generate-ios-vocabulary.mjs`, `scripts/check-ios-strings.mjs` or `ci.yml`. From M2-T6 on, `contracts/openapi.yaml` and `scripts/generate-ios-api.mjs` trigger it as well. Every iOS task below proves its acceptance with tests in that scheme, so it can end `done` when `ci-ok` passes with `ios` = success. The exceptions are the parts no simulator can check: the real sign-in (M2-T11), Xcode Cloud and TestFlight (M2-T12), the camera scanner (M2-T13), camera capture (M2-T23) and the real S3 upload (M2-T24). Those tasks end `needs-mac-verification` until the owner's checks in M2-T12 or M2-T34 pass.
- **ADRs due in M2.** They are taken by the lead under ADR 0014 and none of them adds cloud cost: the local-only log (T1), D13 (T2), the Swift API generator (T7), the build stage (T9), Xcode Cloud (T12), the sync rules (T16), the personal statistics set (T28), and deletion when the token cannot be refreshed (T31).

### M2-T85 Long press makes the bag the default
- status: superseded (2026-12-04: the long press was replaced by the tap menu of M2-T123)
- owner: ios-engineer
- depends: M2-T78
- implements: owner request 2026-11-30 (the drag of the bags did not work on the device: a long press makes the bag the default instead)
- acceptance:
  - The drag gesture, `BagReorder` and `BagReorderTests` are removed; a long press (0.5 s) on a bag tile that is not first calls `onMakeDefault`, which `ShelfModel.makeDefault` writes through `moveShelfEntry(_:to: 0)` (same `MoveOutcome`; first bag and unknown id: `nothingToMove`); the bag gets the star, moves first and a haptic is given. On the first bag a long press does nothing.
  - The tile is a `Button` (same label, identifiers, hint, 44 pt) that opens the bag through `onOpen` (the root path); the tile's `BagTileButtonStyle` (a `PrimitiveButtonStyle`) tells a tap from a long press itself, so a long press never opens the bag; the carousel does not swipe (owner decision 2026-11-30: the tiles are a row clipped to the scene and moved by an offset, the arrows page it, VoiceOver users page with the arrows, the page dots and the actions; HomeScreenUITests pages with the next arrow); the arrows and the dots work in pages (tilesPerPage = tiles that fit, from `HomeSceneLayout`; pageCount, selectedPage, `select(page:)` in `HomeCarouselModel`; one page shows neither arrows nor dots; UI tests launch with `-CupmarkTilesPerPage 2` so the two seeded bags still page; Add Brew keeps the default bag on page 1 and the first bag of the page elsewhere; unit tests in `HomeCarouselModelTests`); "Move up", "Move down" and "Make default bag" (en and de) are accessibility actions.
  - Tests: `ShelfOrderTests` (makeDefault), UI test `BagOrderUITests` (long press makes the second bag first without opening it, a tap opens), the guard test in `ios-scripts.test.mjs`, ADR 0041 note.
  - Device check: long press a tile, it gets the star and moves first; a swipe on the carousel does nothing, the arrows page it; a tap still opens the bag; a long press held a long time and released does not open the bag; swipe through the tiles with VoiceOver and confirm the page follows (tiles of another page are hidden, use the page dots and the arrows); check once with the Right-to-Left pseudolanguage that the page offset moves the right way (the manual flip may double); tap and long press on iOS 26 (CI covers iOS 18.6 only); VoiceOver: swipe through the bag tiles; the reading order must be left to right (the UI tests found the accessibility order of the tiles reversed on iOS 18.6; if it is reversed on the phone, fix it with accessibilitySortPriority and a containing element or by dropping the zIndex and drawing the shadows in a separate row).

### M2-T94 Full regression in its own workflow (the owner's idea of 2026-12-01)
- status: removed (owner, 2026-12-04: the UI tests left CI with ADR 0056)
- owner: infra-engineer (CI only)
- depends: M2-T93
- implements: CI duration assessment of 2026-12-01, step 2: the full UI suite and `ios-newest` move into a separate workflow that runs on every push to `main` with one fixed concurrency group (coalesced, nobody waits for it), nightly at 03:23 UTC and on demand (`workflow_dispatch`); `ci.yml` skips the `ios` job on pushes to `main`. A failure points at 1 to 3 commits within about 50 minutes (a pure nightly leaves about 15 candidates). Schedules run only on the default branch, can be delayed and stop after 60 days of repository inactivity.
- acceptance:
  - The owner has decided that pushes to `main` run only the light subset and the full suite runs coalesced and nightly. The new workflow reports failures as in M2-T93. About five guard tests in `scripts/check-workflows.test.mjs` change with it. Measure after it: the dev deploy starts about 22 minutes sooner; the cycle time of the next 10 app merges.

### M2-T95 Shard the pull request iOS job (an experiment)
- status: removed (owner, 2026-12-04: it sped up UI tests that no longer run on CI, ADR 0056)
- owner: infra-engineer (CI only)
- depends: M2-T94
- implements: CI duration assessment of 2026-12-01, step 3: split the PR `ios` job into a build-for-testing job, a unit job and two UI shards on separate runners (each runner stays serial with one simulator, unlike the reverted M2-T62), about 13 to 14 minutes instead of about 23 (an estimate; one trial run settles the fixed cost of a shard). Optional later: three shards that run the full suite on every PR (the skip list goes), and a unit-only tier for PRs that change only generated code and unit tests.
- acceptance:
  - The owner approves more than one macOS job per run. One trial run measures the real time and the stall rate with overlapping jobs; the plan is kept only if the PR cycle drops by at least 5 minutes with no rise in stalls.

### M2-T100 Shelf scene: the scan-bag tile further left so four bags fit
- status: superseded (2026-12-04: the shelf layout was replaced by M2-T107)
- owner: ios-engineer
- depends: none
- implements: owner request of 2026-12-01 (screenshot of the title screen on an iPhone with a 750 pt wide screen): "move the scan bag tile more to the left so that 4 bags fit onto the shelf".
- acceptance:
  - The scan tile on the shelf scene sits further left (its left edge at the shelf's left edge or the smallest margin that keeps the shelf scene's look), so that on the 4.7 inch class (375 pt) and larger iPhones the first page shows the scan tile and four whole bags without the fourth being cut off; the bags keep their size and spacing. The page arrows and dots, the page count and the bag order logic (M2-T85) stay as they are (the first page holds four bags, adjust the paging constants if the page size is derived from the layout); smaller widths may show fewer bags but never a cut-off bag.
  - A test pins the geometry (the tile's left edge and that four bag frames fit inside the shelf at 375 pt and at the widest phone), and the existing title-screen UI tests still pass (identifiers unchanged).
- Done note (2026-12-01): `Scene.endInset` 110 -> 55 art pixels (ios/Cupmark/Theme/ThemeArt.swift), so the first tile (the scan tile) starts at about 16 pt on a 343 pt row instead of 31 pt. Bag size (250) and gap (30) unchanged. Geometry: scan tile plus four bags cannot fit a 1200 px shelf without shrinking bags (5 x 250 + 4 x 30 = 1370 px); "four bags" is read as the four tiles of a page (scan tile and three bags, `tilesPerPage` = 4 at every width, formula unchanged), which now end 55 px before the shelf's right end instead of flush with it. New pure `HomeSceneLayout.tileFrame(index:)` and `testTheFirstPageTilesLieWholeInsideTheShelf` pin it at 343, 375, 393 and 430 pt; the old margin assertion is updated. Arrows, dots, page count and bag order untouched; identifiers unchanged. Unverified: not compiled (Linux); needs the macOS CI run and an owner look. Open point (lead, 2026-12-01): the owner's screenshot shows the scan tile and four bags with the fourth cut by a few pixels, and the bags there measure about 120 px at about 118 px spacing, which the code's numbers (142 px, 159 px) do not explain; this change moves every tile about 16 pt left, which should make that fourth bag whole if the screenshot is right. Device check: the fourth bag on the first page is whole and nothing is flush at the shelf's right end; if it is still cut, send a screenshot and the build, and the engineer logs the `home-bag-tile` frames at 375 pt (a UI test or debug dump) before changing any size.

### M2-T96 Bag screen: characteristics below the bean picker, editable while brews exist
- status: superseded by ADR 0052 and M2-T102 to T104 (the layout half is in M2-T101)
- owner: ios-engineer
- depends: none
- implements: owner feedback of 2026-12-01 (device check of the reference values): "on the package screen, i want the characteristics below the bean picker, not above; i want to be able to edit the bean characteristics even if there are brews".
- acceptance:
  - On the bag screen (`ShelfEntryEditorScreen`) the bean characteristics (species, origin, process, roast level, and the reference card) come below the bean picker, not above it.
  - The characteristics stay editable while brews reference the entry. Only the bean change and the removal stay locked (D14, ADR 0012); the lock reason text says so. First read how the attributes are stored and synced (on the bean or on the entry, which write and outbox operation carries a change, and what the server does with an attribute change on a bean other users also have): if editing them with brews needs a store, sync or contract change, stop and raise it (CLAUDE.md: such a task stands alone and the lead decides).
  - Tests: the model allows an attribute edit with `brewCount` > 0 and still refuses the bean change and the delete; a UI test finds the characteristics after the picker.
- **Finding (2026-12-01, read-only investigation, nothing implemented): editing the characteristics needs a contract and store change, so this task must stand alone and the lead decides.**
  - Where they live: on the bean, not on the shelf entry. `StoredBean` holds `pickedAttributeIDs` and `operatorAttributeIDs` (`ios/Cupmark/Store/StoredValues.swift`); the contract's `Bean` has `picked_attributes` and `operator_attributes` (`contracts/openapi.yaml`). A bean is a catalogue entry shared by every user who has the same barcode; the bag (`ShelfEntry`) only points at it by `bean_id`. The bag screen reads them through `ShelfBeanSummary.attributes` and shows them read-only (`beanSection`); the picks can be written only once, when the bean is created (`POST /beans`, sync operation `(.bean, .create)`, or described offline, M2-T25).
  - Write and outbox operation: none exists for changing them. `SyncEngine` knows only `bean.create`, `bean.lookUp`, `bean.awaitConfirmation` and `bean.awaitDescription`; the contract has `GET /beans/{id}` and `POST /beans`, no `PUT` or `PATCH` on a bean. The only bean change a bag can make is pointing at another bean (`entry.bean = chosen`, `PUT /shelf/{id}` with a new `bean_id`).
  - What blocks it with brews: the attributes do not. D14 (ADR 0012) locks only the `bean_id` change and the delete while `brewCount` > 0 (`ShelfEntryEditorModel.lockReason`, 409 from the server). Attributes are simply not editable at any time today, with or without brews.
  - Needed: yes, a contract change and a store and sync change. Options for the lead: (a) a per-user override of the five attributes on the shelf entry (new optional field group on `ShelfEntryInput`, new stored fields, replaced by the existing `PUT /shelf/{id}`; no effect on other users; the aggregator would have to decide whether it reads the bean's or the override, ADR 0012 and M3); (b) a `PUT /beans/{id}/picked_attributes` that changes the shared bean (every user of the barcode sees the change; needs an abuse rule, a conflict rule between users and the operator's values, and a re-aggregation story). Option (a) fits the "my bag" wording and the aggregates; it still needs an ADR. The layout part (characteristics below the bean picker) needs no contract change and can be done first.

---

## M3 Aggregation

Goal: community aggregates per bean and per method, and the rankings, are rebuilt every night from the source of truth, so they converge on create, edit, delete, consent change and account deletion with no incremental bookkeeping. A failed run changes nothing.

Scope: contract for plausibility reason ids and histogram buckets; ADR; one pure rebuild core (consent filter, plausibility rules, daily one-vote weights with a cap of 10, exact integer sums, distinct raters, rankings); the nightly job handler and its persistence; the single read path with the 5-rater threshold; infra for the schedule, permissions, timeout and memory; a replay/load test; post-deploy checks; the owner's dev deploy; the weekly export to S3; docs updates.

Planning notes (re-planned 2026-11-26 around the owner-approved redesign; this replaces the stream-based incremental aggregator):

- **Owner decisions (2026-11-26).**
  1. Nightly Scan: one scheduled job Scans the table and rebuilds all aggregates from scratch. The Scan reads the whole table anyway, so the rebuild adds compute, not read cost.
  2. Withdrawal removes contributions: withdrawing consent costs one profile write and takes effect at the next successful nightly run (up to about a day). It removes the user's ratings from the community numbers only; the personal log is untouched. Re-consent counts all the user's rated brews again from the next run. Account deletion, brew deletion and edits converge on their own because the rebuild starts from current data.
  3. Daily one-vote weights: every cup counts. A user's plausible cups of one bean on one UTC day share one vote, each cup weighing 1/n. Distinct raters count users, never weights.
  4. Cap 10: at most 10 cups of one bean per user per UTC day count; the excess is ignored.
- **Removed from the plan** (superseded by the nightly rebuild): the DynamoDB stream mapping and aggregator Lambda trigger, day-slot items, rater-marker maintenance (`RATER#` items), difference-apply logic, the consent-change handling task (M3-T18) and the live-consent read mechanism. The table's stream stays enabled (M1-T1 pins it; unread, it costs nothing). Whether to switch it off is a Proposed addition for the owner, not part of this milestone.
- **What is built today (read before planning).** Not present in `backend/` or `infra/`: any scheduled Lambda, any `Scan` in production code (the only `ScanCommand` is in a test), any Scheduler schedule (the weekly export is not built either; `infra/src/guards.ts` only allows the resource types). Present: key builders `aggregateAllKey`, `aggregateMethodKey`, `raterMarkerKey` and `rankingKey` in `backend/src/repository/keys.ts` (unused); the profile item `USER#<id>`/`PROFILE` with `consent.contribute_to_aggregates` under `values`; brew items carrying their shelf entry and bean (ADR 0012); the boundary policy `scripts/aws/cupmark-boundary-policy.json`, which allows `dynamodb:Query`, `GetItem`, writes and `ExportTableToPointInTime`, but not `dynamodb:Scan`. So "the scheduled job that already Scans" is new in this milestone; the owner's cost acceptance still holds.
- **Weights, exactly.** Scores are integer half-points (1 to 10 in half steps: 2 to 20). A cup that counts with n cups in its group has weight `L / n`, with `L = lcm(1..10) = 2520` as the fixed common denominator, so every weight is an integer and every sum is an exact integer. Bound: one cup contributes at most 20 x 2520 = 50,400 per criterion; with at most 10 counted cups per user-bean-day, 200 users and a history of 20,000 brews the sums stay far below 2^53, and the code asserts the bound (`Number.isSafeInteger`) and fails the run rather than lose precision. The mean is `sum / (L x votes)`, computed only on read. Groups: bean-level aggregates group by (user, bean, UTC day) with n = that user's counted cups of that bean that day; method-level aggregates group by (user, bean, method, day) with n = counted cups of that bean and method that day. A day's vote is 1 per group (L in total), so a user cannot move a bean's mean more than one vote per day.
- **Plausibility rules, fixed order.** A brew is judged by the first rule that rejects it: not consented; unrated; brewed in the future; brewed before the roast date; burst; bag dose over the bag weight; straight-lining; over the daily cap. The proposed starting bounds, all in one config constant set (M3-T3) and tuned by the owner from the per-reason counts: future = more than 5 minutes after the run time (clock skew); before roast = brew UTC day earlier than the shelf entry's roast date; burst = more than 5 brews of one user within any 60 seconds (the earliest 5 count); bag dose = the running dose of one shelf entry's brews, oldest first, may not exceed the bag weight (from the shelf entry's bag size) x 1.10; straight-lining = a user with at least 10 rated brews whose eight scores are all one and the same value in every brew (all of that user's brews are rejected); cap = the first 10 cups of a user-bean-day by `brewedAt`, then brew id. A rejected brew is left out of the numbers and is never deleted, edited or flagged on the user's item. There is no human review queue.
- **Staleness.** Community numbers are up to about a day old. Own-log numbers are unaffected.
- **Scale trigger.** One Lambda invocation does the whole scan. When a run needs more than half of its timeout on the real table, a new ADR splits the scan into parallel segments (`Segment`/`TotalSegments`) with a merge step. M3-T10 measures the margin and M3-T8 logs the run's duration so the owner can see it coming.
- **Order.** ADR and contract first (T1, T2), then the pure core (T3 to T6), persistence and handler (T7, T8), infra (T9), load test (T10), the weekly export (T11), docs (T12), post-deploy checks (T13), then the human steps (T14, T15). The critical path is T1, T2, T3, T4, T5, T6, T7, T8, T9, T14, T13, T15. T10, T11 and T12 run beside it.
- **M4 reads, M3 never serves.** No route returns aggregates in M3. The one read function (T7) exists so M4's paid routes have exactly one path to aggregate keys.

- follow-up found by the reviewer (not in this task): the carousel arrows (`ios/Cupmark/Home/HomeCarouselView.swift` ~279-290) draw a fixed `Theme.textPrimary` while the button can be `.disabled(!isEnabled)`, so a disabled arrow does not dim (since #149). Fix it with the next change to the title screen.
- **Moved (owner told 2026-12-02):** the bullet "If the barcode lookup returned a product that is not coffee, say so on the confirm screen" is not met here: the notice and its two actions are built (`LookupModel.looksLikeCoffee`, `OpenFoodFactsViews.swift`) but nothing sets the flag, because the contract's `OpenFoodFactsProduct` has no field for it and the app does not guess from the untrusted name. It is now task M2-T111. The orange-juice case itself is fixed by "Remove this bag" and "Choose a different bean".

### M2-T126 Ratings in beans (1 to 5) instead of 1 to 10 sliders
- status: todo (umbrella, split 2026-12-03 into M2-T132 to M2-T142; never taken by itself, set to done when they are)
- owner: contract-keeper first, then backend-engineer, infra-engineer, ios-engineer (per sub-task)
- depends: M2-T123, M2-T132, M2-T133, M2-T134, M2-T135, M2-T136, M2-T137, M2-T138, M2-T139, M2-T140, M2-T141, M2-T142
- implements: owner request, 2026-12-03; ADR 0057.
- acceptance:
  - As in `docs/design/bean-rating-proposal.md` (ADR 0057): vocabulary v6, no published version edited, no stored rating rewritten, 5-rater rule unchanged, indicators and reference converted.
- plan:
  - Queue order: after M2-T127 (the sub-tasks stand below M2-T131). Critical path: T132, T133, T134, T135, T136, T140, T141, T142; T137 then T138 and T139 can be built beside the backend and must also be done before T140.
  - Batches: T132, T135, T136, T137 and T140 each stand alone (contract, deploy, store and sync, the switch). T133 with T134 may share one pull request, and so may T138 with T139.
  - Two gates. (1) From the merge of T132 until T134 is merged, nothing is deployed from `main` to dev: the API would accept v6 and the old rebuild would read a v6 score as a score of 10. (2) From the dev deploy (T136) until T140 is merged, no build is given to the owner or TestFlight as correct on community numbers: a build that bundles v5 shows the new means as "of 10".
  - Compatibility with older app builds (accepted by ADR 0057, TestFlight only): they show community means on the wrong scale; a v6 rating synced from another device shows as, for example, "4 of 10" and enters their own averages; they cannot edit it. Every device of a tester is updated together. Once v6 ratings exist, the backend cannot be rolled back to a version before T134.
  - Not changed: intensities, buy again, flavour notes, grind coarseness, the feedback satisfaction score, the 5-rater threshold, rankings' format, cloud resources and cost.

### M2-T142 Bean ratings: the owner's check on the phone
- status: todo
- needs: human (the owner installs the build on the phone and checks it)
- owner: ios-engineer (prepares the build and the GitHub `human` issue)
- depends: M2-T140, M2-T141
- implements: M2-T126; CLAUDE.md, Owner action items.
- acceptance:
  - A GitHub issue with label `human` links M2-T126 and the pull requests and has a checklist: tap, second tap for the half, drag, scrolling over the rows; VoiceOver on one criterion; an old rating shows halved and stays unchanged until saved; averages, brew list and title screen score; community and reference lines; update every device before rating.
  - A UI test cannot stand in for the gestures: the task is done only when the owner has confirmed them, with the phone's iOS version in the task note.

### M3-T15 Owner checks the first dev runs and tunes thresholds
- status: todo (owner: after the first dev runs)
- owner: human
- needs: human (the owner runs `scripts/smoke/post-deploy-checks.sh dev --dry-run-job`, reads the per-reason counts and the share of the timeout used, and decides whether to change a bound in `backend/src/aggregation/config.ts`)
- depends: M3-T13, M3-T14
- implements: ADR 0035 (thresholds are tuned from the counts; no review queue)
- acceptance:
  - A dry run on dev completes and logs every reason id; the share of the timeout used is recorded in the task.
  - After the first real scheduled run, the aggregate items exist for beans with data and no bean with fewer than 5 raters is readable through `readAggregate`.
  - A threshold change, if any, is a separate pull request through `backend-engineer` with its tests updated.
  - When the flag is on (or temporarily on dev, if the owner wants to verify early, then turned off again), the owner triggers a test failure once on dev and confirms the alert mail arrives: invoke the function with a payload that makes the handler throw (a test-only event the handler of M3-T8 rejects, if the owner wants the real error path), or put the alarm in ALARM with `aws cloudwatch set-alarm-state --alarm-name cupmark-dev-<errors-alarm> --state-value ALARM --state-reason test` (the alarm returns to `OK` by itself at its next evaluation). The result is recorded in the task.

### M3-T16 Removed: stream aggregator, rater markers, difference-apply
- status: removed (superseded by the nightly rebuild, 2026-11-26)
- reason: the DynamoDB stream mapping and aggregator Lambda trigger, day-slot items, rater-marker maintenance and difference-apply logic are replaced by the nightly rebuild (M3-T5, M3-T7, M3-T8). Nothing is built for them; the earlier plan's ids for these tasks were not in this branch's backlog and are not reused.

### M3-T18 Removed: consent-change handling
- status: removed (superseded by the nightly rebuild, 2026-11-26)
- reason: withdrawal and re-consent are one profile write that the next successful nightly run applies; there is no consent-change task, no subtraction, no per-user recompute and no live-consent read.

## M4 Paid tier

Admin chain (owner, 2026-12-09, "start going out and scan coffees"): the admin hosting and page (M4-T39, M4-T56, M4-T40) are moved up as the first half of the phone-first shop capture path; the order, batches and owner approvals are in the "Queue order" block at the top of M11.

Goal: subscribers see Explore; free users see the give-to-get teaser. Planned 2026-11-30 into M4-T1 to M4-T42 below (the owner's cost decisions come first); the first free tasks are T1 to T9.

### Decisions for the owner (M4 planning, 2026-11-30)

**Answered by the owner on 2026-12-01:** (1) S3 + CloudFront on the default domain; (2) a separate Cognito operator pool, one user, TOTP; (3) audit records in the existing table, kept 24 months, feedback 12 months; (4) rules-only validation first, no model for now (T41's model step is not approved); (5) the community, rankings, subscription and notification routes go into the existing API, pay per request (deploys still need the owner's approval); (6) prices 19.99 / 2.99 (ADR 0039, as ADR 0046; superseded on 2026-12-08 by ADR 0077: 29.99 / 3.99); (7) the app-side 30-day trial only, no App Store introductory offer; (8) the anonymous counters and the batcher now, the placement shelf after launch (not in M4). The text of each item below is kept as asked.

Each item likely adds cloud cost or touches a real account, so it is the owner's (CLAUDE.md, "Stop and ask the human"). Estimates are the planner's reasoning at the sizes of docs/06 (hundreds of users), not measured; every figure is an ESTIMATE until the first dev bill. None of these is a fixed monthly fee (invariant 5). The tasks that depend on an answer are marked `blocked` and say which item they wait for. Everything not listed here is free and can be built now.

1. **Admin page hosting.** Recommendation: a static page in a private S3 bucket behind CloudFront with origin access control, on the CloudFront default domain (no Route 53 zone, no custom domain), all resources `cupmark-` prefixed and tagged. Pay per use. Cost: about 0 to 1 EUR a month at one operator (S3 storage in cents, CloudFront within its free monthly allowance). Alternative: serve the page from the API Gateway the app already uses (no extra service, slightly mixes the operator page with the public API). Decides: M4-T33, T38, T39, T40.
2. **Operator login.** Recommendation: a second Cognito user pool `cupmark-<stage>-operator` with exactly one operator user, TOTP multi-factor (no SMS, which costs per message), sign-in separate from the app's users. Cost: 0 EUR at one user (inside the Cognito free allowance; to be checked against the current Cognito price table). Alternative: a group in the app's pool (no new pool, weaker separation). Decides: T33, T38.
3. **Audit store and retention.** Recommendation: audit records and counters as items in the existing on-demand table, audit retention 24 months with a TTL attribute, feedback retention 12 months (ADR 0043 default). Cost: a few cents a month of on-demand writes and storage. Decides: T33, T35, T15.
4. **A small model for bean validation (on demand).** Recommendation: build rules-only validation first (free, deterministic, listed on the admin page) and make the model a later, optional step (T41) that only proposes decisions, runs only when the owner presses a button, and has a per-run item cap. If wanted: a small Claude model on Amazon Bedrock, region eu-central-1 or an EU-only inference profile (invariant 6: the owner confirms an EU profile counts as "no data leaves the EU"), no third-party SDK (the AWS SDK call, invariant 7). Cost: per token only, roughly 1 to 5 EUR for a run over a thousand beans at a small-model price; model access in the AWS console is an owner action. Decides: T41 only; T33 to T40 do not need it.
5. **New aggregate read routes and the notification route.** Recommendation: add them to the existing API (Lambda and API Gateway, pay per request; no provisioned concurrency, no WAF, no NAT). Cost: reads at DynamoDB on-demand prices, cents a month at launch scale; the full estimate is re-run in T17's note against docs/06. Decides: T17, T31 (the deploy).
6. **Prices.** ADR 0039 (owner, 2026-11-29): 19.99 EUR a year and 2.99 EUR a month. docs/08 suggests 29.99 and 3.99. Recommendation: keep ADR 0039 for the launch build (changing a price later is possible in App Store Connect; the code reads no price). No cloud cost; confirm so T30 creates the right products. Decides: T30.
7. **Trial overlap.** ADR 0039's app-side 30-day trial is recommended unchanged (no App Store introductory offer, so no card is asked). Free to build. Confirm only that you do not want the introductory offer as well.
8. **Placements and counters.** Recommendation: build the anonymous counters and the batcher now (cents a month), and plan the placement shelf itself after launch, as docs/08 sequences it ("after at least one region has enough ratings"). Decides: whether a placement shelf belongs in M4 at all (see "Proposed additions").

Total new run cost expected after M4 at launch scale: about 1 to 3 EUR a month (admin hosting, audit and counter writes, extra reads), plus 1 to 5 EUR a run if the optional model is chosen. A subscriber nets about 1.19 EUR a month at 19.99 a year [docs/08, ESTIMATE]; at the price of ADR 0077 (29.99 a year) about 1.79 EUR (docs/06, "Break-even").

Pull-request batches (at most 3 per PR, contract, store and sync tasks alone): {T1, T4}; {T2}; {T3}; {T5}; {T6, T7}; {T8, T9}; {T10}; {T11, T12}; {T13}; {T14, T15}; {T16, T17}; {T18}; {T19}; {T20}; {T21}; {T22}; {T23, T24}; {T25, T26}; {T27, T28}; {T29}; the human tasks T30 to T32 are not PRs; admin tasks T33 onwards each in their own PR, T35 to T37 may share one.

Plan to follow (owner, 2026-11-27): [docs/08-monetization-strategy.md](../docs/08-monetization-strategy.md). When M4 is planned, the planner reads it first and turns its recommendation into tasks. Before any price, tier or revenue line is built: check the claims marked REPORTED, ESTIMATE or ASSUMPTION, record each decision as an ADR (cost-adding ones go to the owner, ADR 0014), and keep the invariants (StoreKit 2 only, no analytics or ad SDKs, aggregates only with 5 raters, no fixed monthly AWS fee). Open owner-side items from the document: price points (it suggests 29.99 a year and 3.99 a month; docs/03 and issue #39 have 19.99 and 2.99; decided 2026-12-08 as 29.99 and 3.99, ADR 0077), legal and tax checks.

Owner requests for M4 (2026-11-27), both show the community's numbers to someone who has not rated the bean yet, to know what to expect:
1. **Bag screen** (the "Packung" screen reached by tapping a bag on the shelf): the community markers on the rating sliders (the second marker of M2-T48) and the community averages are shown there **before the user has rated or brewed anything**, not only after. The M2-T48 rule "shown after the user has set their own score, so it does not anchor the rating" needs a decision for the rating form itself (the owner's wish is for the bag screen; whether the rating form keeps the after-own-score rule is open).
2. **Confirm-a-bag screen** (the screen where the user confirms a looked-up or described bean before it goes on the shelf): show the bean's community rating there (overall mean and the number of raters, per the 5-rater rule).
Both read only what `readAggregate` already serves (rounded means and spreads, at least 5 distinct raters per part, up to about a day old); a bean with fewer than 5 raters shows "not enough ratings yet", never a number. Open decisions for M4 planning, taken with docs/08-monetization-strategy.md: (a) are these free or paid? The current M4 scope has free users see the community overall only for beans they rated; showing it before rating is the strongest "what to expect" feature and may be the better paid hook, or the better free hook for the give-to-get loop; (b) does an unverified bean get community numbers (a user-added bean has no operator check); (c) the confirm screen runs before the bean exists on the shelf, so it needs the aggregate read by bean id (a paid or free route, as decided in (a)).

Owner request for M4 (2026-11-29): **roasters and coffee shops near the user, from OpenStreetMap, until the operator's curated roaster catalogue exists.** Roasters within 50 km, coffee shops within 1 km, shown to the user; the user is asked for the location permission. Status: needs the owner's choice among the options below (it changes the privacy policy, the App Privacy answers and the privacy manifest, ADR 0039 and the placements section of docs/08, and it sends a place to a third party). Not built before an ADR.
- **What collides:** the app has never used location (privacy text, companion page); a user's position sent to a third party service (invariant 7 forbids third-party SDKs that send data; an HTTP query is not an SDK, but it is data to a third party and needs the owner's explicit yes); OpenStreetMap is ODbL (attribution, share-alike on a derived database, like Open Food Facts, D5); the public Overpass and Nominatim servers have fair-use limits and are not meant for an app's every user request; place names from OSM are strings that no user typed (response-only display data, like the Open Food Facts name, ADR 0005: allowed, never stored as a user's own string).
- **Options (lead recommends B):**
  - A. The app asks Overpass directly. No backend, no cost, but the user's IP and position go straight to a third party and the public server's limits apply to every user. Not recommended.
  - B. A backend function `cupmark-<stage>-places` (Lambda, pay per use) takes a rounded position (numbers, about 500 m cells computed on the device so the exact position never leaves the phone) and a kind (roaster or coffee shop, a vocabulary id), asks Overpass in Germany (EU) and caches the answer per cell in the existing table with a TTL (a week), so many users share one query. No position is logged or stored beyond the cell key; the response is names, kind and a coordinate, display only; ODbL attribution on the screen. Cost: a few cents a month at the sizes of docs/06, no fixed fee; the public server's fair use is respected by the cache; if it ever is not enough, a self-hosted extract is an ADR with a cost estimate (invariant 5).
  - C. Apple's MapKit (a first-party framework, `MKLocalSearch` with point-of-interest categories): no backend, no cost, no ODbL, the position goes to Apple as for every map app, but it is not OpenStreetMap and the results are Apple's.
- **Both radii are settings (owner, 2026-11-29):** Settings has two pick lists, the roaster radius (default 50 km) and the coffee shop radius (default 1 km). No typed number (invariant 1): closed lists of ids in the vocabulary (a new published vocabulary version, never an edit of one; contract-keeper first), for example roasters 10, 25, 50, 100 km and coffee shops 250 m, 500 m, 1, 2 km; the choice is stored on the device and is a request parameter only as a vocabulary id. The largest values are the cap of the query size and the cache cell design in option B, so they are limited on purpose; the owner can ask for more steps.
- **Always:** the permission "when in use" only, asked when the user opens the nearby screen (never at launch); no background location; the screen works with the permission denied (an explanation, no nagging); the privacy policy, the App Privacy answers and the privacy manifest say what is collected; a coffee shop within 1 km and a roaster within 50 km as the owner asked; the list never affects a rating or a ranking and is not a placement (docs/08) unless the owner decides so.
- **Decisions:** all taken: option C, free tier, radii in Settings. Nothing is sent to a Cupmark server.
- **Owner decision, updated (2026-11-29, later): option C (MapKit); the nearby list is part of the FREE tier** (it costs nothing: no backend, no data of ours). This replaces the earlier "paid, with the first month free" in this entry: points (4) and (5) below no longer apply (no paywall, no entitlement, no dependency on M4), so it can be built now as task M2-T73. Earlier text, kept for the limits:  Consequences and limits found by the lead: (1) no backend, no cloud cost, no OSM licence terms, no position leaves the phone for a Cupmark server; the App Privacy answers stay "location not collected" if the position is used only on the device for the search (the lawyer and the manifest check confirm); `NSLocationWhenInUseUsageDescription` is a required string in the Info.plist. (2) MapKit has a cafe category (`MKPointOfInterestCategory.cafe`) but no roaster category: roasters need a natural-language search ("coffee roaster", a fixed app-side phrase per language, not typed by the user) and its quality in a 50 km region must be tried on a device before the task is accepted; a search returns a limited number of results (about 25) and Apple may throttle an app; so a 50 km list can be thin and the radius setting may reach less than promised. (3) Apple's terms limit storing map data: results are shown, never stored or cached, and never sent to the Cupmark backend (so no place is ever in the API: invariant 1). (4) The paywall is enforced on the device only, because the data comes from Apple: the entitlement (subscribed, or the first-month trial from the backend, ADR 0039) is read from StoreKit and the account; a determined user could bypass it, which is accepted for a list of public places. (5) It can only ship together with the paid tier (M4: StoreKit, the trial); it is built after M4's entitlement exists, not before. (6) UI tests cannot use a real position: the search and the location are behind a protocol with a fixed fake in tests; the owner's device check judges the real results.

Note, to explore at M4 planning (owner, 2026-11-27): agent-driven ways to engage (1) the places where potential users meet (coffee communities, forums, social groups, events, home-brewing and specialty-coffee spaces) and (2) roasters (the supply side of the bean catalogue and a possible revenue line). Explore means a research task first, not a build: what agents could do, which channels exist, what is allowed by each platform's rules and by the invariants (no third-party SDKs, no data leaves the EU, nothing posted or sent in the owner's name without the owner's approval), and what it would cost. The result is a short document and, if worthwhile, tasks.

Scope: StoreKit 2 purchase and restore, transaction verification, App Store Server Notifications route, entitlement on the profile, paid API routes, Explore screens (bean page, method breakdown, top recipes, rankings), paywall; the community mean and number of raters per dimension appear next to the user's own averages on the shelf entry screen of M2-T44, labelled as the bean's community numbers and as a second marker on the rating sliders of M2-T48 (shown after the user has set their own score, so it does not anchor the rating) (free users see the community overall only for beans they rated, the rest is paid); the privacy manifest gains a purchase-history entry when StoreKit 2 lands (from the review of #84).

Owner request for M4 (2026-11-30): **an admin interface to manage and administer the service**, a small web page, with most of the work automated and every automated step visible.
- **Scope (owner: all of it):** (1) placements (premium local roasters and shops, affiliate popular roasts; docs/08, ADR 0039); (2) subscriptions and trials (entitlements, trial status, refunds, App Store state); (3) users and data requests (account lookup, deletion and export requests, consent withdrawal); (4) aggregates and moderation (plausibility thresholds, hidden or blocked beans, nightly rebuild status and health).
- **Automation first:** most user requests (deletion, export, consent withdrawal) are handled automatically, without a person in the loop; the page shows them, it does not gate them. The validation of beans (and similar checks) is done by a small AI model that the owner can start on demand (not running all the time), with its decisions listed on the page.
- **Transparency (owner):** every automated process leaves an audit record the admin page shows: what ran, on what, the decision and the reason id, when, and which model or rule version made it; nothing is decided silently, and the owner can override a decision. The records hold ids only (invariant 1: no free text), and no user content leaves the EU.
- **Form (owner): a small web page.** Only the owner can open it (login through the existing Cognito setup or a separate operator pool, to be decided in the ADR); read operations first, writes with a confirmation and an audit record.
- **Decisions the planner and the lead must settle before building (ADR first):** hosting (S3 and CloudFront or API Gateway only, pay-per-use, every resource `cupmark-` prefixed and tagged `project=cupmark`, no new Route 53 zone, no touching DerSchweigert; the page's address is the CloudFront default domain unless the owner supplies a record); the operator login and its separation from the app's users; which small model and how it is started on demand (cost per run, an on-demand endpoint or a batch job, region eu-central-1, no third-party SDK that sends data, invariant 7); what the model may decide alone and what it only proposes; the retention of the audit records. **This adds cloud cost (hosting, the model's runs, the audit store): the owner approves the cost before anything is built or deployed** (CLAUDE.md, "Stop and ask the human").

Owner request for M4 (2026-11-30, later): **(a) monitor the clicks on affiliate and placed entries (stores, roasters, popular roasts), and (b) a way for users to give feedback and wishes in the app.** Decided in ADR 0043: (a) anonymous counters per placement id and day (shown, tapped, opened in store), one id-only batched write from the app, one line in the consent text, no third-party SDK; per-user counts only if the owner asks (opt-in, new privacy answers). (b) typed feedback is allowed as the one exception to invariant 1 (the owner: the text is not shown to other users): one screen, one write-only API field with a length limit, topic and satisfaction as pick lists, rate limit, retention (default 12 months), part of the user's export and deleted with the account, readable by the owner on the admin page. Tasks for the planner: contract (routes, vocabulary ids, the marked free-text field and its lint rule), `scripts/check-no-free-text.sh` allowing the typed-text control in the feedback file only, backend (write-only routes, rate limit, retention, export, deletion), the iOS feedback screen and placement event batching, privacy and consent texts and App Privacy answers (feedback text, linked to the account), admin page views for counters and feedback. No fixed monthly fee; on-demand writes only.

Owner request for M4 (2026-11-30, third): **private notes in the paid tier.** Users may type notes, for themselves only, on a recipe, a brew or a location; the notes are shared with no one and stay on the local machine. Decided in ADR 0044: a second exception to invariant 1 (the note editor, a `TextEditor` in `ios/Cupmark/Notes/`), notes in the local store only (a new schema version, no sync field, no API, not in the CSV export), at most 2,000 characters, one note per recipe, brew or place (a place is kept only by the identifier Apple allows to store, never its name or address); deleted by "Remove local data" and account deletion, kept on sign-out; an expired subscription keeps reading and deleting but not adding or editing; paid-tier entitlement checked on the device (M4). Tasks for the planner: the entitlement, the store model and migration with tests (stronger model), the editor and note rows on the recipe, brew and place screens, the check-script allowance for the two named files, the privacy and companion texts, deletion tests. No cloud cost, no contract change, no backend work. Confirmed by the owner (2026-11-30): "location" means a roaster or coffee shop (of the nearby list, M2-T73).

### M4-T2 Contract: entitlement and subscription routes
- status: needs-mac-verification (2026-12-01: contract 0.10.0, backend and generated Swift done and checked on Linux; the Swift generated file and `APITypesTests` need a macOS run)
- owner: contract-keeper
- depends: M4-T1
- implements: ADR 0046 (T1); docs/05-system-design.md, Subscriptions
- acceptance:
  - `contracts/openapi.yaml`: `Profile` gains a read-only `entitlement` object (`state` enum `trial`, `subscribed`, `expired`, `free`; `trial_ends_on` and `expires_on` as `date` format, optional); `PUT /profile` ignores it (a test: the request schema has no entitlement field, so a client cannot set it; invariant 3 and ADR 0046).
  - `POST /subscription/transactions` (authenticated; body: the signed transaction as one string with a `pattern` for the compact JWS form and a `maxLength`; response: the new `entitlement`). `POST /apple/notifications` (no authentication, security `[]` like `/health`; body: the signed payload with the same `pattern` and `maxLength`; 200 with an empty body). Error responses use the existing error schema; a bad signature is 400 and never echoes the input.
  - The API lint passes with no new exception: the signed strings are bounded by pattern and length, not free text; a test lists them as the only new string fields.
  - Backend and Swift types regenerate; `npm run check:generated` and the iOS generator check pass; `scripts/check-no-free-text.sh` passes.
  - Stands alone (contract).
  - Note (2026-12-01): added the 409 for an original transaction owned by another account on `POST /subscription/transactions` (ADR 0046 point 7; the bullets above omit it). Other points the bullets did not say: `PUT /profile` takes the new `ProfileInput` and `Profile` carries the optional `entitlement` (also with `subscription`: product, expiry, source, environment); the closed lists are `x-api-enum` lists in `contracts/lib/openapi.mjs`, not a vocabulary version (ADR 0049); the lint gained the notification route as a second unauthenticated route (ADR 0049), so "no new exception" holds only for free text; the routes are contract only until M4-T10 and M4-T17.

### M4-T3 Contract: community and Explore read routes
- status: needs-mac-verification (2026-12-01: contract 0.11.0, backend and generated Swift done and checked on Linux; the Swift generated file and `APITypesTests` need a macOS run)
- owner: contract-keeper
- depends: M4-T1, M4-T2
- implements: docs/04-specification.md F4 (bean page, method breakdown, rankings); ADR 0035; ADR 0046
- acceptance:
  - `GET /beans/{bean_id}/community`: per criterion the rounded mean and spread, the overall mean, the rater count, the buy-again share, the intensity means (became per-level shares, ADR 0049 addendum), the most-picked flavour notes (ids) and the per-method overall (the method breakdown); every optional part is optional in the schema because it can be withheld (below 5 raters for that part). A bean with fewer than 5 raters returns a typed "not enough ratings" body with no number.
  - `GET /rankings`: query parameters are vocabulary ids only (origin country, process, roast level, method, price band); response items hold a bean id and the overall mean, in rank order, paged by the existing cursor.
  - Numbers are decimals with `minimum` and `maximum`, never counts or sums of a criterion; a test fails if any response schema has a property named `sum`, `count`, `weighted_count` or `sum_squares` (rater count excepted by name).
  - Responses carry an `entitlement_required` error (403) for a free user, except the overall for a bean the user rated (give-to-get), which returns only the overall and the rater count.
  - Generated types updated; lint, `check-no-free-text.sh` pass. Stands alone (contract).
  - Note (2026-12-01): the typed answers need no `oneOf` (the generators reject it): `Community` is one object with a required `status` (`x-api-enum: community_status`: `ok`, `overall_only`, `not_enough_ratings`, `not_available`) and optional parts. Rater count is `raters` (5 to 10,000,000), served only with numbers. Means have no `multipleOf` (one-decimal rounding is the server's). `findAggregateCounters` in `contracts/lib/openapi.mjs` is the forbidden-name test and runs in `checkOpenApi`. The rankings page has a `status` (`ok` or `not_available`) so a stale ranking is not an empty list. 403 `entitlement_required` is a bodiless response, like every error. The routes are contract only (`CONTRACT_ONLY_PATHS`, `CONTRACT_ONLY`) until M4-T11 and M4-T12 (backend) and M4-T17 (infra).

### M4-T5 Contract: top recipes route and aggregate item shape
- status: needs-mac-verification
- owner: contract-keeper
- depends: M4-T3, M4-T4
- implements: ADR 0047 (T4); docs/04-specification.md F4 (Top recipes); `contracts/README.md` (aggregate item shapes)
- acceptance:
  - `GET /beans/{bean_id}/recipes/top?method=<id>`: ranges (low and high from bucket edges) for ratio, temperature, grind and time, each optional because each is its own part with its own rater minimum; "not enough ratings" typed body like T3.
  - `contracts/README.md` documents the new `AGG#TOP#<method>` item (ADR 0047 point 6: `run_day`, `weight_denominator`, `raters`, `histograms`, `raters_by_part.histograms`, `cut_overall`; integers only) and the bucket definitions stay in `contracts/` (invariant 2; ADR 0047 reuses `aggregation/v1/histogram_buckets.json`, so no new aggregation version); a test checks that every bucket edge is exact in binary floating point or scaled integers (ADR 0004).
  - The response has a typed `status` (`ok`, `not_enough_ratings`, `not_available`), parts with optional `low` and `high` in the bucket file's scaled integer unit (an outer edge of a set is omitted, ADR 0047 point 7), 403 `entitlement_required` for a free user with no give-to-get exception, and no property named `sum`, `count`, `weighted_count`, `sum_squares` or `cut_overall`.
  - Lint, generation checks and `check-no-free-text.sh` pass. Stands alone (contract).
- note: done on Linux (openapi 0.12.0, `x-api-enum: top_recipes_status`, `cut_overall` forbidden name, README `AGG#TOP#<method>`, backend and Swift types regenerated). Needs a Mac run: the client method `APIClient.getBeanTopRecipes(_:method:)`, its `Route` entry in `APIClientTests` and the type and decode tests in `APITypesTests` are written (on Linux, not compiled); the `ios` job compiles them first. The response carries no rater count (decided here, see contracts/README.md).

### M4-T6 Contract: vocabulary v5 (feedback topics and counter events), feedback and counter routes, free-text marker
- status: needs-mac-verification
- owner: contract-keeper
- depends: M4-T1
- implements: ADR 0043; CLAUDE.md invariant 1
- acceptance:
  - A new vocabulary version v5 is added and locked (v1 to v4 untouched): `feedback_topics` (`wish`, `problem`, `praise`, `other`), `feedback_satisfaction` (1 to 5, optional), `placement_events` (`shown`, `tapped`, `opened_in_store`); labels in en and de; the lists are in the API only as ids; `VocabularyVersion.maximum` is 5 and the backend accepts versions 1 to 5 (the deploy order note of M2-T73a applies: backend before app).
  - `POST /feedback` (authenticated, write-only): body `topic`, optional `satisfaction`, `app_version` (a pattern), and `message` with `maxLength` 1000 and the marker `x-free-text: feedback`. `POST /placement_events` (authenticated or not as ADR 0046 decides; recommendation: authenticated to allow a rate limit, the user id is not stored): a list of at most 20 items of `placement_id` (pattern) and `event` (enum). No response schema returns a message.
  - The API lint (`contracts/bin/lint-openapi.mjs`) accepts a free string only with `x-free-text: feedback` and only in that one request field; it fails if the marked field appears in any response schema, in the export schema of another user's data, or if a second field carries the marker (tests for each).
  - Must keep the `feedback_topics` and `placement_events` ids identical to `contracts/audit/v1/audit.json` (a mirror test exists), or drop them from the audit lists in `audit/v2`.
  - Generated types updated (backend and Swift); `check-no-free-text.sh` still passes (the iOS allowance is T7). Stands alone (contract).
- note: done on Linux; the Swift (generated files, the two `APIClient` methods and the test samples) first compiles on the macOS run. The route is `/placement_events`, not `/placement-events`: the lint allows only snake_case path segments (like `/label_photos`). Both requests carry the required `vocabulary_version` (every request with vocabulary values does, and the lists exist from v5), so T14 and T16 reject a version below 5 through `conformsToVocabulary`. `feedback_topics` and `placement_events` stay in `audit/v1/audit.json` as a mirror (`checkMirroredLists` plus a vocabulary test). The Xcode project bundles `v5`, and the reference recipe and taste sets are re-stamped `vocabulary_version` 5 (the app tests need them equal to the bundled version). Deploy order (M2-T73a): backend before app. `POST /feedback` answers 204 with no body. Contract 0.13.0 (minor, not breaking).

### M4-T29 Texts: privacy policy, consent, companion page, terms and the privacy manifest
- status: todo
- owner: ios-engineer (app strings, `PrivacyInfo.xcprivacy`, the consent screen) with the docs; the policy wording is the owner's lawyer's (offline work stream)
- depends: M4-T20, M4-T21, M4-T27
- implements: ADR 0043, ADR 0044, ADR 0039, ADR 0035 (withdrawal sentence); docs/08; the review of #84
- acceptance:
  - `PrivacyInfo.xcprivacy` gains the purchase-history entry for StoreKit 2 (collected: no, or linked to the account as the check of the real data flow says; the choice is recorded in the PR); a test (`scripts/check-ios-*` or a plist test) fails if an App Privacy data type is declared that the code does not use.
  - The consent text gains one line: taps on placed entries are counted anonymously; the feedback screen text and the notes sentence of T20 are present in en and de; the companion page and `docs/` list: the paid tier and its trial honestly (30 days, no card), notes (device only), feedback (collected, linked to the account, read by the operator, 12 months), counters (anonymous), and the nightly-withdrawal sentence of M3.
  - A draft list of the App Privacy answers is added to `docs/` for the owner to enter in App Store Connect (T30); no claim in the draft that code does not support.
  - The terms and privacy URLs used by the paywall (T22) are settings values; the pages are the owner's.
  - Mac: the `ios` job for the manifest and strings.

### M4-T30 Human: App Store Connect subscription products, agreements and App Privacy answers
- status: blocked (owner action; issue #39)
- owner: human
- needs: human. Create one subscription group "Cupmark Explore" in App Store Connect with two auto-renewing products at 29.99 EUR a year and 3.99 EUR a month (ADR 0077, which replaces the price of ADR 0039; see M4-T55), with localisations in en and de and the review screenshot and notes Apple asks for; choose the product ids and write them on the issue so the stage configuration of T10 and T21 can use them; accept the Paid Apps agreement and enter tax and bank details; join the Small Business Program (15% commission; docs/07); create sandbox tester accounts; enter the App Privacy answers from T29's draft (feedback text linked to the account, purchase history as decided). Do not enable Family Sharing (it cannot be undone). Expected cost: no cloud cost; Apple's 15% commission on sales under the Small Business Program; the developer programme fee is already paid.
- depends: M4-T29 (answers); the rest can start at once
- acceptance:
  - The owner reports the two product ids and that the products are "Ready to Submit" (or approved with the first build); the Paid Apps agreement is active; the Small Business Program enrolment is confirmed; sandbox testers exist.
- note (2026-12-02, owner input): the owner created the products in App Store Connect and gave the values: product ids `cupmpark_explore_yearly` (explore_annual) and `cupmpark_explore_monthly` (explore_monthly); the extra "p" is real. Wired in on branch `task/m4-t30-wire-subscription-values`: `SubscriptionProductIDs.current` (iOS), `cupmark:subscriptionProducts` in `infra/cdk.json` (both stages; it takes effect with the dev deploy of T31), Apple's root in the backend (M4-T9), and the terms and privacy address `https://www.derschweigert.de/cupmark` (one address for both) in `Dev.xcconfig` and `Prod.xcconfig`. Still open for the owner: Apple's review of the products ("Ready to Submit" or approved with the first build), the Paid Apps agreement, the Small Business Program, sandbox testers, the App Privacy answers (T29) and the purchase check on a device (M4-T32, after T31). The companion page itself is M4-T29. This task stays blocked.
- note: App Store Server Notifications version 2 URLs (sandbox and production) are set after the dev deploy of T31; they point at the API's `/apple/notifications`.

- note (M4-T17 review): once the App Store products exist, make `cupmark:subscriptionProducts` required in deploy mode for prod (`checkDeployMode` in `infra/src/app.ts`); since 2026-12-02 `infra/cdk.json` carries the owner's real ids for both stages (M4-T30), so the key is set by default; a hard requirement in deploy mode can follow if a stage should ever deploy without it.

### M4-T31 Human: deploy the M4 backend to dev
- status: blocked (the owner approved decision 5 on 2026-12-01; waits for T10, T13, T14, T16, T17; the deploy run still needs the owner's approval)
- owner: human
- needs: human. Approve and run the dev deploy of the merge commit that contains T17 (`cdk deploy` through the existing pipeline of M1-T7 and M1-T9, as for earlier deploys); confirm `cdk diff` shows no resource outside `cupmark-` and no resource with a fixed monthly fee; deploy order: backend before any app build that uses vocabulary v5. Then register the dev notification URL in App Store Connect (T30). Expected cost: pay per request, about 0 to 1 EUR a month at dev volume.
- depends: M4-T17, M4-T30 (for the product ids)
- acceptance:
  - The owner reports the deploy result and the post-deploy checks of M3-T13 style pass; `GET /health` and an unauthenticated `POST /apple/notifications` with a bad body answer 400.

### M4-T32 Human: sandbox purchase check on a device
- status: blocked (owner action; waits for T21, T22, T31, T30)
- owner: human
- needs: human. On the owner's phone with a TestFlight build: buy the monthly product with a sandbox tester, check that the entitlement turns to subscribed, that the dev notification route receives the renewal (sandbox renewals come every few minutes), that a refund or cancel is applied, that Restore works on a second install, that the trial banner counts days from the account, that a free account sees only the give-to-get overall and the paywall, and that notes and the feedback screen behave as the acceptance texts say. Report what failed. Expected cost: none (sandbox).
- depends: M4-T21, M4-T22, M4-T24, M4-T31
- acceptance:
  - The owner's list of checks above reported pass or a fix task for each failure.

### M4-T40 Admin web page
- status: todo (2026-12-09: T36 and T37 are done; builds after M4-T56 and keeps the other views below; the shop capture does not wait for it)
- owner: backend-engineer (plain HTML and TypeScript compiled by the existing toolchain; no framework or third-party script loaded at run time, invariant 7)
- depends: M4-T56, M4-T36, M4-T37, M4-T39
- implements: ADR 0048; owner request of 2026-11-30
- acceptance:
  - A failed audit write raises a metric and an alarm on the existing alerts topic (deferred from M4-T35 by the owner on 2026-12-04; ADR 0048 addendum). The log metric filter is a billed custom metric: state the cost in the pull request.
  - A static page in `admin/` with sign-in through the operator pool, and views: placements and counters, subscriptions and trials, users and data requests, aggregates and moderation, nightly health, the audit log; every write shows the dry-run result and asks for confirmation; every automated decision shows its reason id, version and an override button.
  - Phone first (owner, 2026-12-07): the page is built for a phone screen and works as well on a desktop. A viewport meta tag, one column that widens on larger screens, tap targets of at least 44 px, lists as stacked cards instead of wide tables, a bottom or top menu that fits a thumb, confirmation dialogs that fit a small screen, text readable without zooming (16 px minimum for inputs so iOS does not zoom), light and dark mode, safe areas respected, and no horizontal scrolling at 360 px width. Tests check the viewport tag, the absence of fixed widths over 360 px in the built CSS and the card layout; the owner checks it on the phone before M4-T39 goes live.
  - Tests (Vitest with jsdom) for each view's rendering from fixed responses and for the confirm flow; a test that the built page loads no external script or style; labels are ids mapped from the contract's vocabulary, not free text, except the feedback message (text content only, never HTML-injected: a test with a message containing markup).
  - Not deployed by this task.

### M4-T41 On-demand bean validation (rules first, optional model)
- status: in-progress (2026-12-10, branch `task/m4-t41-bean-validation`; built: the rules (`backend/src/admin/validation/rules.ts`), the run with its dry-run count (`runner.ts`, `repository/validation-repository.ts`), and the confirmation of a `suggest_verify` proposal; NOT built: the route and the admin page button that start a run, which need a contract change first (`contract-keeper`: a `POST /admin/bean_validation_runs` and its `/dry_run`, or the lead's chosen shape), then infra for the run function; the optional model step stays unapproved and is not built).
  Follow-ups, none built: (a) `contract-keeper`: `POST /admin/bean_validation_runs` and its `/dry_run`, with a resume cursor, because the 1000-bean cap would starve later beans; (b) infra: a run function and its role (`Query` on gsi1; `GetItem` on `BARCODE#*` and `VALIDATION_MARK#*`; `PutItem` on `VALIDATION_MARK#*`, `AUDIT#*`, `AUDIT_SUBJECT#*`), reserved concurrency, no schedule; (c) the admin page button with the dry-run count; (d) `rules.v1` has no attribute-pair rule: it needs a vocabulary version from `contract-keeper` first. M8-T10 was flipped to done in this branch (merged in #494).
- owner: backend-engineer
- needs: human. If the owner wants the model: enable model access in the AWS console for the chosen model in the EU region, confirm the EU inference profile counts as inside the EU, set the per-run item cap and the monthly cost ceiling. The rules part needs no approval and can be built first.
- depends: M4-T35, M4-T37
- implements: owner request of 2026-11-30 (validation by a small model started on demand); ADR 0048
- acceptance:
  - Adds the confirmation of a `suggest_verify` proposal to `POST /admin/proposal_decisions` (M4-T37 answers 400 for it, because verifying a bean is a catalogue write): the verify, the closing marker and the audit record in one transaction, tests for dry run, stale and replay.
  - Rules-only validation of unverified beans (catalogue plausibility: ids valid, attribute combinations possible, duplicate barcode) produces decisions with reason ids and a rule version, written as audit records and listed on the admin page; the owner starts a run from the admin page (one button, a dry-run count first); nothing runs on a schedule.
  - If approved: the model step only proposes (a decision id plus reason id), never writes a catalogue change itself; the input is the bean's ids and catalogue strings from Open Food Facts that are not user text; the call goes to the EU region with the AWS SDK (no third-party SDK that sends data), a per-run cap and a stage-configured monthly ceiling that stops runs; a test with a fake model client for cap, ceiling and proposal-only behaviour.

### M4-T42 Research: engagement channels and roasters (document, no build)
- status: todo
- owner: planner
- depends: M4-T1
- implements: the note of 2026-11-27 ("agent-driven ways to engage"); docs/08 section on roaster-driven onboarding
- acceptance:
  - A short document (`docs/09-engagement-research.md`) lists, for communities and for roasters, what agents could do, which channels exist, what each platform's rules allow, how each fits the invariants (no SDK, data stays in the EU, nothing posted or sent in the owner's name without the owner's approval), and the cost; each claim is marked as docs/08 marks them (V, R, E, A). No account is touched and nothing is posted.
  - If a build is worthwhile it is proposed as tasks for the owner to approve, not added to the queue.

### M4-T50 Infra: the admin write Lambda and its ten POST routes
- status: todo
- owner: infra-engineer
- needs: human to deploy only (T31 style approval); building and `cdk synth` need no approval.
- depends: M4-T37, M4-T38
- implements: ADR 0048; M4-T37 notes
- acceptance:
  - A function `cupmark-<stage>-admin-write` from `backend/dist/admin-write/index.mjs` (`TABLE_NAME`, `OPERATOR_CLIENT_ID`), reserved concurrency set (not provisioned), no access logs beyond what the read function has; the ten POST routes of the admin contract (`/admin/bean_states`, `/admin/thresholds`, `/admin/placements`, `/admin/proposal_decisions`, `/admin/overrides`, each with `/dry_run`) on the admin HTTP API behind the operator authorizer; no route of another task.
  - Its own role, never the read role widened, on the table ARN only: `dynamodb:GetItem`, `PutItem`, `DeleteItem`, `ConditionCheckItem`; no `Query`, `UpdateItem`, `Scan`, `BatchWriteItem` or index. `dynamodb:LeadingKeys` tightening (`ForAllValues:StringLike`): `PutItem` and `DeleteItem` on `ADMIN_CONFIRM#*`, `ADMIN_CLOSED#*`, `MODERATED_BEANS`, `CONFIG#PLACEMENTS`, `CONFIG#THRESHOLDS`, `AUDIT#*`, `AUDIT_SUBJECT#*`; `GetItem` on those and `BEAN#*`; `ConditionCheckItem` on `BEAN#*` and `MODERATED_BEANS`. Added by M4-T41: `PutItem` on `BEAN#*` too (the confirmation of a `suggest_verify` proposal rewrites the whole bean item, conditional on its status and `updatedAt`); the template test pins it.
  - The admin API's CORS (`infra/src/admin.ts`, allowed methods GET and OPTIONS since M4-T39) must add POST for the write routes, still for the distribution's origin only; a template test pins it.
  - Template tests: the read function's role is unchanged and read-only, the write role has exactly these actions and keys, no fixed-fee resource, tags and prefix present.

### M4-T51 Backend and infra: the nightly rebuild reads the stored thresholds
- status: todo
- owner: backend-engineer (with infra-engineer for the role)
- depends: M4-T37
- implements: ADR 0048 point 6 (a threshold change must take effect); M4-T37 notes
- acceptance:
  - The nightly job reads `CONFIG#THRESHOLDS` (one `Query` of that partition) at the start of the run and passes the values to the plausibility rules and the arithmetic instead of the constants of `aggregation/config.ts`; absent items mean the constant; a value outside its bounds or a failed read fails the run closed (nothing written). A run on the same day with the same input stays idempotent.
  - The nightly role gets a key-limited read (`dynamodb:Query` with `dynamodb:LeadingKeys` `CONFIG#THRESHOLDS`) and nothing else new; template test.
  - ADR 0048 (the line "Reversible by the next run and by changing a threshold") and docs/05 say the change is in force from the next run; the "not yet in force" notes of M4-T37 are removed. Tests: a stored value changes a rule's outcome; absent value equals today's result (differential against the constants).

### M4-T52 Contract: the admin write answers 409 and 400 in full
- status: todo
- owner: contract-keeper
- depends: M4-T37
- implements: M4-T37 review
- acceptance:
  - `ConfirmationRefused` (409) of `contracts/admin.openapi.yaml` also says "the state moved since the dry run" (a stale confirmation), and the write routes document that a write that changes nothing (the same bean state, threshold value or placement) is 400. Description only, no schema change; admin API version bumped as `contracts/README.md` asks.

### M4 Proposed additions (not in the queue; the owner or lead decides)
- **A placement shelf in the app** (premium roasters and shops, affiliate popular roasts; ADR 0039, docs/08 "two kinds of placements"): the counters and the batcher are planned (T16, T28), the shelf, the region pick list (a new vocabulary list) and the placement catalogue editing are not, because docs/08 sequences placements after launch and after a region has enough ratings, and they need the owner's answers listed at its end (who sees which placement, fees, regions). Plan it with `/plan-milestone` when decided.
- **Family Sharing, lifetime purchase and a tip jar** are deferred by docs/08; not planned.
- **Per-user placement counts** need an opt-in and new privacy answers (ADR 0043); not planned.

### M4-T47 Backend: headline numbers for the rankings and for the user's own coffees
- status: todo
- owner: backend-engineer
- batch: server-community
- depends: M4-T46, M7-T93
- implements: ADR 0098; `docs/design/community-on-your-bags.md` section 5; invariants 3, 4 and 6
- acceptance:
  - (Adjusted by M4-T45, 2026-12-14: 3 raters, ADR 0079; the route line in `infra/src/routes.ts` is part of this task, with infra-engineer.)
  - `listRankings` and `getShelfCommunity` answer the new fields from the nightly aggregates (no new scan). The batch is read by a new `readAggregates` in `backend/src/repository/aggregate-read.ts` (one `BatchGetItem` of the bean items and their `AGG#ALL` items, unprocessed keys retried, the same threshold, age and per-part rules as `readAggregate`; the structural test still passes). A free or expired caller's beans without a rated, not removed brew (one `Query` of the caller's brews, the rule of `hasRatedBrewOfBean`) are `locked` and their aggregates are not read. Tests with fake aggregates for 0, 2 and 3 raters; a part below 3 raters is absent; finished bags left out; one bean on two bags answered once; 51 beans give 50; a bean no longer in the catalogue left out; too old is `not_available`; the user id from the token only; the order of ranking rows unchanged and `raters` present.
  - (Review note of M4-T46, 2026-12-14: the contract schema does not tie fields to the status, so the handler and its tests carry it: a `locked` item holds exactly `bean_id` and `status` and its aggregate is never read; `not_enough_ratings` and `not_available` hold nothing else; `overall`, `raters`, `verified` only with `ok` or `overall_only`; `buy_again_share` and `flavour_notes` only with `ok`.)
  - `api('GET', '/shelf_community')` in `infra/src/routes.ts`, the route removed from `CONTRACT_ONLY`; no IAM, function or table change (the API role has `BatchGetItem`); infra tests and `cdk synth` pass. docs/05 and backend README updated; backend tests pass. The dev deploy follows (the lead approves).

### M4-T48 iOS: the community strip on the title screen's bag cards, and ranking cards
- status: todo
- owner: ios-engineer
- batch: ios-community
- depends: M4-T47, M7-T94
- implements: ADR 0098; `docs/design/community-on-your-bags.md` sections 2, 3, 6, 7 and 8
- acceptance:
  - (Adjusted by M4-T45, 2026-12-14: the title screen has no bag cards since ADR 0089, so the strip is a tag under each bag of the shelf scene; 3 raters, ADR 0079; the tag is itself the unfold button.)
  - Under the shelf scene's bags one row of tags (one per bag of the visible page, paging with it; none under the scan tile; two lines high, reserved) shows the states of the design note: `4.2 (23)` for `ok` and `overall_only`, "Not enough raters yet", "Rate it to see", or an empty slot (offline, failed, `not_available`, no server bean id, local-only test bag). The row is drawn only for paid access or a rated current bag. A tap on an `ok` or `overall_only` tag unfolds the panel in place under the page controls (one open at a time, a second tap or a page turn closes it, no screen pushed); paid: head, overall, raters, buy-again and notes chips, a closed "Details" group with `ExploreBeanScreen`'s sections; free: overall and the locked outline with "View plans". The bag's own tap, its actions and Add Brew are unchanged (tests); give-to-get and the paid gate are unchanged.
  - One `GET /shelf_community` per title screen opening, kept in memory for the session, read again only when the set of current server bean ids or the paid flag changes, a failed read at most once a minute; nothing stored or queued (tests: no request per bag; a `getBeanCommunity` read when a paid panel unfolds, kept for the session).
  - The Explore screen drops "Your coffees" and shows the rankings as cards with the picture, rank, name, roaster and `overall (raters)`; never the person's own score; a tap opens the existing bean page. Pictures: curated, else the stored Open Food Facts picture, else the stock bag; none in Low Data Mode; no CoffeeDB picture; nothing stored.
  - VoiceOver: each tag one element after its bag ("Community for <coffee>: 4.2 of 5, from 23 raters", a button with expanded or collapsed state where it unfolds; static text otherwise; empty slots hidden); focus moves into the panel and back. Dynamic Type at the largest sizes (tags grow, ranking picture shrinks first); a tappable tag at least 44 by 44 pt; the tag's colour pair in `scripts/check-ios-colours.mjs`; strings en and de with "du".
  - Tests over the tag model (which state for each status; 0, 2 and 3 raters; a body with raters under 3 shows nothing), UI tests with fixtures: a tag unfolds and folds the panel on the title screen with no screen pushed; the rankings card opens the bean page; the existing Explore and shelf UI tests follow the new layout without weakening what they prove. docs/04 F4, `title-screen-look.md` and the design note's "as built" line updated.

### M4-T49 Human: check the community strip and the rankings on the phone
- status: blocked (owner action; waits for M4-T47 deployed to dev and the ios-community batch)
- owner: human
- depends: M4-T48
- acceptance:
  - One at a time (adjusted by M4-T45, 2026-12-14: tags under the shelf's bags, 3 raters): a community tag shows under each bag of the title shelf; a tag unfolds the panel in place with criteria, methods and top recipes under "Details" and no extra screen opens; the bag's own tap and Add Brew still work; a coffee with fewer than 3 raters shows "Not enough raters yet" and no number; the rankings show only rankings, as cards, with no own score.

### M4-T55 Human: set the new prices in App Store Connect
- status: blocked (owner action; issue #39)
- owner: human
- batch: alone (human)
- depends: none
- needs: human. In App Store Connect set `cupmpark_explore_yearly` to 29.99 EUR and `cupmpark_explore_monthly` to 3.99 EUR (base storefront Germany), check the equalised prices of the other storefronts, and set the same on any review notes or screenshot that shows a price. No introductory offer unless M12-T35 says so. Also update the companion page if the owner's published copy names a price.
- acceptance:
  - Issue #39 lists the step; the owner reports it done; the sandbox purchase check (M4-T32) shows 29.99 and 3.99.

## M5 Hardening

Goal: ready for strangers. Not yet planned.

Scope: App Attest, per-user write caps, budgets and the other alarms (the nightly job's failure alarms and the `cupmark-<stage>-alerts` topic already exist from M3-T9, ADR 0035 Addendum 2026-11-27; M5 reuses that topic and decides each further alarm separately), operator CLI for the review queue and catalogue curation, restore drill from point-in-time recovery and from the S3 export, privacy review, performance against the 300 ms target, Swift 6 readiness (about 55 warnings today, mostly SwiftData `#Predicate` key paths that are not `Sendable`, plus test and sync isolation warnings).

From M1-T4d (ADR 0016, D10): the operator CLI reads label photos from `labels/<photo_id>.jpg` (it needs `s3:GetObject` on `labels/*`) by following the bean's `PHOTO#` items. On verification it copies the photo to `verified/`, where it expires after 90 days, and removes the user-side `PHOTO#` link, so the verified photo is no longer tied to the user.

## M6 Launch

Goal: TestFlight, then App Store. Not yet planned. Mostly human tasks.

Launch checklist (from M3, 2026-11-27): decide the `failureAlarms.enabled` flag before launch, and turn it on when the users exceed 100 (`users_seen` in the nightly log line or the Cognito console; ADR 0035 Addendum 2).

Privacy wording (from M3, 2026-11-26): the privacy policy, the App Privacy answers and the companion page say: "If you withdraw sharing, your ratings are removed from the community numbers at the next successful nightly update. Your own log is not changed."

Scope: App Store listing, screenshots, privacy nutrition labels, privacy policy and terms (with the sentence above: "If you withdraw sharing, your ratings are removed from the community numbers at the next successful nightly update. Your own log is not changed."), TestFlight round with the persona interviews, production deployment, launch checklist.

## M7 CoffeeDB catalogue

**Re-planned 2026-12-05 (owner, ADR 0067): direct lookup only, behind a server-side switch, with no copy of the catalogue.** This replaces the import plan of ADR 0053 and the import parts of the ADR 0061 addenda. Owner, 2026-12-04 (still valid): CoffeeDB comes before the own database (M8), and its data wins over own entries and Open Food Facts; the person's own values on the phone win over everything (ADR 0061 addendum). Research: `docs/design/coffeedb-api-assessment-2026-12-01.md` (its notes on the terms are older than ADR 0067).

Goal: a person with a bag without a barcode picks country, then roaster, then coffee. Our API asks CoffeeDB at that moment; the app never calls CoffeeDB. With the switch off there is no CoffeeDB path.

What must exist at the end (traced):
- A per-stage switch, off until set; no key means off (ADR 0067 point 4). The key is a SecureString in Parameter Store (ADR 0053 point 4, ADR 0013).
- A lookup client with a cache of at most 24 hours in our existing table and request limits inside the shared quota (ADR 0067 points 1, 2 and 6).
- Our own ids for CoffeeDB records, and mapping of their values to vocabulary ids (ADR 0053 points 2 and 5; M7-T19).
- The four pick-flow reads and `POST /beans` with `catalogue_coffee_id` (ADR 0067 point 5; M7-T20).
- A saved coffee keeps CoffeeDB's id and name, plus the attributes the person confirmed (ADR 0067 point 3).
- The app's pick flow, hidden when not available, with the credits (ADR 0053 points 6 and 7; ADR 0067 consequences; docs/04 F1).

Order (critical path first): T71, T72, then T73, T74, T75, then T22, T23, T13, then T25 (only after M2-T136), T76, T28. The app (T26, T16, T27, T17) can be built beside the backend once T72 is merged. T2 (owner) runs beside everything and gates T28.

**Deploy hold (M2-T136).** Nothing of M7 is deployed to dev before M2-T136 has run: after an M7 merge the waiting `deploy dev` job is not approved. T25 (new routes) is not merged before M2-T136 is done, because M2-T136 stops on any new resource in `cdk diff`. Until T25 the backend code on `main` behaves as before: no permission or no switch reads as off (tested in T74).

**Switch and data.** Until CoffeeDB's written reply is on #242: made-up fixtures only; no call for catalogue data, no key stored, no CoffeeDB data in the repository, the app or a stage; the switch stays off (ADR 0061 addendum of 2026-12-05, ADR 0067).

Rules for every task: the user id from the token (invariant 3); nothing about a user is sent to CoffeeDB, only ids and country filters; no CoffeeDB id in our API, only our server ids; every CoffeeDB item under `CDB#` with `source: coffeedb`; no import, walk or prefetch of lists; CoffeeDB text is response-only and never logged; nothing from CoffeeDB inside an aggregate; no affiliate links; pay-per-use only, eu-central-1; no secrets in the repository; nothing is deployed by an engineering task.

Pull-request batches (up to six related tasks, ADR 0063; contract, store and sync tasks alone; never a human or deploy task): {T71}; {T72}; {T73, T74, T75}; {T22}; {T23}; {T13}; {T25}; {T26}; {T16, T27, T17}. T2, T28, T76 and T77 are not pull requests.

Done and still used: T1 (the decision record), T3 (response-only text, `Bean.roaster`), T5 (client, key loader, schemas: reused by T73 and T74), T19 (mapping tables: used by T22), T20 (the pick-flow contract and the app's client methods). Done and unused for now: T4 and T70 (admin contract for brand links).

Removed on 2026-12-05 (each says why; entries are kept): T6 to T10, T18, T21, T24, T37 to T39, T44 to T49, T51, T57, T59 to T63, T65 to T69. Parked (not built until re-planned; their text and dependencies still describe the import and must be rewritten first): T11, T12, T14, T15 (operator brand links), T29 to T36 ("roaster says", roaster rankings), T40 to T43 (new vocabulary values; the number v6 is meanwhile taken by the bean ratings), T50, T52 to T56, T58 (offers), T64 (affiliate).

### M7-T2 Human: CoffeeDB written answer and credits
- status: blocked (owner action; issue #242)
- owner: human
- needs: human. The owner does the following (rewritten 2026-12-05 for ADR 0067; the keys moved to T28 and T77).
  1. Get CoffeeDB's own reply in writing and attach it to #242. It has to answer:
     - the agreement for an app that charges money, even for lookups only;
     - may a saved coffee's name show to other users in our shared catalogue;
     - the quota: the free plan is 1,000 requests an hour, shared by all users. Is it per key or per account, and may development and testing use it before the agreement;
     - our cache keeps answers for at most 24 hours, but the table's backups keep deleted items longer (point-in-time recovery 35 days, weekly export about a year). Is that acceptable;
     - may the name of a saved coffee's roaster be kept as well (the plan keeps the coffee's name only);
     - what happens to kept ids and names if access ends.
  2. Tell CoffeeDB that there is no stored copy, and that showing roasters within 100 km (ADR 0053 point 10) is not built.
  3. Accept the credit wording and placement: "Data by coffeeDB" as linked words next to each record, "Powered by coffeeDB" once on the Sources page.
  - Expected cost: no AWS cost. The CoffeeDB plan is whatever the written answer says.
- depends: M7-T1
- acceptance:
  - The written answer is on #242 and quoted by the lead in an addendum to ADR 0067.
  - The owner reports the credit wording as accepted or corrected.
  - If an answer forbids or narrows something planned here, the lead has fix or removal tasks before T28.

### M7-T6 Backend: CoffeeDB item store with source tagging; the roaster import
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no import and no stored copy; the `CDB#` key rule moves to T74 and T75.
- owner: backend-engineer
- depends: M7-T3, M7-T5
- implements: ADR 0053 points 1, 2 and 6
- acceptance:
  - Key builders in `backend/src/repository/keys.ts` for:
    - the roaster item (our ULID; name, city, country code, website, `coffeedb_url`, fetch time, `source: coffeedb`);
    - the reference mapping from the CoffeeDB id to our ULID;
    - a per-country A-to-Z roaster index item.
    - Every partition starts with `CDB#`. A structural test fails if a CoffeeDB item builder does not, and if any other module writes a `CDB#` key.
  - The roaster import:
    - pages `/v1/roasters` with `limit` 200 and `offset`, or `updated_since` after a first run;
    - upserts by CoffeeDB id, keeping our ULID for life;
    - rebuilds the country index items;
    - stores no logo, price range or Instagram handle (a test asserts the stored attribute names). The description and its German text are added by T61.
  - Tests with recorded fixtures (synthetic, no real CoffeeDB text committed): first run, changes run, a renamed roaster, a roaster that changed city.
  - docs/05 Data model gains the items.

### M7-T7 Backend: the import job handler
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no import job.
- owner: backend-engineer
- depends: M7-T6
- implements: ADR 0053 point 1
- acceptance:
  - `backend/src/handlers/coffeedb-import.ts` runs:
    - the daily changes walk;
    - the weekly reconcile (wired for lots in T21);
    - a full walk when the last full walk is 25 or more days old (state kept in one `CDB#STATE` item).
  - It stops before 90% of the hourly quota and leaves a resumable state. `{ "dry_run": true }` does everything but write.
  - The run log: one structured line with fixed keys and counts only (no name, text or key), in the style of the nightly job (docs/05 "Run log"). A failed run logs a class name only and fails.
  - `403 access_withdrawn` logs `status: ACCESS_WITHDRAWN`, writes nothing and fails, so the owner sees it.
  - Tests: quota stop and resume, dry run, the failure classes, and the run-log key set pinned.

### M7-T8 Backend: purge of all CoffeeDB data (dry run first)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no stored copy to purge; the cache expires by itself within 24 hours (what happens to kept ids and names if access ends is asked in T2).
- owner: backend-engineer
- depends: M7-T6
- implements: ADR 0053 points 2 and 12 (30 days after access ends)
- acceptance:
  - `{ "purge": true, "dry_run": true }` on the import function counts:
    - every `CDB#` item;
    - every object under `catalogue-coffeedb/`.
  - Without `dry_run` it deletes them in pages and is safe to repeat. It never touches `USER#`, `BEAN#`, `BARCODE#`, `CATCOFFEE#`, `BRAND#`, `AGG#` or `RANK#` items, nor any other prefix of the bucket (tests with a mixed fixture).
  - Our own ids stay: the beans' `roaster_link`, the coffee pointers and the brand links. Reads then show no roaster (tested in T13).
  - A runbook section in `backend/README.md` says the real run is the owner's action (CLAUDE.md, deleting data).

### M7-T9 Infra: the import function, its schedule and its permissions
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no import function or schedule; the permissions for lookups and the cost lines are in T25.
- owner: infra-engineer
- depends: M7-T7, M7-T8
- implements: ADR 0053 points 1, 2 and 4; CLAUDE.md invariants 5, 6, 8 and 9
- acceptance:
  - `infra/src/coffeedb-import.ts`, following `nightly.ts`:
    - the function `cupmark-<stage>-coffeedb-import` (arm64, 512 MB, 10 min timeout, Lambda retries off, no VPC, no reserved or provisioned concurrency);
    - a schedule in the existing jobs group (daily, flexible window), `DISABLED` unless the stage setting `coffeedbImportEnabled` is true (false in both stages);
    - a scheduler role that can invoke only this function.
  - Permissions:
    - `ssm:GetParameter` on exactly `/cupmark/<stage>/coffeedb-api-key`;
    - table `GetItem`, `PutItem`, `DeleteItem`, `BatchWriteItem` and `Query` with `dynamodb:LeadingKeys` `CDB#*` only;
    - S3 `DeleteObject` and `ListBucket` on `catalogue-coffeedb/*` only, for the purge.
    - The parameter itself is not created by CDK (the owner's, T2).
  - Template tests: names and tags; no forbidden resource; no NAT, no Secrets Manager, no customer-managed key; no `fromLookup`; the leading-key condition. `cdk synth` passes. docs/05 Components lists the fourth worker.
  - docs/06 gains the M7 cost lines (the import Lambda, the schedule, the extra writes, storage and nightly scan reads, the image copies), taken from the ADR 0053 cost table and labelled ESTIMATE.
  - Nothing is deployed.

### M7-T10 Human: dev deploy of the import and its first run
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no import run; deploy and switching on are T76 and T28.
- owner: human
- needs: human.
  - Approve and run the dev deploy of the merge commit containing T9, through the existing pipeline. Confirm that `cdk diff` shows only `cupmark-` resources and no fixed-fee resource.
  - Set `coffeedbImportEnabled` for dev (a config change in a PR, then a deploy).
  - Invoke once with `{ "dry_run": true }`, then let the schedule run. Report the run-log line (counts only).
  - Expected cost: cents a month (ADR 0053 cost table).
- depends: M7-T2, M7-T9
- acceptance:
  - The owner reports a successful dry run and a successful scheduled run, with the counts of roasters and calls used.

### M7-T11 Backend: brand register and roaster name-match proposals
- status: blocked (parked 2026-12-05, ADR 0067: the name-match proposals need the whole roaster list, which is dropped; operator links by lookup need an owner decision and a new plan)
- owner: backend-engineer
- depends: M7-T4, M7-T6, M4-T35
- implements: ADR 0053 point 6; ADR 0048 point 3 (automation only proposes)
- acceptance:
  - A brand register:
    - one `BRAND#<ulid>` item per distinct normalised Open Food Facts brand found on bean `META` items (NFC, case-folded, diacritics folded, white space collapsed);
    - each holds the bean ids of that brand;
    - it is updated when a bean with an Open Food Facts brand is created (a hook in `POST /beans`) and rebuilt by an operator-started run.
  - A rules matcher proposes `suggest_roaster_link` when the normalised brand equals a roaster's normalised name, or its name without common suffixes (a fixed list in code, tested).
    - Each proposal is an audit record with `mode = proposed` and audit/v2 ids.
    - Nothing is linked by the matcher (a test).
  - The register holds no text beyond the Open Food Facts brand already in the catalogue (ADR 0005).

### M7-T12 Backend: admin routes for brand-to-roaster links
- status: blocked (parked 2026-12-05, ADR 0067: operator brand links are not part of the direct-lookup path; owner decision and new plan needed)
- owner: backend-engineer
- depends: M7-T11, M4-T36, M4-T37, M7-T70
- implements: ADR 0053 point 6; ADR 0048 point 6; ADR 0051
- acceptance:
  - Decide and test what an override of a rejected roaster proposal (a `reject_proposal` record on a brand) does; it must not link (review of M7-T70).
  - The T4 routes behind the operator guard: list brands, list roasters by country, dry run, then confirmed link or unlink.
  - `GET /admin/roaster_countries` (M7-T70) lists the countries that have roasters with their counts.
  - The brand link route is the only way to apply a link: `proposal_decisions` with `confirm: true` for a `suggest_roaster_link` proposal, and `overrides` of a `suggest_roaster_link`, `link_roaster` or `unlink_roaster` record, are 400 on dry run and write (tests; ADR 0051 addendum).
  - A confirmed link writes the link on the brand item and sets `roaster_link` (`roaster_id`, `link_source: operator`) on every bean `META` of that brand, in pages. It is idempotent and writes one audit record with the confirmation.
  - An unlink removes those `roaster_link`s that came from this brand. A link from a catalogue coffee (T23) is never touched.
  - Tests: confirmation replay and expiry refused; an app-pool token refused; a bean created after the link inherits it (with T13).

### M7-T14 Infra: admin link routes and the API's read permissions
- status: blocked (parked 2026-12-05 with T12, ADR 0067)
- owner: infra-engineer
- depends: M7-T12, M7-T13, M4-T38
- implements: ADR 0053 point 6; ADR 0048
- acceptance:
  - Also wires `GET /admin/roaster_countries` (M7-T70).
  - The T4 routes are wired to the admin functions with the operator authorizer.
  - The admin write role gets `BRAND#*` and bean `META` updates (leading keys).
  - The API function gets `GetItem` on `CDB#*` (read only).
  - Template tests (prefix, tags, no forbidden resource, app pool unchanged) and `cdk synth` pass. Not deployed.

### M7-T15 Admin page: brands and roaster links
- status: blocked (parked 2026-12-05 with T12, ADR 0067)
- owner: backend-engineer
- depends: M7-T12, M4-T40
- implements: ADR 0053 point 6; ADR 0048 point 8
- acceptance:
  - Confirming a `suggest_roaster_link` proposal calls the brand link route with its `roaster_id`, not `proposal_decisions`; it has no override button; the country filter uses `GET /admin/roaster_countries` (M7-T70).
  - A view in `admin/` lists brands with their bean count, current link and open proposal. Proposals have confirm and reject; a manual link has a pick list of roasters filtered by country (no typed search; invariant 1, ADR 0048 point 10).
  - Every write shows the dry-run effect and asks for confirmation.
  - Brand and roaster names are rendered as text content, never HTML (a test with markup).
  - jsdom tests. Not deployed.

### M7-T18 Human: deploy part 1 to dev and check it on a device
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it checks operator brand links over imported roasters; the one device check is T28.
- owner: human
- needs: human.
  - Approve the dev deploy containing T14.
  - On the admin page, confirm one or two brand links.
  - On the phone, check that a bean of a linked brand shows its roaster and the credits, and that the links open in Safari.
  - Accept or correct the credit wording (ADR 0053 open item 2).
  - Expected cost: pay per request, cents.
- depends: M7-T10, M7-T14, M7-T15, M7-T16, M7-T17
- acceptance:
  - The owner reports the checks, and fix tasks exist for each failure.

### M7-T21 Backend: coffee lot import, changes walk and weekly reconcile
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no import, walk or reconcile; loading the T19 mappings through generation moves to T22.
- owner: backend-engineer
- depends: M7-T6, M7-T7, M7-T19
- implements: ADR 0053 points 1, 2 and 5
- acceptance:
  - The import walks `/v1/coffee-lots?enriched=true` with the cursor (full run) or with `updated_since` (daily).
  - Each lot is stored as a `CDB#` item under its roaster: our ULID, name, `available`, `archived`, `coffeedb_url`, mapped attribute ids, mapped flavour category ids, CoffeeDB `image_url` (for T24 only, never returned), fetch time.
  - Unmapped ids are counted per kind and id in the run log.
  - The weekly reconcile sends the stored CoffeeDB ids to `/v1/coffee-lots/by-ids` (200 a call) and deletes the lots that do not come back. A lot that a bean points to is kept as archived (test).
  - Archived lots are kept and excluded from the pick lists.
  - The mapping is loaded from `contracts/mappings/coffeedb/v1` through generation, as for the vocabulary (`check:generated`).
  - Tests: mapping, an unmapped id, a reconcile drop, quota stop mid-walk.

### M7-T24 Backend: lazy image copy for catalogue coffees
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: a stored image copy keeps CoffeeDB content longer than the 24 hours the terms allow; catalogue coffees have no picture (a 24-hour image cache is a proposed addition).
- owner: backend-engineer
- depends: M7-T23
- implements: ADR 0053 point 7; ADR 0011; docs/05 "Image copy"
- acceptance:
  - The first `GET /catalogue_coffees/{id}`, or a bean create from it, copies the lot's image once:
    - only from CoffeeDB's image mirror host (an exact allowlist; never the roaster's own host, never a redirect);
    - `Content-Type: image/jpeg` only, 1 MiB, 2.5 s;
    - the same JPEG rewriter strips metadata;
    - stored as `catalogue-coffeedb/<imageId>.jpg`, and the id is saved on the lot item.
  - A PNG or other format is "no image" and is not retried for 30 days.
  - `GET /catalogue_images/{image_id}` serves it behind the token with `Cache-Control: private`.
  - Tests mirror the Open Food Facts image-copy tests.

### M7-T28 Human: key, switch on in dev and check on a device
- status: blocked (waits for T2, T76, T27, T17)
- owner: human
- needs: human, only after CoffeeDB's written reply is on #242 and allows it.
  - Create the dev key on the CoffeeDB account page and store it as SecureString `/cupmark/dev/coffeedb-api-key` in eu-central-1 (standard tier, AWS-managed `aws/ssm` key; never in the repository, a chat or a log). Revoke the exploration key of 2026-12-01.
  - Set `/cupmark/dev/coffeedb-enabled` (String) to `on`.
  - On the phone (a build with T27 and T17): add a bag without a barcode by country, roaster and coffee; check the prefill, the credits, the links, and a second account picking the same coffee. Then set the switch to `off` and check, after a few minutes and a restart of the app, that the pick flow is gone and the saved bag keeps its name. Leave the switch as you want it.
  - Expected cost: pay per request, cents.
- depends: M7-T2, M7-T76, M7-T27, M7-T17
- note: re-planned 2026-12-05. The lead opens the `human` issue when this becomes actionable.
- acceptance:
  - The owner reports the checks, with the switch on and off; the lead reports the lookup log's counts and the quota left; fix tasks for failures.

### M7-T77 Human: prod key, switch and release
- status: blocked (waits for T28 and the production launch, M6)
- note (2026-12-10, ADR 0093 point 13): also waits for the CoffeeDB gate (M12-T53, M12-T54), the purchased plan or agreement (M12-T71) and the lawyer (#37); CoffeeDB is then for people with paid access only.
- owner: human
- needs: human.
  - Only with a written agreement that covers an app that charges money.
  - Approve the production deploy; create the prod key and SecureString `/cupmark/prod/coffeedb-api-key`; set `/cupmark/prod/coffeedb-enabled` to `on`.
  - Publish the privacy and companion texts of T17; list the App Store page on the CoffeeDB account page.
  - Expected cost: pay per request, cents. The CoffeeDB plan is whatever the agreement says.
- depends: M7-T28
- implements: ADR 0067; CLAUDE.md "Stop and ask the human"
- acceptance:
  - The owner reports the pick flow working in the released app, or the switch left off.

### M7-T29 Contract: "roaster says" and roaster rankings (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: contract-keeper
- depends: M7-T20, M4-T3
- implements: ADR 0053 point 8; ADR 0046
- acceptance:
  - `GET /beans/{bean_id}/roaster_notes` (paid): `flavour_categories` (ids), `roast_level`, `process`, `coffeedb_url`. 404 when the bean has no catalogue coffee; 403 `entitlement_required` for free and expired users. No number of any kind.
  - `GET /rankings` gains the `roaster_id` and `roaster_country_id` filters (server ids only; one filter per request, as now).
  - `GET /rankings/roasters`: optional `country_id` (the server id of `GET /roaster_countries`, never an ISO code); items `roaster_id` and `overall` in rank order; paged; `status` `ok` or `not_available`.
  - `findAggregateCounters`, the contract lint and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T30 Backend: "roaster says" route (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T29, M7-T21, M4-T8
- implements: ADR 0053 point 8
- acceptance:
  - The route calls `requirePaid` (403 for free and expired, 200 for trial and subscribed, tested with a fixed clock).
  - It reads the bean's catalogue coffee and returns the mapped ids. It never reads an aggregate and is never read by the rebuild (structural test).

### M7-T31 Backend: nightly rebuild with roaster aggregates and ranking facets
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T29, M7-T13, M4-T13
- implements: ADR 0053 point 8; ADR 0035
- acceptance:
  - The rebuild groups counted cups by the bean `META`'s `roaster_link`, operator or catalogue sources only. `roaster_link` carries our `roaster_id` and the roaster's server `country_id`, written by T12 and T23; both are our ids, not CoffeeDB data.
  - It writes `ROASTER#<id>` / `AGG#ALL` (the same item shape as a bean's) and the ranking facets `roaster` (a roaster's beans), `roaster_country` keyed by the server `country_id` (beans of roasters in a country) and `roasters` (best-rated roasters, optionally per country id).
  - Five distinct raters per item and per facet.
  - It never reads a `CDB#` item (structural test). Hiding a roaster whose `CDB#` item is gone (after a purge) is the read route's job (T32).
  - The oracle fixture and property tests of M3-T6 are extended. The run time on the M3-T10 load fixture is noted.
  - Stands alone (aggregate store shape). docs/05 updated.

### M7-T32 Backend: roaster ranking routes (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T31, M4-T12
- implements: ADR 0053 point 8
- acceptance:
  - The new filters and `GET /rankings/roasters` read through `readAggregate` and the ranking items only. A roaster whose `CDB#` roaster item is gone (purged) is left out of the page.
  - Paid only (403 for free and expired).
  - Tests at 4 and 5 raters per facet; a stale list is `not_available`.

### M7-T33 Infra: paid routes and the nightly write to ROASTER#
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: infra-engineer
- depends: M7-T30, M7-T32, M4-T17
- implements: ADR 0053 point 8
- acceptance:
  - Routes wired.
  - `NIGHTLY_WRITE_PARTITIONS` gains `ROASTER#*` (a test pins the list).
  - `cdk synth` and template tests pass. Not deployed.

### M7-T34 iOS: "Roaster says" beside the community numbers (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T30, M4-T23
- implements: ADR 0053 point 8; ADR 0034 point 2 style
- acceptance:
  - On the bag screen and the bean page, entitled users see a "Roaster says" card (flavour category labels from the vocabulary, roast level swatch, process, credit) beside the community numbers, never inside them and never merged into a marker.
  - Free and expired users see nothing there (no teaser text beyond the existing paywall entry).
  - Session-only cache.
  - Tests of the display model for the four entitlement states. Mac: the `ios` job.

### M7-T35 iOS: Explore, best-rated roasters and filters by roaster or country (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T32, M4-T25
- implements: ADR 0053 point 8; docs/04 F4
- acceptance:
  - Explore gains "Roasters": the best-rated roasters (optionally per country, from the `GET /roaster_countries` pick list; requests carry the server `country_id` only), a roaster's beans ranked, and the rankings filter "roaster".
  - The five-rater rule as the server returns it; no number computed on the device.
  - Free and expired users see the locked state.
  - VoiceOver ("Rank 1, <roaster>, overall 8.4"). Mac: the `ios` job.

### M7-T36 Human: deploy part 3 to dev and check it on a device
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T33, T34, T35, M4-T31)
- owner: human
- needs: human.
  - Approve the dev deploy containing T33.
  - After the next nightly run, check "Roaster says" and the roaster rankings with a sandbox or trial account, and their absence for a free account.
  - Expected cost: cents.
- depends: M7-T33, M7-T34, M7-T35, M4-T31
- acceptance:
  - The owner's report; fix tasks.

### M7-T37 Script: fetch the English reference descriptions (varieties and processes)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it collects whole CoffeeDB lists to keep and bundle their text, which is a copy.
- owner: backend-engineer
- needs: human, to run it only. The script needs a CoffeeDB key from the environment (the owner's, or the lead's with the owner's OK); the key never enters the repo or a log.
- depends: M7-T5, M7-T19
- implements: ADR 0053 point 9 (owner decision of 2026-12-01: bundled, translated once at development time)
- acceptance:
  - `scripts/coffeedb-reference/fetch.mjs`:
    - reads `/v1/varieties` and `/v1/processing-methods` with the T5 client rules (fixed origin, deadline, no redirects);
    - maps each id to our variety or process id through `contracts/mappings/coffeedb/v1`;
    - writes the English texts with their sha256 to a path outside the repository (the input of T38). An unmapped id is listed and skipped.
  - `--check <file>` compares the current English texts with the hashes in `contracts/reference/descriptions.v<N>.json` and prints the changed, added and removed ids (the lead runs it monthly; a change means a new file version).
  - Tests with a fake fetch; no CoffeeDB text is committed by this task.

### M7-T38 Translate the reference descriptions into German and bundle them
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: bundling CoffeeDB text keeps it longer than 24 hours.
- owner: a general agent (translation), with contract-keeper for the file's schema and tests
- depends: M7-T37, M7-T66, M7-T67
- implements: ADR 0053 points 9 and 9b; ADR 0034 and ADR 0050 (reference data)
- acceptance:
  - The plaintext `contracts/reference/descriptions.v1.json` (`kind`, `format_version` 1, `vocabulary_version` 5, `source: coffeedb`, the credit "Data by coffeeDB"; per variety id and per process id the English source, the German text and the sha256 of the English source; only ids of the mapping) is made and reviewed locally and is **never committed**. Only these are committed:
    - `descriptions.v1.json.age`, encrypted to the public recipient of T66;
    - `descriptions.v1.json.sha256` (the plaintext's hash);
    - `descriptions.v1.sha256.json` (ids and English-source hashes, for T37's `--check`).
    - The English source text of the 195 descriptions is never in the repository in plaintext. T67's guard passes.
  - Review evidence in the PR body: the plaintext sha256, the reviewer agent, its findings and the schema test's result on the plaintext.
  - The app works without the decrypted file (T39: a card without descriptions).
  - Every description has a German text. Terms are consistent with the labels in `contracts/i18n/de.json` (for example the process and variety names), and German coffee terms are used (Aufbereitung, gewaschen, Naturaufbereitung, Röstgrad, and so on).
  - A second agent reviews the German and records the review in the PR. The translation is done once, at development time: no Amazon Translate and no runtime translation.
  - A schema and a test (`scripts/reference-descriptions.test.mjs` or in `contracts/test/`) that runs on the plaintext when present (locally, and in the decrypting jobs) and skips with a notice when not: every id exists in vocabulary v5; both texts are non-empty; no markup; the credit is present.
  - Licence note in the PR: CoffeeDB's terms do not mention translations; the owner's reported approval covers "more information about bean and roasting characteristics" (ADR 0053 Context); the credit is kept.
  - Stands alone (contract data).

### M7-T39 iOS: descriptions on the reference card (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it shows the bundled descriptions of T38, which are not built.
- owner: ios-engineer
- depends: M7-T38, M7-T69
- implements: ADR 0053 points 9 and 9b; ADR 0050
- acceptance:
  - The app bundles the decrypted `descriptions.v1.json` only when it exists: a script build phase copies it (T69), never a file reference, so builds without the key still pass. Decoding is defensive, as for `taste.v1.json`: a broken or newer file shows nothing.
  - The reference card shows the bag's variety and process descriptions (the effective attributes of ADR 0052): German for a German locale, English otherwise where the file has it, with "Data by coffeeDB". A missing file, or a missing language for the locale, shows the card without descriptions (tests for both).
  - No route and no network: it works offline.
  - Free tier. Mac: the `ios` job.

### M7-T40 Contract: vocabulary v6 draft from CoffeeDB frequencies
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: contract-keeper
- depends: M7-T21
- implements: ADR 0053 point 9; `contracts/README.md` "Publishing a version"
- acceptance:
  - From the unmapped counts of the dev import (T21's run log, or a local dry-run report), a draft `vocabulary/v6/` (status `draft`; v1 to v5 untouched) proposes:
    - a decaf attribute (a list, for example `caffeine`: `regular`, `decaf`, `unknown`);
    - the process and variety ids that cover the most unmapped lots;
    - labels in en and de.
  - A `CHANGELOG.md` entry with the counts behind each id. A draft `mappings/coffeedb/v2/` naming version 6.
  - Not published. No API change yet.

### M7-T41 Human: approve vocabulary v6
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T40)
- owner: human
- needs: human. The owner reviews the draft lists and labels and approves them or asks for changes. No cost.
- depends: M7-T40
- acceptance:
  - The owner's approval is recorded on the issue and in the CHANGELOG.

### M7-T42 Contract: publish v6 and follow it in the API
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T41)
- owner: contract-keeper
- depends: M7-T41
- implements: `contracts/README.md` "Publishing a version"
- acceptance:
  - v6 published and locked. `VocabularyVersion.maximum: 6`. `BeanAttributes` gains the decaf field if approved. Enums extended. Mapping v2 published.
  - The backend regenerates and accepts 1 to 6.
  - Deploy order note: backend before app.
  - Stands alone (contract).

### M7-T43 iOS: bundle v6 and the new pickers
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (waits for T42)
- owner: ios-engineer
- depends: M7-T42
- implements: ADR 0053 point 9
- acceptance:
  - The app bundles v6.
  - The describe and confirm screens and the bag override (ADR 0052) offer the new ids and the decaf picker.
  - The reference card handles the new ids (no group: nothing shown).
  - Mac: the `ios` job.

### M7-T44 Backend: city coordinates from a bundled GeoNames table
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: city geocoding of all roasters needs the whole list.
- owner: backend-engineer
- depends: M7-T6
- implements: ADR 0053, location decision (b)
- acceptance:
  - The lead first records in the PR the GeoNames licence text (CC BY 4.0) and the file used (`cities500` or `cities1000`), as checked on geonames.org.
  - `scripts/geonames/convert.mjs <dump>` writes a compact table: name, ASCII name, alternate names in the Latin script, country code, latitude and longitude rounded to 0.01. Only the countries that have roasters, so the table stays small. The GeoNames dump itself is never committed (it stays outside the repository, like the CQI and recipe sources).
  - The converted table lives at `backend/data/geonames-cities.v1.json` with a header naming the source file, its download date and the licence. It is bundled into the import Lambda only (not the API Lambda, not the app). A test checks its shape and that it holds no other field.
  - The GeoNames credit ("Contains data from GeoNames, CC BY 4.0", linked) is shown on the Settings "Data sources" row of T17 (its placeholder is switched on here or in the iOS task that ships the location list, T49).
  - The import matches each roaster's city plus `country_code` (normalised, alternate names) and stores the rounded coordinate on the roaster item, with `coordinate_source: geonames`.
  - Misses are counted in the run log, and a dry-run report lists the match rate for DE, AT and CH.
  - Tests: Nürnberg and Nuremberg, a district, an ambiguous name within one country (the most populous wins), a miss.

### M7-T45 Backend: Nominatim fallback for unmatched cities (flag off)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: a fallback of T44, which needs the whole list.
- owner: backend-engineer
- depends: M7-T44
- implements: ADR 0053, location decision (b2)
- acceptance:
  - Behind the stage setting `nominatimFallbackEnabled` (default false).
  - For a city GeoNames did not match, the import calls the public Nominatim search once:
    - at most 1 request a second, a few dozen per run at most;
    - a User-Agent that identifies the application with the operator contact from configuration;
    - city plus country only; no user data.
    - The result is cached on the roaster item with `coordinate_source: nominatim` and asked again only when the city changes.
  - The PR records the reading of the OSMF Geocoding Guideline and the Nominatim usage policy. Turning the flag on in a stage is a deploy (human), and only after that record says stored results are acceptable (ADR 0053 open item 5; share-alike UNVERIFIED until then).
  - Tests with a fake server: rate limit, caching, a miss, a 429.

### M7-T46 Contract: the roaster index route (free, no parameters)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: the index is the whole roaster list.
- owner: contract-keeper
- depends: M7-T3
- implements: ADR 0053, location decision (d), point 11 (highlight flag); ADR 0045
- acceptance:
  - `GET /roasters/index` takes no query or path parameter. A test fails if a parameter is ever added, so no position can be sent.
  - Each item: `roaster_id`, `name` and `city` (`coffeedb` text), `country_id` (server id) and a read-only `country_code` (response only), `lat_e2` and `lon_e2` (integers, hundredths of a degree, bounded, optional when unmatched), `has_offers` (boolean).
  - The contract lint and `scripts/check-no-free-text.sh` pass. Free. Stands alone (contract).

### M7-T47 Backend: roaster index route
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: serves the whole roaster list.
- owner: backend-engineer
- depends: M7-T44, M7-T46
- implements: ADR 0053, location decision (d)
- acceptance:
  - Served from precomputed index items written by the import (at most a few item reads), with a cache header of one day.
  - `has_offers` is true when the roaster has an available, not archived lot.
  - Tests: the shape, an unmatched roaster with no coordinates.

### M7-T48 Infra: the index route
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: wires the removed index route.
- owner: infra-engineer
- depends: M7-T47
- implements: ADR 0053
- acceptance:
  - The route is wired with the app authorizer.
  - Template tests and `cdk synth` pass. Not deployed.

### M7-T49 iOS: "Roasters near you" by city distance (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: needs the whole roaster list on the phone.
- owner: ios-engineer
- needs: human. CoffeeDB allows the roaster index on devices (T2, question 4).
- depends: M7-T48, M7-T16, M7-T2
- implements: ADR 0053, location decision; ADR 0045
- acceptance:
  - The app downloads the index (refreshed at most daily, kept in the app's caches, deleted by "Remove local data" and account deletion).
  - It computes distances on the device from the one position the nearby search already uses, filters by the roaster radius setting (vocabulary v4), and always lists roasters in the user's own city.
  - It shows "<city>, about N km" (whole kilometres; under 5 km "in or near <city>"), never a map pin.
  - A tap opens the roaster view (T55) with "Find on the map", which runs the existing MapKit search for the name near the city.
  - No request carries a position (a test over the API client calls).
  - Free. Mac: the `ios` job.

### M7-T50 Contract: roaster offers routes (free and paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: contract-keeper
- depends: M7-T20, M7-T46
- implements: ADR 0053 point 11 (owner request of 2026-12-01, later); ADR 0046
- acceptance:
  - Free: `GET /roasters/{roaster_id}/offers`, paged. Each offer has:
    - `catalogue_coffee_id`, `name` (`coffeedb` text), prefill `BeanAttributes` ids;
    - optional `price` (a decimal 0.01 to 10,000, no `multipleOf`), `currency` (`^[A-Z]{3}$`) and `price_as_of` (date), always together or none;
    - `product_url` (response-only `coffeedb` text, the roaster's own link);
    - `coffeedb_url`.
  - `Bean.roaster` and `GET /roasters/{roaster_id}` (a new read of one roaster for the roaster view) carry `has_offers`.
  - Descriptions (ADR 0053 point 9a): `GET /roasters/{roaster_id}` and each offer carry an optional `description` object: `source_text` (the roaster's own text), optional `german_text`, and, with it, `translation` (`x-api-enum`: `reviewed` for Claude's reviewed roaster translations, `machine` for Amazon Translate's lot translations). Both texts are response-only `coffeedb` text with a `maxLength` set here; the lint's per-source limit is raised for these two fields only, with a test.
  - Paid: `GET /roasters/{roaster_id}/offers/community`, paged with the same order. Per offer, `catalogue_coffee_id` and, when a bean exists and has 5 or more raters, `overall` and `raters`; otherwise a per-item `status` `not_enough_ratings`. 403 `entitlement_required` for free and expired users.
  - Only server ids in requests. The contract lint and `scripts/check-no-free-text.sh` pass. Stands alone (contract).

### M7-T51 Backend: offer fields in the coffee import
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it only adds fields to the import; offers by lookup would be re-planned with T50.
- owner: backend-engineer
- depends: M7-T21, M7-T50
- implements: ADR 0053 points 3 and 11
- acceptance:
  - For available, not archived lots only, the import stores price, currency, `product_url` and our fetch date.
  - It drops the price (keeping the link) when the currency is missing, the price is 0, or the price is outside a plausible range per currency. That table is a constant in backend code (`backend/src/coffeedb/`), tested; it is not vocabulary and not a contract file, and it stays out of `contracts/`.
  - It clears the fields when a lot becomes unavailable or archived.
  - `product_url` is stored unchanged, never rewritten; a test that no code path alters it (no affiliate or tracking parameters).

### M7-T52 Backend: free offers route and the roaster read
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T51
- implements: ADR 0053 point 11
- acceptance:
  - `GET /roasters/{roaster_id}` and `/offers` are served from `CDB#` items; free for every signed-in user.
  - A price fetched more than 7 days ago is omitted (the link stays). Tested with an injected clock.
  - No aggregate is read by these routes (structural test).

### M7-T53 Backend: paid offers with community scores
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: backend-engineer
- depends: M7-T52, M4-T11
- implements: ADR 0053 point 11; ADR 0046 points 5 and 6; invariant 4
- acceptance:
  - `requirePaid` first (403 for free and expired).
  - For each offer of the page, the bean is found by the catalogue-coffee pointer (T23) and its overall is read through `readAggregate` only. At 4 raters: `not_enough_ratings` and no number; at 5: `overall` and `raters`. Tests at 4 and 5, stale, and no bean.
  - Up to one aggregate read per offer (at most 100 a page); the cost line goes in the PR.

### M7-T54 Infra: offers and roaster routes
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: infra-engineer
- depends: M7-T52, M7-T53
- implements: ADR 0053 point 11
- acceptance:
  - Routes wired.
  - Template tests and `cdk synth` pass. Not deployed.

### M7-T55 iOS: the roaster view with the CoffeeDB highlight and current offers (free)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T52, M7-T16, M7-T61
- implements: ADR 0053 points 9a and 11
- acceptance:
  - A roaster view opens from a bean's roaster (T16) and, later, from the index (T49).
  - Roaster and offer descriptions: the German text first for a German device locale, otherwise the roaster's own text. A `machine` translation is labelled "Machine-translated" and a `reviewed` one "Translated" (catalogue strings), the source text is one tap away, and "Data by coffeeDB" sits beside every description. All of it is shown with `Text(verbatim:)`.
  - It shows: name, city, country, website, the CoffeeDB highlight (a badge or accent from the theme with the words "Data by coffeeDB" linked), and the current offers.
  - Each offer shows its name and attributes, and the price with its currency and "as of <date>" when present, otherwise only "At the roaster's shop" opening `product_url` in Safari. Each offer carries its "Data by coffeeDB" credit.
  - No price conversion and no affiliate link.
  - Free tier for every user.
  - en and de; VoiceOver reads "<coffee>, 18.60 euros, as of 30 November". Mac: the `ios` job.

### M7-T56 iOS: community scores beside the offers (paid)
- status: blocked (parked until the own database is in use, ADR 0061)
- owner: ios-engineer
- depends: M7-T55, M7-T53, M4-T18
- implements: ADR 0053 point 11; ADR 0046
- acceptance:
  - For trial and subscribed users the roaster view reads the paid route and shows "rated 8.1 by 14 drinkers" beside each offer that has one, and "not enough ratings yet" otherwise.
  - Free and expired users see only the offers (no score, and the existing paywall entry at most once per screen).
  - The score is never merged with the roaster's data.
  - Tests of the display model for the four entitlement states. Mac: the `ios` job.

### M7-T57 iOS: highlight CoffeeDB roasters in the nearby section (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: matching roasters in the nearby list needs the whole list.
- owner: ios-engineer
- needs: human. CoffeeDB allows the offline index (T2, question 4).
- depends: M7-T49, M7-T55
- implements: ADR 0053 point 11; ADR 0045 (results never stored or sent)
- acceptance:
  - The nearby roaster tiles of ADR 0045 are matched on the device against the downloaded index: normalised name (the ADR 0045 rule) plus the placemark's locality and country.
  - A matched tile gets the CoffeeDB highlight (and an "offers" mark when `has_offers`) and opens the roaster view. Unmatched tiles are unchanged.
  - Nothing about a MapKit result is stored or sent (a test over the API client calls and the store).
  - VoiceOver says "known to coffeeDB". Mac: the `ios` job.

### M7-T58 Human: deploy location and offers to dev and check them on a device
- status: blocked (parked until the own database is in use, ADR 0061; its location checks are dropped by ADR 0067, only the offers could be re-planned)
- owner: human
- needs: human.
  - Approve the dev deploy containing T48 and T54.
  - On the phone, check "Roasters near you" (distances, the city wording, the MapKit step), the highlight, the offers with dated prices or links, and the paid scores with a trial account and their absence with a free one.
  - If the GeoNames match rate for DE, AT and CH is below 90%, decide on the Nominatim flag (after the lead's OSMF record) or on Amazon Location (a cost decision).
  - Expected cost: cents.
- depends: M7-T48, M7-T49, M7-T54, M7-T55, M7-T56, M7-T57
- acceptance:
  - The owner's report; fix tasks.

### M7-T59 Experiment: prefill after a barcode scan (idea D), measured, no app change
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it measures against the imported coffees.
- owner: backend-engineer
- depends: M7-T21, M7-T12
- implements: ADR 0053 point 10
- acceptance:
  - A dry-run report (an operator-invoked mode of the import function or a script against a table export) matches the Open Food Facts product names of catalogue beans whose brand is linked against that roaster's imported coffees. It reports counts of high (0.75 or more), medium and low matches on the same scale CoffeeDB describes.
  - Counts only, no names in the output.
  - A short note in the PR proposes whether to build the prefill. Nothing in the app changes.

### M7-T60 Later: Explore list of coffees on sale from German roasters (paid)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: a cross-roaster list means walking the catalogue.
- owner: planner
- depends: M7-T58
- implements: ADR 0053 point 10
- acceptance:
  - A plan (tasks in this milestone) for a cross-roaster list of current offers from roasters in DE in the paid Explore. Prices only with their date, or the `product_url` link only; no affiliate links; no currency conversion. It reuses the offer fields of T51.

### M7-T61 Backend: import roaster and lot descriptions; Amazon Translate for lots only
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: imports and stores CoffeeDB text.
- owner: backend-engineer
- depends: M7-T6, M7-T21, M7-T50
- implements: ADR 0053 point 9a (owner, 2026-12-01, about 18:40; the lot translation cost is approved)
- acceptance:
  - The import stores each roaster's and each enriched lot's description in its source language (cleaned like other `coffeedb` text, length-limited, never logged), with the sha256 of the source text.
  - Roasters (no Amazon call ever, a test):
    - the German text comes from the roaster file of T65, looked up by CoffeeDB roaster id and source hash. The file is committed only encrypted and decrypted into the import bundle by the deploy (T68, ADR 0053 point 9b);
    - **a missing roaster file is a normal state.** No German roaster text is stored, roasters show their own text, and nothing fails. The tests cover the no-file case, so T61 and T55 work without T65;
    - on a hash match it is stored with `translation: reviewed`;
    - on a mismatch (the roaster changed its text) the German text is marked stale and not served, so the app shows the roaster's own text;
    - the run log counts stale and missing roaster translations.
  - Lots, the Amazon Translate step:
    - calls Amazon Translate `TranslateText` (AWS SDK, eu-central-1, target `de`) only for a text that is new or whose hash changed;
    - skips text that is already German (the roaster's country is DE, AT or CH, or a simple language check) and empty text;
    - stores `german_text`, `translation: machine` and the hash it was made from beside the source.
    - It is idempotent: a second run on unchanged data makes no call (test).
  - Caps: a per-run character cap and a monthly character cap (stage configuration). The monthly count is kept in `CDB#STATE`. At a cap the run stops translating, logs a fixed status and leaves the texts untranslated (shown in the source language). Tests at each cap and across the month boundary.
  - The run log gains `characters_translated`, `texts_translated` and `texts_skipped` (counts only).
  - It changes stored item shapes (the `CDB#STATE` monthly counter, the new description fields), so it is reviewed together with its docs/05 Data model update and is its own PR (not batched with T62).
  - Lot text is not personal data. The PR notes that AWS may use Translate content to improve the service unless the owner sets an AWS Organizations AI opt-out policy, which is an account-level owner setting, not this repository's (invariant 9).
  - Tasting notes are not translated (they map to categories).
  - Tests with a fake translator client; no real call.
  - docs/05 Data model updated.

### M7-T62 Infra: Translate permission for the import role; cost line
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no import role and nothing to translate at import.
- owner: infra-engineer
- depends: M7-T61, M7-T9
- implements: ADR 0053 point 9a; CLAUDE.md invariants 5 and 6
- acceptance:
  - The import Lambda's role (only that role) gets `translate:TranslateText` on resource `*`, because the action supports no resource-level ARN. The policy's comment says why. It has the condition `aws:RequestedRegion` = `eu-central-1`.
  - Template tests: no other role has any `translate:` action; the statement has the region condition; no fixed-fee resource is added.
  - The caps of T61 are stage settings with defaults in `infra/src/config.ts`.
  - docs/06 gains the Amazon Translate line for lot descriptions only (owner-approved; one-off about USD 9 for the EUR enriched lots to about USD 27 for all enriched lots, then about USD 1 a month expected; roaster descriptions cost nothing, Claude translates them, T65; price about USD 15 per million characters UNVERIFIED; the free allowance on the shared account unknown) and notes that AWS Budgets (docs/06: alerts at 10, 25 and 50 USD; M5 scope; only a naming guard exists in `infra/src/guards.ts`) should include it when M5 builds them.
  - Nothing is deployed (the owner's deploys stay gated).

### M7-T63 iOS: roasters within 100 km shown first and highlighted, with their offers (free)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: needs the whole roaster list on the phone; CoffeeDB is to be told (T2).
- owner: ios-engineer
- depends: M7-T49, M7-T55, M7-T57
- implements: ADR 0053 point 10 (the 100 km commitment to CoffeeDB, "presented", owner clarification of 2026-12-01 at about 18:50); ADR 0045
- acceptance:
  - Roasters known to CoffeeDB within 100 km of the user (city-level distance) are shown first and highlighted, with "Data by coffeeDB" and their offers (T55), in the nearby section and the roaster list.
  - The distance is computed on the device from the downloaded roaster index and one device position, only while the app is open. It uses the existing "when in use" permission of the nearby feature: no push or local notification, no background location, no region monitoring, no new permission or App Privacy answer. No request carries a position (a test over the API client calls).
  - The 100 km radius is a constant in `ios/Cupmark/Nearby/NearbyRules.swift`. A unit test pins it to the meters of the 100 km entry of vocabulary v4's `roaster_radii`.
  - Text (en, de) says the distance is to the roaster's city. Free tier. Mac: the `ios` job.

### M7-T64 Affiliate links on CoffeeDB offers
- status: blocked (parked until the own database is in use, ADR 0061); before: blocked (owner: written affiliate terms with CoffeeDB)
- owner: human first, then planner
- needs: human. The owner reports CoffeeDB granted an affiliate system in principle, with the commission and the terms to be negotiated. Needed: the written agreement attached to #242 (commission, which links, tracking parameters allowed, disclosure). docs/03 lists affiliate links as out of scope for version 1, so the owner changes that line. Until then no affiliate link or tracking parameter is put on any CoffeeDB coffee link, and `product_url` stays unchanged (T51's test).
- depends: M7-T2, M7-T55
- implements: ADR 0053 point 10
- acceptance:
  - The written terms are on #242 and quoted in ADR 0053 (an addendum), and docs/03 is changed by the owner. Then the planner plans the tasks: the link format, the disclosure in the app, the counters (ADR 0043 placements) and the privacy text.

### M7-T65 Translate the roaster descriptions into German (reviewed data file)
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: translating all roaster descriptions needs the whole list and keeps their text.
- owner: a general agent (translation), with a second agent reviewing; backend-engineer for the file's schema and test
- needs: human, only to fetch the English texts with a CoffeeDB key (as T37).
- depends: M7-T6, M7-T37, M7-T66, M7-T67, M7-T68
- implements: ADR 0053 points 9a and 9b (owner, 2026-12-01: stable texts are translated by Claude as reviewed, versioned data files, committed encrypted)
- acceptance:
  - The T37 script gains a roaster mode. It writes the CoffeeDB roaster id, the English description and its sha256 to a path outside the repository.
  - The translator writes `roaster-descriptions.de.v1.json`: per CoffeeDB roaster id, the sha256 of the English source and the German text. The English text is never committed.
  - A second agent reviews the German in plaintext, before encryption (coffee terms, consistency with `contracts/i18n/de.json`, nothing added or dropped). The PR body records the plaintext sha256, the reviewer and the findings.
  - A schema and a test that run on the plaintext when present and skip otherwise: every entry has a 64-hex hash and non-empty German text with no markup.
  - The repository is public (a recorded fact, checked 2026-12-01). Only these are committed:
    - `backend/data/roaster-descriptions.de.v1.json.age` (encrypted to T66's public recipient);
    - its `.sha256` (the plaintext's hash).
    - The plaintext path is git-ignored, and T67's guard passes.
  - T68 decrypts the file in the deploy and bundles it into the import Lambda only.
  - The import (T61) still treats a missing file as normal.
  - The stale rule (ADR 0053 point 9a) is applied by T61. A periodic translation PR (monthly, or when the run log's stale count passes 25) makes the next encrypted version (`v2`, and on).

### M7-T66 Human: create the age key pair for the encrypted data files
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: no CoffeeDB-derived files are committed, so nothing needs a key.
- owner: human
- needs: human.
  - Create one `age` key pair (`age-keygen`) on the owner's machine.
  - Give the lead only the public key (`age1...`). The lead commits it as `scripts/encrypted-data/recipient.txt`.
  - Store the private key as the GitHub Actions environment secret `CUPMARK_DATA_AGE_KEY` in `dev` and in `prod`, and as an Xcode Cloud workflow environment variable of the same name, marked secret.
  - Keep a backup in the password manager. Never put the private key in the repository, a chat, an issue or a log.
  - Losing it is cheap: re-encrypt the translations to a new key.
  - Rotation means re-encrypting; old versions in git history stay readable with the old key (ADR 0053 point 9b).
  - No cost.
- depends: M7-T1
- acceptance:
  - The public key is on the issue (or in a PR). The owner reports that the three secrets exist (names only).

### M7-T67 Guard: no plaintext CoffeeDB-derived text in the repository
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: it guards the derived files of T38 and T65, which are not made.
- owner: infra-engineer
- depends: M7-T1
- implements: ADR 0053 point 9b; CLAUDE.md invariant 8
- acceptance:
  - `.gitignore` lists the plaintext paths: `contracts/reference/descriptions.v*.json`, `backend/data/roaster-descriptions.de.v*.json`, and the decrypted outputs.
  - `scripts/check-encrypted-data.mjs` runs in CI (`ci.yml`). It fails if:
    - a plaintext file of those names is tracked;
    - a `*.age` file lacks the age header (`age-encryption.org/v1`);
    - a `*.age` file has no `.sha256` beside it;
    - `scripts/encrypted-data/recipient.txt` is not a single valid `age1` recipient;
    - any file holds something that looks like an age private key (`AGE-SECRET-KEY-`).
  - A node test builds a temporary tree for each case.
  - `scripts/encrypted-data/encrypt.sh <plaintext>` encrypts to the committed recipient and writes the `.sha256`. It needs no secret.

### M7-T68 CI: decrypt in the deploy workflow before the backend bundle
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there are no encrypted CoffeeDB files and no import bundle.
- owner: infra-engineer
- depends: M7-T67
- implements: ADR 0053 point 9b
- acceptance:
  - In `.github/workflows/deploy.yml`, the dev and prod jobs get a step before "Build backend bundles" that runs `scripts/encrypted-data/decrypt.sh`:
    - it installs `age` from a pinned release checked against its sha256;
    - it decrypts every `backend/data/*.age` with `CUPMARK_DATA_AGE_KEY`, from the job's environment;
    - it checks each plaintext against its `.sha256`.
  - `backend/scripts/build.ts` copies the decrypted `backend/data/roaster-descriptions.de.v*.json` into the `coffeedb-import` bundle only. A test checks that no other bundle gets it.
  - Rules:
    - no `.age` files: nothing happens;
    - in the deploy jobs, `.age` files with a missing secret, a failed decryption or a hash mismatch fail the job loudly before anything is built or deployed;
    - `ci.yml` never decrypts, and the backend tests pass without the plaintext.
  - A script test uses a throwaway key pair made in the test (never committed): the success path, the wrong key, a tampered file, the missing secret.
  - The secret is never echoed (`::add-mask::`); third-party actions stay pinned.
  - Nothing is deployed by this task.

### M7-T69 CI: decrypt in the Xcode Cloud build; copy the file into the app only if present
- status: removed (2026-12-05, superseded by ADR 0067)
- reason: there is no encrypted file to put into the app.
- owner: infra-engineer (with ios-engineer for the build phase)
- depends: M7-T67
- implements: ADR 0053 point 9b; ADR 0036 (Xcode Cloud is the TestFlight route)
- acceptance:
  - `ios/ci_scripts/ci_post_clone.sh`, which Xcode Cloud runs from the `ci_scripts` folder next to `ios/Cupmark.xcodeproj`:
    - installs `age` (pinned release, checked against its sha256);
    - decrypts `contracts/reference/descriptions.v1.json.age` with `CUPMARK_DATA_AGE_KEY` and checks the `.sha256`;
    - fails the build loudly on a missing secret, a decryption failure or a mismatch when the `.age` file exists.
  - The app target has a script build phase that copies the decrypted `descriptions.v1.json` into the bundle only if it exists. No Xcode file reference to it, so the GitHub `ios` job, forks and Dependabot builds pass without the key.
  - Tests: the script on Linux with a throwaway key; a unit test that the app works without the file (T39).
  - `needs-mac-verification` until a macOS run passes. The first Xcode Cloud build with the secret is checked by the owner (the next TestFlight build).

### M7 Proposed additions (not in the queue; the owner or lead decides)
- **A picture for a catalogue coffee** from a cache of at most 24 hours (it replaces the removed T24; needs a new decision).
- **A "hide" setting for one roaster or coffee** for a roaster's takedown request: the cache expires by itself, but a kept coffee name stays.
- **A roaster on a scanned coffee by lookup** (operator brand links without the name matching of T11; the contract of T4 and T70 exists).
- **One roaster's current offers by lookup** (a smaller re-plan of T50 and T52 to T56).
- **Roaster logos:** not used; they belong to the roasters.
- **Hide roasters with nothing on offer** if CoffeeDB's roaster record carries a count of offered coffees (ADR 0070 point 1.5; M7-T81 reports whether it does).
- **The roaster's website on the browse roaster page** (needs a one-roaster route; ADR 0070 point 2.3).
- **"Put on my shelf" from "Browse roasters"** (the pick flow's confirm screen from a browsed coffee; browse is read-only by ADR 0070).

### M7 Offered coffees, Explore on the title screen, browse and near me (owner, 2026-12-06; ADR 0070)

The owner's three requests of 2026-12-06, after the pick flow on his phone in dev: only offered coffees; Explore as a section of the title screen that browses specialty roasters; roasters within 100 km. Design: ADR 0070 (lead, ADR 0014; pay-per-request cents, no owner cost decision). Every task names its batch (`- batch:`), as in M8 (ADR 0063):

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M7-T80 | first; everything below waits for it |
| server-browse | M7-T81, T82, T83 | offered-only coffee lists, roaster pages of 200, the GeoNames city table |
| alone (deploy) | M7-T84 | dev deploy of the server by the Mac lead (ADR 0054) |
| ios-browse | M7-T85 to T88, M7-T79, M2-T171 | one full UI run for the batch (`scripts/local-check.sh --ui-full`) |
| alone (store and sync) | M7-T78 | unchanged, not in a batch |
| alone (human) | M7-T89, T90 | the phone check; #37 and #242 |

### M7-T80 Contract: offered-only coffee lists; roaster pages up to 200
- status: in-progress
- note: contract-keeper, 2026-12-06: API 0.24.0 on `task/m7-t80-contract-offered`. Offered-only wording on `GET /roasters/{roaster_id}/coffees`, `GET /catalogue_coffees/{id}` keeps `available: false` and says so, `GET /roasters` takes its own `RoasterLimitQuery` (1 to 200, default 50), `RoasterPage.items` `maxItems` 200; `LimitQuery` unchanged. Backend zod and Swift types regenerated. Additive, no vocabulary change. Waits for the `reviewer`. The server's `parseLimit` and the app's `APIClient.limitRange` still stop at 100 until M7-T82 and the ios-browse tasks.
- owner: contract-keeper
- batch: alone (contract)
- depends: none
- implements: ADR 0070 points 1.1, 1.2 and 3.4
- acceptance:
  - `GET /roasters/{roaster_id}/coffees`: the description says only coffees the roaster offers are listed (not available and archived are left out), pages are full except at the end of the list or after the server's bounded read-on (ADR 0070 point 1.3, with `next_cursor` set), and `available` is always `true` in a list answer (kept so 0.22.0 clients decode). A roaster with nothing on offer answers an empty page.
  - `GET /catalogue_coffees/{id}` keeps answering `available: false` for a coffee no longer offered or archived; its wording says so explicitly.
  - `GET /roasters` takes its own `limit` parameter, 1 to 200 (default 50); `RoasterPage.items` `maxItems` 200. The shared `LimitQuery` is unchanged for every other route.
  - The version is the next minor after `main` (M8-T1 took 0.23.0); `CHANGELOG` entry; the contract lint, `findAggregateCounters` and `scripts/check-no-free-text.sh` pass. Generated types (backend zod, iOS) regenerated with `check:generated`. Stands alone (contract).

### M7-T89 Human: check browse, near me and offered-only lists on the phone
- status: blocked (owner action; waits for M7-T84 and the ios-browse batch)
- owner: human
- batch: alone (human)
- needs: human. On a TestFlight build with the dev switch on: the Explore section's place on the title screen and its three rows; "Browse roasters" to a roaster's offered coffees; a pick-flow coffee list without "no longer offered" entries; "Roasters near me" in Munich (Germany and Austria read; distances; the unrecognised group); Settings without Explore; en and de. Also say whether your local roasters are in CoffeeDB's Germany list at all. Also: swipe back from the left edge, starting on the bag title, still goes back (M2-T171). A `human` issue with this checklist is opened when actionable.
- depends: M7-T84, M7-T85, M7-T86, M7-T88
- implements: ADR 0070
- acceptance:
  - The owner reports each step as pass, or a fix task exists for each failure.

### M7-T90 Human: the privacy delta to the lawyer (#37) and the near-me question to CoffeeDB (#242)
- status: blocked (owner action; actionable when M7-T88 is merged)
- owner: human
- batch: alone (human)
- needs: human. (1) Pass the lines of `docs/design/privacy-lawyer-checklist.md` added by M7-T88 (the near-me sentence, browse and near-me in the CoffeeDB paragraph, the GeoNames credit) to the lawyer on #37. (2) Add to the next message to CoffeeDB on #242: may the app read one country's full roaster list when a person opens "Roasters near me", held for that screen only, through our 24-hour cache (ADR 0070 point 3.3)? Neither blocks dev work; both are needed before the production switch (M7-T77).
- depends: M7-T88
- implements: ADR 0070 points 3.3 and 3.8
- acceptance:
  - The lawyer's answer and CoffeeDB's reply are recorded on the issues and in ADR 0070; each change they ask for becomes a task.

### M7-T103 Dev deploy and phone check of "New today"
- status: blocked (needs the dev deploy by the Mac lead after M7-T100 and T101; then owner action)
- owner: human
- depends: M7-T101, M7-T102
- acceptance:
  - Read-only `cdk diff`, dev deploy (ADR 0054); the lead sets `/cupmark/dev/coffeedb-daily-enabled` to `on` (standard parameter, no fee). Then one at a time on the phone: three German coffees show; the same three after reopening; a tap opens the coffee page; Add to shelf works; the section is gone when the lookup is off.

### M7-T96 Human: check pictures and Add to shelf on the phone
- status: blocked (owner action; waits for M7-T94, T95 and a dev deploy of M7-T93)
- owner: human
- depends: M7-T94, T95
- acceptance:
  - One at a time on the phone: pictures show next to coffees; none in Low Data Mode; Add to shelf puts the bag on the shelf; the credit is next to each picture.

### Owner phone check of 2026-12-08: names, mark and texts (M7-T112 to T120)

| Batch | Tasks | Notes |
| --- | --- | --- |
| ios-methods (the next app batch) | M9-T5, M9-T6, M9-T7, M7-T112, M7-T113, M7-T114 | six tasks; M14-T17 moves to the batch after, with M14-T21 and M2-T174 |
| alone (contract) | M7-T115 | runs in parallel with iOS work |
| server (backend, infra) | M7-T116, M7-T117 | stands alone; runs in parallel with iOS work |
| alone (deploy) | M7-T118 | dev deploy by the Mac lead |
| an app batch after the deploy | M7-T119 | the roaster's text on the coffee page |
| alone (human) | M7-T120 | phone check; release stays gated on #242 |

### M7-T120 Human: check the names, the mark and the texts on the phone
- status: blocked (owner action; waits for M7-T112 to T114 and M7-T119)
- owner: human
- depends: M7-T112, M7-T113, M7-T114, M7-T118, M7-T119
- implements: owner phone check of 2026-12-08; ADR 0076
- needs: human: check on the phone; and, before any release with the roaster's text on in prod, CoffeeDB's written answer on commercial use (issue #242), which is the open licence risk.
- acceptance:
  - A GitHub issue with the label `human` lists: the two new names; the new mark; some explanations in German and English; the roaster's text on a few coffees (original language, readable, roaster named).
  - The question to CoffeeDB on #242 names the descriptions. Prod keeps `descriptions-enabled` off until the answer is there (part of M7-T77).

### Owner request of 2026-12-08: one set of roasters near you, no Explore section (M7-T121 to T126)

The owner's words: "in the \"Röstereien in der Nähe\" - can you also include any coffee db results that match the distance and include apple map results in the 50/100 lists? when double use coffeedb. so the labels become \"Roasters near you\", \"More Artisans\" and the globe. that way we can get rid of the section explore". Recorded as the ADR 0070 addendum of 2026-12-08.

**Confirmed by the owner (2026-12-08):** "More Artisans" opens the longer list of roasters further away (the 50/100 km lists).

**Lead's reading, to be confirmed with the owner** (the tasks are built on it):
1. The home strip "Roasters near you" / "Röstereien in der Nähe" shows Apple Maps results and CoffeeDB roasters within the same distance (the person's roaster radius).
2. The 50/100 km lists hold Apple Maps results too.
3. A roaster found in both appears once; the CoffeeDB entry wins.
4. The home screen's entries are the strip "Roasters near you", the button "More Artisans" and the globe; the Explore section goes. Its third row, "Rankings and community numbers" (paid), is not named by the owner and is its only way in: decided by the owner the same day: it gets a home-screen section "Community".

**Limits that stay (say them to the owner, do not promise more):**
- Apple Maps has no roaster category: the app searches the fixed phrase ("Kaffeerösterei" / "coffee roaster"). One search gives about 25 results, ranked by Apple's relevance, not by distance, with no further pages; the 50 or 100 km region is a hint, and the app drops what lies outside. A 50 or 100 km list is therefore never complete, may hold cafés and may miss real roasters, and Apple may throttle.
- CoffeeDB gives a town only: its distance is to the town centre (in a large city it can be off by many kilometres). Apple gives the shop's own pin.
- The position stays on the phone and goes to Apple for the search, never to our server (ADR 0045, ADR 0070 point 3). Our server gets `country_id` only. No contract, backend or infra change.
- CoffeeDB's terms as recorded (2026-12-01 and ADR 0067) say nothing about showing its records beside other sources. They forbid copying or republishing the catalogue and require "Data by coffeeDB", linked, next to each record. The mixed list is built in memory only, every row names its source, and no Apple data is written onto a CoffeeDB record or the other way round beyond the screen. Unverified: asked on #242 (M7-T126).

**Interactions:**
- M7-T112 (batch ios-methods, being built) renames the entry to "Artisan Roasters" / "Artisan Röstereien". M7-T124 renames it again to "More Artisans" (button and list title). The strip header stays "Röstereien in der Nähe" in German and changes in English from "Roasters nearby" (which T112 keeps) to "Roasters near you".
- M14-T19 and T20 (decided 2026-12-07: nearby strips move into "Roasters near me", one Explore card with near me, all roasters and rankings) contradict this request. The newer request is taken to win for the roaster strip, the Explore entries and the rankings row; the ADR of M14-T19 must be written against the new home. M14-T27 (bottom bar with an Explore place) may later give the rankings a home again.

| Batch | Tasks | Notes |
| --- | --- | --- |
| ios-nearby (the next app batch after ios-methods) | M7-T121 to T125, M7-T119 | six tasks; M14-T17, M14-T21 and M2-T174 move to the batch after; smoke set plus the changed UI classes (ADR 0075) |
| alone (human) | M7-T126 | phone check, #242, #37 |

### M7-T126 Human: confirm the reading, check on the phone, ask CoffeeDB
- status: blocked (owner action; the check waits for M7-T122 to T125)
- owner: human
- depends: M7-T122, M7-T123, M7-T124, M7-T125
- implements: owner request of 2026-12-08; ADR 0070 addendum of 2026-12-08
- needs: human: (1) confirm or change the lead's reading, first of all where the paid rankings go; (2) check on the phone: duplicates, missed or wrong places, the labels; (3) add to #242: may CoffeeDB records stand in one list with Apple Maps results, and may a country's roaster list be read when the home screen shows nearby roasters; (4) pass the points of M7-T125 to the lawyer (#37).
- acceptance:
  - A GitHub issue with the label `human` lists these four items; answers are recorded in the ADR addendum.

### M7-T127 iOS: a small shelf of the best community coffees in "Community"
- status: in-progress (built on the Mac, waits for the reviewer)
- note for the reviewer: `Explore/CommunityShelf.swift`. Hidden and blocked coffees are dropped by the server's ranking (`aggregate-repository.readRanking`), the app has no block list of its own. Coffees picked from CoffeeDB have no picture in `GET /beans`, so they show a stock bag; as on the rankings and "New today" cards there is no per-card credit.
- owner: ios-engineer
- depends: M7-T124
- implements: owner request of 2026-12-08 ("this section can also hold a small shelf with the best community coffees"); F4 (paid rankings, ADR 0046); invariant 4
- notes: not part of ios-nearby, which already has six tasks; it joins the next app batch. No contract or server change: `GET /rankings` without a filter gives bean ids and the overall mean, and names and pictures come from the reads the rankings screen already uses. The size (up to five bags) and the hidden states are the lead's defaults.
- acceptance:
  - For an entitled user the section "Community" shows, above the row "Rankings and community numbers", a shelf of up to five bags in rank order from `GET /rankings` with no filter, each with name, roaster and overall mean; a tap opens the coffee's community page.
  - A user without the subscription sees no shelf and no community number, only the row with its locked state; the app sends no rankings request for them (test).
  - No shelf, and no error on the home screen, when the page is empty, `not_available`, offline or failing. Only beans the server ranks appear (the server's minimum of distinct raters: 3 once M2-T184 to T186 are done, owner 2026-12-07).
  - Blocked coffees do not appear. The home screen does not wait for the shelf to load.
  - Unit and UI tests cover entitled, not entitled and empty; targets are 44 pt and nothing is cut at the largest Dynamic Type size; strings through the catalogue; `scripts/check-no-free-text.sh` passes.

### M7-T128 iOS: coffee explanations shown directly, in five wordings each
- status: in-progress (built on the Mac, waits for the reviewer)
- note for the reviewer: 940 texts (94 ids, five wordings, en and de); wording 1 is the old text, 2 to 5 restate its facts. Please check the facts of all wordings, also that none drops a hedge ("often", "mostly"). The info icon on these rows is gone.
- owner: ios-engineer
- depends: M7-T114
- implements: owner request of 2026-12-08, phone check of #443 (issue #445): the texts directly on the page, not behind the "i", and five different wordings for each so they do not repeat
- notes: the texts are ours, bundled with the app (not from CoffeeDB, not assembled from parts). No server or contract change. The next app batch after ios-nearby.
- acceptance:
  - On the coffee page the explanations for origin, variety and process are visible directly under their values; no tap is needed.
  - Each of the 94 explained ids has five wordings in en and de that differ in sentence structure and in which fact leads, with the same facts and nothing new that is unchecked; at most 280 characters each (tests for count, length and no identical pair).
  - The wording is chosen from the coffee and the attribute, so one coffee page reads the same every time and neighbouring coffees tend to differ (test). Within one page no two blocks start the same way.
  - The reviewer checks the facts of all wordings; the owner reads a sample on the phone.
  - Readable at the largest Dynamic Type size; `scripts/check-ios-strings.mjs` and `scripts/check-no-free-text.sh` pass.

### M7-T129 Rename the app before release
- status: needs-mac-verification (built 2026-12-11 on `task/m7-t129-rename-mokiva`, batch ios-brand-1 with M14-T51: static checks only; the unit and UI tests have not run on a Mac yet; waits for the reviewer, the Mac run and the owner's phone check; ADR 0096. Owner, 2026-12-10: do the rename in the app batch right after the Home batch M14-T48/T49, together with M14-T51; the owner's own steps below run in parallel and stay in a `human` issue)
- owner: ios-engineer (the owner's steps: human)
- batch: ios-brand-1, with M14-T51 (and M14-T50 only if the Mac is free), after the Home batch
- depends: none
- implements: owner decision of 2026-12-08 to rename before release (another coffee app already uses the working name); the new name is **Mokiva** (owner, 2026-12-11: the name may now appear anywhere in the repository; "Mokiva shall be the signature": where the name is a title it is the signature picture of M14-T51)
- design: `docs/design/brand-rename-and-signature.md` (2026-12-11): the full list of places, what stays, the signature, the status word, the order of work, the tests, the risks and three open questions for the owner (free-tier word, sign-in header, "Premium" against "Explore").
- notes: the name was kept out of the repository until 2026-12-11; that rule is lifted. Internal names stay Cupmark (ADR 0096 to write in the batch, list in the design note, section 1.6).
- needs: human: (1) trademark check (DPMA, EUIPO, others as the lawyer advises); (2) set the name in App Store Connect; (3) buy the web addresses wanted (this costs money). Then say so.
- acceptance:
  - Every name a user sees (home screen, app strings en and de, paywall, consent and privacy texts in the app, share and export labels) shows the new name; a test finds no old name in user-facing strings.
    - Concretely (design note, section 1): the 30 keys of `Localizable.xcstrings` whose en and de values say Cupmark (Cupmark becomes Mokiva, nothing else; two more keys only in their comment); `INFOPLIST_KEY_CFBundleDisplayName` = Mokiva; the camera and location prompts in `project.pbxproj` and `InfoPlist.xcstrings` (en equal in both); the export file `mokiva-export-YYYY-MM-DD.csv`; the bag look log header; the StoreKit test group name; the UI-test fixture place names; a "What's new" release saying the app is now called Mokiva.
    - Tests: `RetiredWordsTests` lists `Cupmark` in both languages, and a test reads `InfoPlist.xcstrings` and the `INFOPLIST_KEY_*` lines for it; the assertion in `WhatsNewTests` that kept the name out is removed; `HomeScreenUITests` (title and back button "Mokiva") and `WelcomeUITests` ("Welcome to Mokiva") follow.
  - The bundle id, the `cupmark-` AWS resources and the repository name stay unchanged (an ADR records this: ADR 0096, which also keeps the Xcode target and module, the keychain services, the `cupmark://` URL scheme, the Info.plist keys, the launch arguments and the server's User-Agent).
  - Docs: `docs/03-project-brief.md`, `docs/04-specification.md` and `README.md` say once that the public name is Mokiva and Cupmark the internal one; the title-screen, home-element and icon-system notes call the title plate "bean and signature"; the lawyer checklist gets the name change in the consent and location texts.
  - The website follows in its pre-launch rework; the store texts and keywords are drafted for en and de.
  - Subscription status after the name (owner, 2026-12-11): where the app shows its name as the title (the Home title, and the About and paywall headers if they show the name; the engineer lists every place first, together with M14-T51), the name is followed by the status word: **Mokiva Trial** while the person is in a free trial, **Mokiva Premium** while they have a paid subscription, and the name alone on the free tier (assumption; the owner may want a word there too). The word is plain text (not part of the signature picture of M14-T51), small and set next to the name, the same word in English and German (strings in the catalogue, so the owner can change it), read by VoiceOver as part of the name ("Mokiva, Premium"). It comes from the app's existing entitlement state (StoreKit) with no new API field, and it works offline from the last known state; it changes when the status changes (trial ends, subscription lapses, restore) without a restart; it never shows a price, a date or a count of days. Tests: the title shows each of the three states; the small phone keeps its fit (`SmallPhoneLayoutUITests`, `HomeSceneLayoutTests`); no layout jump when the status changes.
    - Detail (design note, section 3): only on the Home title plate (the only place the name is a title). Keys `app.status.trial` "Trial" and `app.status.premium` "Premium", the same in en and de; `.caption` semibold in `Theme.cream` on the plate, capped at `.accessibility1`. Source: `Entitlement.state` through the environment's `EntitlementProvider` (cached, lapsed offline by `Entitlement.asOf`): `trial` is Trial, `subscribed` Premium, `expired` and `free` nothing; one pure, unit-tested mapping. "Trial" is the server's free month (contract `EntitlementState.trial`), not a StoreKit introductory offer (the products have none); an App Store free trial added later would read "Premium" until the offer type is read. Live through `ServerEntitlementProvider.didChangeNotification`, as the trial banner. VoiceOver: label "Mokiva", value the word. UI tests with `-CupmarkUITestEntitlement trial|subscribed|free|expired`, one change without a relaunch with the `shelf-scan` frame unchanged.

### M7-T130 iOS: see-through cards on the bag screen
- status: in-progress (built on the Mac, waits for the reviewer)
- note for the reviewer: `Theme/SeeThroughCards.swift`; the cards take the dark appearance's text colours in both appearances (dark text cannot stand on a dark card). The light edge reads the list cell's `maskedCorners` (a UIKit view in the row background; sides only if the system stops setting them).
- owner: ios-engineer
- depends: none
- implements: owner choice of 2026-12-08 from a mock-up ("B: see-through"): the card backgrounds were too dark and did not tie in; the page background stays
- notes: next app batch after ios-nearby, with M7-T127 and T128.
- acceptance:
  - On the bag screen and the confirm screen the cards are a darker shade of what lies behind them (the bag's colour), partly see-through, with a thin light edge, instead of the solid brown surface; the page backdrop is unchanged.
  - Text keeps at least the contrast the audits require on light and dark bags, in light and dark appearance (test over the lightest and darkest package colours).
  - With Reduce Transparency or Increase Contrast the cards are solid as today.

### M7-T131 "New today" shows only coffees with a roaster's description
- status: todo
- owner: planner first, then contract-keeper, backend-engineer, ios-engineer
- depends: M7-T119
- implements: owner request of 2026-12-08 ("only include coffees that have one in the today shelf"; read as: that have a roaster's description) and, owner 2026-12-09 (phone check #448): every coffee on the shelf has a picture and a text
- notes: the planner checks first how "New today" gets its coffees and whether the description is known there without extra CoffeeDB reads. If it needs more CoffeeDB reads than today or any cost, the owner is told before it is built.
- acceptance:
  - Every coffee on the "New today" shelf has a picture and a description that its page shows; coffees without either are left out (owner, 2026-12-09).
  - With none that qualify, the shelf is hidden and no error shows (test).
  - The description rules of ADR 0076 stay (not stored on the phone; the switch off means no descriptions, and then the planner's recorded fallback applies: show the shelf unfiltered).

### M7-T133 iOS: a world map and flags on the country browse screen
- status: todo
- owner: ios-engineer
- depends: none
- implements: owner phone check #448, 2026-12-09: "this page needs more love ... a world map in the upper part that colours in whatever is on screen, add the flag to the country ... this page does not yet look sexy"
- notes: pure drawing, no new data and no network. The planner decides first (short design note) how the map is drawn without a third-party SDK (invariant 7) and with which licence for the outlines (a simple bundled outline, our own or public domain, credited), and shows the owner a mock-up before the build.
- acceptance:
  - The top of the screen shows a world map in which the countries listed below are coloured; scrolling the list highlights the countries on screen; a tap on a country on the map opens it.
  - Each country row shows its flag (drawn from the country id, no network); VoiceOver reads the country name; the map is decorative for VoiceOver with the list as the accessible path.
  - Dynamic Type, Reduce Motion and dark mode hold; no typed text; a UI test.

### M7-T134 iOS: "Community" with positive numbers, top coffees and bags on a shelf
- status: todo
- owner: ios-engineer
- depends: M7-T127
- implements: owner phone check #448, 2026-12-09 (not urgent): the Community section and the rankings screen "need love": positive statistics or the community's top coffees in the section; behind it, the bag art, and every bag on a small shelf inside its card; "more sexy"
- notes: paid data only, invariant 4 (3 raters) holds for every number; nothing is shown that the server did not return. The planner proposes the layout with a mock-up for the owner first.
- acceptance:
  - The section shows positive community facts the server already serves (for example the highest rated coffees, or how many people rated), only above the minimum and only for entitled users; free users see the locked state as before.
  - The rankings screen shows each ranked coffee as its bag art standing on a small shelf inside its card, as on the home screen; the bag art as the screen's backdrop where it fits the cards of M7-T130.
  - Tests for entitled, free and empty; largest text; no rankings request for free users.

### M7-T139 Dev tooling: made-up raters in the dev stage
- status: in-progress
- owner: backend-engineer
- batch: alone (touches a real, if dev, account)
- depends: M3-T9
- implements: owner decision 2026-12-09 ("fake raters in the dev server"); ADR 0085; addendum to ADR 0054 guardrail 4
- acceptance:
  - `scripts/seed-dev-test-data.mjs`: dry run by default, `--apply` writes; refuses any stage but dev, a table not named `cupmark-dev-...`, an untagged table or the wrong account (`--account`); `--remove` lists and `--remove --apply` deletes exactly the items under the reserved prefix.
  - Tests: node tests with a fake AWS (apply, refusals, remove never touches other items); a backend test through the item decoders and `rebuild()` (every cup counts, 3 raters give aggregates, 20 give top items); every id from `contracts/vocabulary/`.
  - The lead runs it in dev after review (ADR 0054); done after the numbers show on the tester's phone and the made-up raters are removed again.

## M8 Own coffee database

Goal: coffees the operator maintains, with trusted contributors, reach every user and supersede Open Food Facts (ADR 0060, `docs/design/own-coffee-database-proposal.md`). Queue order (owner, 2026-12-04): after M2-T128 the small phone fixes (M2-T153, T143, T147, T154, T155), then the admin chain M4-T35 to T40 with this milestone, then the bean ratings (M2-T132 to T142). The other new M2 tasks follow the small fixes as they unblock.

Admins (owner, 2026-12-04, ADR 0060 addendum): the operator is a group of admins that can be changed, not one user. M4-T36 to T38 and T40 and M8 are built for several admins; only the owner or a deputy the owner names adds and removes them (owner, 2026-12-04).

Re-planned 2026-12-06 for batches of six (owner, 2026-12-06: "include 6 tasks in every batch, especially when they need iOS tests"; ADR 0063). The coarse tasks M8-T2 to T7 are superseded by M8-T8 to T29; their ids stay so references hold. Every new task names its batch (`- batch:`):

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M8-T1 | the design ADR and the contract; everything below waits for it |
| backend-1 | M8-T8 to T13 | storage, reads by precedence, operator writes, pictures, contributor role, submissions and account deletion |
| server-2 | M8-T14, T15 | the no-barcode find route and the infra wiring of all M8 routes |
| admin-1 | M8-T16 to T18 | the admin page views (after M4-T40) |
| alone (store and sync) | M8-T19 | the app's store and sync for curated entries |
| ios-1 | M8-T20 to T25 | the app screens; one full UI run for the batch (`scripts/local-check.sh --ui-full`) |
| alone (deploy) | M8-T26 | dev deploy of the server, by the Mac lead (ADR 0054) |
| alone (human) | M8-T27 to T29 | admin page deploy and logins, the check in dev and on the phone, the lawyer |

A batch starts when every dependency outside it is done; inside it the tasks are built in id order, each with its own acceptance, tests, review and status. "As M8-T1 settles" marks a point that M8-T1's ADR decides (the user code, consent, account deletion, the no-barcode path, where picture sizes are made, how a submission travels). If that design needs a store, sync or contract change that no task below foresees, that part becomes a task of its own that stands alone and comes before its batch; it is not folded into a batch.

### M8-T2 Backend: curated entries, review queue and publishing
- status: superseded (2026-12-06, by M8-T8, T9, T10, T11, T14 and the infra part of T15)
- owner: backend-engineer
- depends: M8-T1, M4-T37
- implements: ADR 0060.
- acceptance:
  - Operator creates, edits, overwrites and publishes entries and pictures, with dry run and audit; reads follow the precedence; tests.

### M8-T3 Backend: trusted contributor role and submissions
- status: superseded (2026-12-06, by M8-T12, T13 and the infra part of T15)
- owner: backend-engineer
- depends: M8-T2
- implements: ADR 0060.
- acceptance:
  - Only the operator sets the role; submissions are accepted only from it, stay invisible to others until published, and are deleted or detached on account deletion as the design says; the user id comes from the token; tests.

### M8-T4 Admin page: review queue, coffee entries, contributor switch
- status: superseded (2026-12-06, by M8-T16, T17, T18)
- owner: backend-engineer
- depends: M4-T40, M8-T3
- implements: ADR 0060.
- acceptance:
  - Review, edit, publish and reject; add a coffee; switch the role on a user code. Text is shown as text, never as markup; tests.

### M8-T5 iOS: show curated entries by precedence
- status: superseded (2026-12-06, by M8-T19, T20, T25)
- owner: ios-engineer
- depends: M8-T2
- implements: ADR 0060.
- acceptance:
  - Name, maker, picture and properties follow the precedence; the Open Food Facts credit applies only when its data is shown; entries refresh; tests, local check and `ios` job.

### M8-T6 iOS: trusted contributor code, consent and entry screen
- status: superseded (2026-12-06, by M8-T21, T22, T23, T24)
- owner: ios-engineer
- depends: M8-T3, M8-T5
- implements: ADR 0060.
- acceptance:
  - The app shows the code, and the contributor screens only with the role and after consent; the typed fields live in one directory allowed by the no-free-text check; `CLAUDE.md` invariant 1 names the exception; tests, local check and `ios` job.

### M8-T7 Dev deploy of the admin page and database; operator login
- status: superseded (2026-12-06, by M8-T26, T27, T28)
- owner: infra-engineer
- depends: M4-T39, M8-T4
- implements: ADR 0060.
- acceptance:
  - The owner approves the deploy and creates the operator login (human; a `human` issue is opened when it is actionable). Prod is not touched.

### M8-T8 Backend: curated entries storage and revision
- status: in-progress (built on branch `task/m8-t10-curated-backend`, waits for the reviewer)
- owner: backend-engineer
- batch: backend-1
- depends: M8-T1
- implements: ADR 0060; M8-T1's ADR; `docs/design/own-coffee-database-proposal.md` (Data model and precedence; Pictures and updates); docs/05 Data model
- acceptance:
  - `backend/src/repository/` stores the bean's `curated` group (product name, maker, picture id, revision) apart from `open_food_facts`, `operator_attributes` and the CoffeeDB fields, tagged with its source as the contract says; a curated entry without a barcode is stored as M8-T1 settles. Only the repository writes it (structural test, as for the `CDB#` prefix).
  - Every write raises the revision by one on the condition of the revision it read; a stale write is refused (test). A new picture always gets a new image id; no image id is reused.
  - Name and maker follow ADR 0069 point 4: ends trimmed, NFC; empty text, text over the contract's limit (counted in code points) and any control character are refused with 400, never removed or cut (unlike Open Food Facts text, `backend/src/openfoodfacts/text.ts`); never logged (test of the log lines).
  - Nothing is read from the `open_food_facts` group or from CoffeeDB data to write `curated` (test; proposal, Licences; ADR 0061).
  - The nightly job still takes community numbers from `operator_attributes` only: its tests pass unchanged, plus one with a curated bean.
  - Tests: `backend/test/repository/curated-store.test.ts`, `backend/test/integration/curated-store.test.ts` (DynamoDB Local). docs/05 Data model updated.
- note (2026-12-09, backend-engineer, branch `task/m8-t10-curated-backend`): built, waits for review. `repository/curated-store.ts` (reads and write plans; the only builder of the keys `CURATED_MAKERS`, `CURATED_ENTRIES`, `CONTRIBUTION#`), `repository/curated-text.ts` (the text rule: trim, NFC, refuse; 80 and 60 code points), the bean's `curated` group in `BeanItem`/`beanOf`, bean status `draft` (404 for users, not shelvable; `visible()` and `#beanUsable` follow). One revision counter per entry, every write conditional on the revision it read. Judgement calls: a draft lives in `CURATED_ENTRIES` (one small partition), not in the bean; `curated.revision` is the revision at publish; a new picture takes an id from `mintImageId()` and the entry refuses the current id again (the S3 copy is M8-T11). Tests: `test/repository/curated-store.test.ts` (33), `test/aggregation/curated-bean.test.ts` (nightly unchanged with a curated bean), `test/integration/curated-store.test.ts` (DynamoDB Local, not run here: port 8000 taken).

### M8-T9 Backend: app reads follow the precedence
- status: in-progress (built on branch `task/m8-t10-curated-backend`, waits for the reviewer)
- owner: backend-engineer
- batch: backend-1
- depends: M8-T8
- implements: ADR 0060; ADR 0061 addendum of 2026-12-04 (order of precedence); M8-T1's ADR (precedence per field)
- acceptance:
  - `GET /barcodes/{barcode}` and `GET /beans/{bean_id}` (also as the pull calls it) carry the `curated` group of a published entry with its revision; an unpublished entry or a pending submission is in no app answer (table test).
  - Every shelf entry the server answers (`GET /shelf`, `GET /shelf/{shelf_entry_id}`, the `POST` and `PUT` answers) carries `curated_revision` of its bean's published entry, read with one eventually consistent `BatchGetItem` per page whose `UnprocessedKeys` are retried with backoff until answered or the request fails (ADR 0069 point 7); absent when there is none (test, including after an unpublish).
  - The groups stay apart in the answer; where M8-T1 has the server pick a field, it follows the order per field (name and maker: CoffeeDB, own database, Open Food Facts; properties: CoffeeDB mapping, operator, user picks; picture: operator, Open Food Facts copy). The person's own values (ADR 0052, 0058) stay on the phone. One test per field.
  - A curated value never replaces a CoffeeDB value (test with a bean made from a catalogue coffee).
  - Tests: `backend/test/api/curated-reads.test.ts`; the existing tests of `catalogue.test.ts` and `catalogue-coffees.test.ts` pass unchanged. docs/05 Barcode lookup updated.
- note (2026-12-09, backend-engineer, branch `task/m8-t10-curated-backend`): built, waits for review. `Repository.curatedRevisions` (one `BatchGetItem` per 100 distinct beans, projection `pk, curated.revision`, unprocessed keys retried up to 8 requests with a jittered wait, then `CuratedRevisionsUnavailableError`, 500); the shelf resource joins `curated_revision` on list, get, create and replace. Judgement calls: the server picks no field, so "one test per field" checks that each source stays in its own group (the order is the app's, M8-T20); `visible()` also drops a stray `curated` from a catalogue-coffee bean; a draft bean is 404. Tests: `test/api/curated-reads.test.ts` (22); the existing catalogue tests pass unchanged.

### M8-T11 Backend: pictures of curated entries
- status: in-progress (built on branch `task/m8-t11-curated-pictures`, waits for the reviewer)
- owner: backend-engineer
- batch: backend-1
- depends: M8-T10
- implements: ADR 0060; ADR 0011, 0016; proposal, Pictures and updates and Licences; M8-T1's ADR
- acceptance:
  - An admin sets an entry's picture only by promoting a photo of a contributor's submission (ADR 0069 point 6; a label photo is refused, 404): the server copies the stripped photo (D12) under a new image id to `catalogue/` in the photo bucket, one size only; a photo with a long edge over 1600 px is refused (409), read from the JPEG header, with no resizer and no new dependency. Only then is the image id set on the entry with a revision raise; dry run, confirm and audit as M8-T10.
  - `GET /catalogue_images/{image_id}` serves it with the existing headers (test).
  - No Open Food Facts image is ever copied into `curated` (test; proposal, Licences).
  - What happens to a picture taken by a contributor who deletes the account follows M8-T1 (test in M8-T13).
  - Tests: `backend/test/admin/curated-pictures.test.ts` with the fakes of `backend/test/s3-fakes.ts`.
- note (2026-12-09, backend-engineer, branch `task/m8-t11-curated-pictures`): built, waits for review. `AdminWriteRepository` takes `pictures` (read plus `putCuratedPicture`); `#entryPlan` checks the source at dry run and confirm, `#applyPlan` copies before the transaction. `jpegDimensions` in `images/jpeg.ts`. Judgement calls: (1) a photo over the 1 MB catalogue limit, not a JPEG of the accepted kind, or over the 4 MB admin read limit is 409 as well; (2) an unreferenced copy can remain if the transaction then loses a race (no delete grant in `catalogue/`); (3) no contract change (the 404 and 409 were already in `admin.openapi.yaml`); (4) the account-deletion line stays with M8-T13; (5) infra: the admin write function needs `PutObject` on `catalogue/*` (M8-T15). The old test that `picture_photo_id` is 400 was replaced.

### M8-T12 Backend: trusted contributor code and role
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T1, M4-T37
- implements: ADR 0060 (to settle: how a user is named to the operator, consent); CLAUDE.md invariant 3; M8-T1's ADR
- acceptance:
  - Each account gets a code on its first `GET /contributor` (ADR 0069 point 4; never the user id, an email or a name). The route returns the caller's own code, role and consent state; the user id comes from the token only (test: ids in the body, path or query are ignored).
  - `GET /admin/contributors/{contributor_code}` answers one code's role and consent state (404 for an unknown code). Admin routes give and take back the role by code, dry run then confirm, with an audit record naming the admin and the account (`AUDIT_SUBJECT#`) (test). No app route can change the role (test over every app route).
  - The contributor's consent to publication is stored and withdrawn as M8-T1 settles; it never covers ratings or private notes (ADR 0060).
  - Taking back the role stops new submissions at once (test with M8-T13's route once it exists; until then a repository test).
  - Tests: `backend/test/api/contributor.test.ts`, `backend/test/admin/contributor-role.test.ts`. docs/05 Data model updated.

### M8-T13 Backend: contributor submissions and account deletion
- status: todo
- owner: backend-engineer
- batch: backend-1
- depends: M8-T10, M8-T12
- implements: ADR 0060 (nothing shown before review; account deletion); ADR 0017; CLAUDE.md invariants 1 and 3; M8-T1's ADR
- acceptance:
  - The submission route of `contracts/openapi.yaml` (M8-T1) accepts a submission only from an account with the role and given consent (403 otherwise); the user id comes from the token only; typed text only in the two marked fields within their limits, every other field a vocabulary id or a server id (400 otherwise); the day cap is 30 (ADR 0069 point 4). Photos use the contribution photo upload of the contract (the presigned upload and completion of ADR 0016), stored under `contributions/`.
  - A submission is in the admin review queue (M8-T10) and in no app answer to another account until an admin publishes it (test with a second account).
  - `DELETE /account` deletes the code, role and consent, every submission of the account (pending or decided) and every version of their photos, and keeps published entries and promoted pictures without a link, as ADR 0069 point 8 and the contract's `deleteAccount` say; withdrawing a submission deletes it with its photos; withdrawing consent deletes the pending and rejected submissions with their typed text and photos and the records of accepted ones (ADR 0069 points 4 and 8); a retry repeats every step safely (tests in `backend/test/api/account.test.ts`). `GET /export` fills the `contributor`, `contribution` and `contribution_photo` rows of the contract, `name` and `maker` by `messageCell`'s rule (test in `backend/test/api/export.test.ts`).
  - The submission route is not enabled in prod until the export rows and the deletion steps above pass (ADR 0069 point 8).
  - A submission and its publication are audit records with ids only.
  - Tests: `backend/test/api/contributor-submissions.test.ts`. docs/05 Security (account deletion, export) updated.
- note (2026-12-09, backend-engineer, M8-T11 review): a picture is promoted only in the save that accepts its own submission (`picture_photo_id` needs `contribution_id` of the same submission, else 400; the write's condition requires the submission pending with the photo). The orphan copy problem (an unreferenced copy of a contributor photo in `catalogue/` after a failed commit, no expiry) must be covered by the account-deletion test and by the fix chosen in M8-T15; the copy carries no user id, so deletion cannot find it by owner.

### M8-T14 Backend: find a curated coffee without a barcode
- status: todo
- owner: backend-engineer
- batch: server-2
- depends: M8-T9
- implements: M8-T1's ADR (the gap of `docs/design/m7-review-2026-12-04.md`); ADR 0013 (signed cursor); CLAUDE.md invariant 1
- acceptance:
  - The app route that M8-T1 defines answers published curated entries only, picked from lists with no typed search, paged with the signed cursor, in the order M8-T1 states (test).
  - A picked entry's bean id goes on a bag through the existing shelf route (test).
  - If M8-T1's contract has no such route, this task stops and a contract task (contract-keeper, stands alone) comes first.
  - Tests: `backend/test/api/curated-find.test.ts`.

### M8-T15 Infra: routes and permissions of the own database
- status: todo
- owner: infra-engineer
- batch: server-2
- depends: M8-T10, M8-T11, M8-T12, M8-T13, M8-T14, M4-T38
- implements: ADR 0060; ADR 0048; CLAUDE.md invariants 5, 6, 8 and 9
- acceptance:
  - The new app routes use the app authorizer and the new admin routes the operator authorizer only (template test: no admin route on the app authorizer and the reverse); `CONTRACT_ONLY` in `infra/test/api.test.ts` (the eight curated and contributor operations of contract 0.23.0) is emptied again, as `CONTRACT_ONLY_PATHS` in `backend/test/api/router.test.ts` is by M8-T12 to T14.
  - The function that writes curated pictures may write only under `catalogue/` and read only what M8-T11 needs in the existing photo bucket (template test). The admin function may read `labels/` and `contributions/` (`GET /admin/photos/{photo_id}`) and may `DeleteObject` and `DeleteObjectVersion` on `contributions/*` (deletion on decision, withdrawal and account deletion, ADR 0069 point 8); the account deletion function gets the same delete rights on `contributions/*` (template test). Contribution photos go under `contributions/`, with a lifecycle rule that expires them 180 days after the upload and their noncurrent versions 1 day later (ADR 0069 point 8; template test). No new bucket, table or fixed-fee resource; `cupmark-` names and `project=cupmark` tags (template test).
  - S3 grants of the admin functions as M8-T10 built them (`images/admin-photo-store.ts`; template test): the admin read function gets GetObject on `contributions/`, `labels/` and `catalogue/`; the admin write function gets `s3:ListBucketVersions` (with the `contributions/*` prefix condition), DeleteObject and DeleteObjectVersion on `contributions/*` only. Both set `PHOTO_BUCKET`.
  - M8-T13 (submissions) must not be enabled in a deployed stage before this task is deployed, so a submission's photos can always be deleted; the admin page (M8-T16) must not use pictures before M8-T11.
  - docs/05 (components, security) and docs/06 (cents a month for about 1,000 pictures, proposal) updated. `cdk synth` passes. Not deployed.
- note (2026-12-09, backend-engineer, M8-T11 review): acceptance addition. The admin write function gets `s3:GetObject` on `contributions/*` (the plan reads the promoted photo) and `s3:PutObject` on `catalogue/*` (the copy). A missing grant answers AccessDenied, which the photo reader maps to a silent 404 ('not found'), so a missing GetObject looks like a missing photo; the infra test asserts both grants. Orphan copy: a refused or crashed commit after the copy leaves an unreferenced copy of a contributor photo in `catalogue/` with no expiry. Proposal: tag the copy (`pending=1`, `s3:PutObjectTagging`) and clear it after the commit, with a lifecycle rule expiring tagged objects after 1 day, or a delete grant limited to the orphan path; decide here.

### M8-T16 Admin page: review queue
- status: todo
- owner: backend-engineer (plain HTML and TypeScript, as M4-T40)
- batch: admin-1
- depends: M4-T40, M8-T10, M8-T13
- implements: ADR 0060; ADR 0048; proposal, Entering and maintaining
- acceptance:
  - A queue view (unverified beans and submissions) and an item view: properties as labels from the contract's vocabulary, the label photos, and a contributor's name and maker as text only (`textContent`, never HTML; test with markup in the name).
  - Edit any field, publish and reject; each shows the dry-run result and asks for confirmation; the audit record shows in the audit log view.
  - Open Food Facts text is shown apart and labelled with its source; no control copies it into an entry (test; proposal, Licences).
  - Tests: Vitest with jsdom, `admin/test/review-queue.test.ts`; the test that the page loads no external script still passes.

### M8-T17 Admin page: add and edit a coffee
- status: todo
- owner: backend-engineer (plain HTML and TypeScript, as M4-T40)
- batch: admin-1
- depends: M4-T40, M8-T10, M8-T11
- implements: ADR 0060; proposal, Entering and maintaining, Pictures and updates
- acceptance:
  - A form for a new or existing entry: a barcode as M8-T1 settles, name and maker as two single-line inputs with the contract's limits (the only typed inputs of the form), properties as pick lists from the vocabulary, the picture chosen from the photos of the submission being accepted (ADR 0069 point 6; label photos are never offered); dry run, then confirm.
  - A refused stale revision says so and reloads the entry (test).
  - Tests: `admin/test/coffee-entry.test.ts`, including that the form has exactly the two text inputs and that their limits hold.

### M8-T18 Admin page: contributor switch
- status: todo
- owner: backend-engineer (plain HTML and TypeScript, as M4-T40)
- batch: admin-1
- depends: M4-T40, M8-T12
- implements: ADR 0060 (the operator gives and takes back the role)
- acceptance:
  - A view that takes a user code, normalised first as ADR 0069 point 4 says (upper case, I and L to 1, O to 0, no spaces or hyphens; only the code's pattern is accepted), shows that account's role and consent state (`GET /admin/contributors/{contributor_code}`), and gives or takes back the role with dry run and confirmation; the audit record shows in the audit log view.
  - Tests: `admin/test/contributor-switch.test.ts` (pattern refused, confirm flow, rendering from fixed responses).

### M8-T19 iOS: types, store and sync for curated entries
- status: todo
- owner: ios-engineer (the stronger model, as store and sync tasks are)
- batch: alone (store and sync)
- depends: M8-T9
- implements: ADR 0060; ADR 0025; proposal, Pictures and updates ("the app re-reads shelf beans during sync"); M8-T1's ADR
- acceptance:
  - Generated types include `curated` and the other M8 types of the contract.
  - The cached bean keeps the `curated` group (name, maker, picture id, revision) in a new local schema version with a migration test (`CuratedBeanStoreTests`).
  - The pull re-reads a shelf bean when the shelf entry's `curated_revision` is present while the cached bean has no `curated`, absent while it has one, or higher than the cached revision (ADR 0069 point 7; today only beans not cached or not verified are re-read, docs/05 Pull); an equal or lower value changes nothing (`CuratedBeanSyncTests`).
  - A new picture id replaces the cached picture and the bag's look is made again (ADR 0065) (test). The person's own name and maker (ADR 0058) are never touched (test).
  - ADR 0025 addendum written. Stands alone (store and sync). Mac: the `ios` job.

### M8-T20 iOS: show curated entries by precedence
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T19
- implements: ADR 0060; ADR 0061 addendum of 2026-12-04; proposal, Data model and precedence; M8-T1's ADR
- acceptance:
  - Name and maker on the shelf, the lists, the bag screen and the brew screens: the person's own (ADR 0058), then CoffeeDB, then curated, then Open Food Facts. Properties: the bag's override (ADR 0052), the CoffeeDB mapping, the operator's, the person's picks. Picture: the own label photo, then curated, then the Open Food Facts copy. Unit tests per field (`CuratedPrecedenceTests`).
  - Curated text is shown with `Text(verbatim:)` and not translated.
  - A curated coffee's bag screen has "Report a problem with this entry", which opens the feedback screen with the topic `problem` and a hint to name the coffee (ADR 0069 point 9) (test).
  - The Open Food Facts credit for a bean is shown only while a field of its `open_food_facts` group is shown (test).
  - UI test `CuratedEntryUITests.testACuratedNameMakerAndPictureShowOnTheShelfAndTheBagScreen` with a fixture launch argument. Strings en and de. Mac: the batch's UI run (smoke set, ADR 0075).

### M8-T21 iOS: the user code in Settings
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T12
- implements: ADR 0060 (a code the app shows); M8-T1's ADR
- acceptance:
  - The Settings entry "Help build the coffee database" is the only place that calls `GET /contributor` (ADR 0069 point 4: the code is made on that first call, so an account that never opens it has no code); no other screen, launch step or sync calls it (test).
  - Settings shows the account's code from the route of M8-T12, read-only, with one sentence of what it is for; held in memory for the session, not stored (test); offline or a failure says so in one sentence with "Try Again".
  - Tests: `ContributorCodeTests`; UI test `ContributorUITests.testSettingsShowsTheCode`. Strings en and de.

### M8-T22 iOS: contributor consent
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T12, M8-T21
- implements: ADR 0060 (consent to publication; ratings and private notes are never shared); M8-T1's ADR
- acceptance:
  - Only an account with the role sees the contributor entry point. Before first use it shows the consent text M8-T1 settles and sends the consent; without consent no contributor screen opens; withdrawing works as M8-T1 settles (tests).
  - A role taken back hides the contributor screens at the next read (test).
  - Tests: `ContributorConsentTests`; UI test `ContributorUITests.testConsentComesBeforeTheEntryScreen`. Strings en and de.

### M8-T23 iOS: typed name and maker for contributors
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T13
- implements: ADR 0060 (the narrow exception to invariant 1, owner-decided 2026-12-04); CLAUDE.md invariant 1
- acceptance:
  - Two single-line fields, name and maker, with the contract's limits counted in code points, in one new file of `ios/Cupmark/ContributorText/` (ADR 0069 point 4); the text goes only into the submission's two marked fields: never into the store, the outbox, a log or any file the app writes; it comes back only in the person's own server export (test that neither field reaches another API field or the outbox).
  - `CLAUDE.md` invariant 1 names this exception as ADR 0060 decided, and `scripts/check-no-free-text.sh` allows exactly that file (`TextField` only), with its test.
  - The fields are reachable only with the role and consent; general users get no new field (test).
  - Tests: `ContributorTextFieldTests` (limits, trimming). Strings en and de.

### M8-T24 iOS: contributor entry screen
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T13, M8-T22, M8-T23
- implements: ADR 0060 (contributors may enter everything the app offers for a coffee); M8-T1's ADR
- acceptance:
  - From a scanned barcode (the known bean's id, or the new barcode) or from a bag on the shelf (its bean id), as ADR 0069 point 4 settles, a contributor picks the properties from the vocabulary as the describe screen does, adds photos through the contribution photo upload, scaled to a long edge of at most 1600 px first (ADR 0069 point 6), types name and maker (M8-T23) or picks a curated maker, and sends the submission. Submissions are sent online only and never enter the outbox (ADR 0069 point 4).
  - 403 hides the contributor screens; 400 marks the field; 429 says to try tomorrow; offline says so and keeps what was entered on screen (tests).
  - Tests: `ContributorSubmissionTests` (the body has no string field but the two marked ones and ids); UI test `ContributorUITests.testAContributorSendsAnEntry` with a stubbed API. Strings en and de.

### M8-T25 iOS: pick a curated coffee without a barcode
- status: todo
- owner: ios-engineer
- batch: ios-1
- depends: M8-T14, M8-T20
- implements: M8-T1's ADR (the gap of `docs/design/m7-review-2026-12-04.md`); CLAUDE.md invariant 1
- acceptance:
  - One "no barcode" entry in the add flow, not a second one (ADR 0069 point 3): the existing "No barcode? Pick the roaster" entry beside "Describe the coffee instead" gets, on its first screen, a section of curated makers above the CoffeeDB roaster countries when `GET /curated_makers` has any; the entry shows when either source has something and reads "No barcode? Find the coffee" when only curated makers exist. The curated lists come from the routes of M8-T14: picks only, no search field (`.searchable` is refused by the check). The picked coffee goes on a bag through the existing shelf flow.
  - Lists read the next page as the last row shows; a failure says so with "Try Again"; offline hides the entry (tests).
  - Tests: `CuratedPickTests`; UI test `CuratedPickUITests.testACoffeeWithoutBarcodeIsPickedAndPutOnABag`. Strings en and de.

### M8-T26 Dev: deploy the own database server
- status: todo
- owner: infra-engineer (run by the Mac lead under ADR 0054)
- batch: alone (deploy)
- depends: M8-T15
- implements: ADR 0054; CLAUDE.md invariants 6 and 9
- acceptance:
  - `cdk diff` of the dev stage shows only `cupmark-` changes (routes, integrations, IAM statements, environment values, code); anything else stops the task. Any deploy hold the lead has recorded applies.
  - After the deploy the new app routes answer 401 without a token and the admin routes refuse an app-pool token; the existing smoke checks pass.
  - The task note records the commit, the time and the result. The admin page hosting is not part of it (M8-T27). Prod is not touched.

### M8-T27 Human: the admin page in dev and the admins' logins
- status: blocked (owner action; waits for M8-T16 to T18 and T26)
- owner: human
- batch: alone (human)
- needs: human. The owner approves the cost (0 to 1 EUR a month, ADR 0048) and the first dev deploy of the admin page hosting (M4-T39) with the files of M4-T40 and M8-T16 to T18; the owner, or the deputy the owner named, creates one login per admin in `cupmark-dev-operator` (TOTP). A `human` issue is opened when this is actionable.
- depends: M4-T39, M8-T16, M8-T17, M8-T18, M8-T26
- note (2026-12-09): the hosting deploy, its cost approval and the first admin logins now come earlier through M11-T17 and M11-T18 (the shop capture path); this task then only adds the M8 views to that deploy and the check of them.
- implements: ADR 0048; ADR 0060 addendum (admins are a group)
- acceptance:
  - The owner reports that each admin signs in with TOTP and the queue view loads. Prod is not touched.

### M8-T28 Human: check the whole path in dev and on the phone
- status: blocked (owner action; waits for M8-T27 and the ios-1 batch)
- owner: human
- batch: alone (human)
- needs: human. On the dev admin page and a TestFlight build: give the role to a test account by its code, give consent, send an entry with name, maker and a photo, see it in the queue and not on a second account, publish, see it on the second account (name, maker, picture), add a coffee without a barcode on the admin page and pick it on the phone, take the role back; the new screens in English and German. A `human` issue with this checklist is opened when actionable.
- depends: M8-T27, M8-T20, M8-T21, M8-T22, M8-T24, M8-T25
- implements: ADR 0060
- acceptance:
  - The owner reports each step as pass, or a fix task exists for each failure.

### M8-T29 Human: licence and content questions for the lawyer
- added 2026-12-09 (ADR 0088): may we photograph coffee packaging in shops (no people, metadata stripped, kept at most 90 days, never published) and use it to build the catalogue, and later use an operator-approved packaging photo as a bag's picture copy (ADR 0072)? Also: what if a person is caught in a photo by chance?
- status: blocked (owner action)
- owner: human
- batch: alone (human)
- needs: human. The owner asks the lawyer (the lawyer item #37 gets the lines; docs/07 D5): entries typed from the package beside Open Food Facts data (ODbL share-alike), own photos of packs whose design belongs to the brand, contributor text and photos published to other users, the App Store rules for user-submitted content as ADR 0069 point 9 records them, and whether consent (Art. 6(1)(a) GDPR) is the right legal basis for contributions when published content stays after the consent is withdrawn (ADR 0069 points 4 and 8). From the proposal, "What the owner can do now".
- depends: M8-T1
- implements: ADR 0060; proposal, Licences; docs/07 D5
- acceptance:
  - The answers are recorded in docs/07 (D5) and M8-T1's ADR; each change they ask for becomes a task. Blocks no dev work; it is needed before any production release of M8, which is not planned here.

---

## Later ideas (not planned, not scheduled)

Owner ideas of 2026-11-26 for after launch or between M4 and M6. Each is planned with `/plan-milestone` when its turn comes. The notes list what a plan has to settle first, so nothing here is decided yet.

### L1 A widget to record a brew
- status: idea (owner, 2026-11-26)
- owner: ios-engineer, after a design decision by the lead
- goal: start or record a brew from the Home Screen or Lock Screen without opening the app.
- to settle before planning:
  - **What the widget does.** The shortest useful path is repeating the last brew or a saved recipe in one tap (docs/04 F2, M2-T27), and starting the timer. An interactive widget (iOS 17, App Intents) can run an intent without opening the app; a Live Activity could show a running timer. Pick one or two of these.
  - **No typed text (invariant 1).** A widget has no text input either; everything it records must be a pick from the vocabulary or a copy of an earlier brew.
  - **A second target and a shared store.** A widget extension is its own process. It needs the store, so the SwiftData store (and the per-account folders, ADR 0020) must move into an App Group container, with a migration for existing installs. That touches `ios/Cupmark/Store` and the account deletion cleanup (ADR 0031), so it needs an ADR and the Opus engineer.
  - **A human step.** The App Group and the widget's App ID are created in the Apple Developer account (the owner, as for Sign in with Apple); the entitlement goes in the project. No cloud cost.
  - **Sign-in state and the token.** The widget must not hold a token; it writes through the app's outbox and the app syncs later. Check that this keeps invariant 3.
  - **Privacy.** On-device only; the privacy manifest and the App Privacy answers need no change unless a new required-reason API is used (check).
  - **Accessibility and localisation** (en, de) as for the app.

### L2 Rate coffees from restaurants and other places of purchase
- status: idea (owner, 2026-11-26); needs the owner before anything is built
- owner: lead (design), then contract-keeper and the engineers
- goal: rate a coffee that is not a bag from the shelf: a cup in a café or restaurant, or beans bought somewhere without a barcode.
- why this is not a small task: it conflicts with three standing rules, so it needs decisions, an ADR and probably an invariant discussion with the owner:
  - **Identifying the place without typing (invariant 1).** No free text and no arbitrary strings in the API. Options to compare: (a) pick a place from the system's map search (MapKit points of interest, a first-party Apple framework, not a third-party SDK) and store only a server-generated id for it; (b) a closed list of place types (café, restaurant, bakery, roastery, shop, market, other) with no name; (c) a place the user saved earlier. A place name coming from Apple is a string that is not in the vocabulary, so storing it needs an explicit decision on invariant 1 (ADR) or must stay on the device.
  - **Location.** Finding nearby places needs the location permission. The privacy policy and the companion page say the app uses no location; the App Privacy answers (coarse or precise location) and the privacy manifest change, and the text must say so. Decide between coarse location only, location used on the device and never stored or sent, or no location at all (option b).
  - **What is being rated.** A cup has no barcode and often an unknown bean. The rating needs its own small shape: a drink type from a closed list (espresso, flat white, filter, and so on), the place (see above), the same criteria or a subset, and optionally the bean when it is known. Decide whether it reuses the brew record or is a new `Outing` model (contract change, vocabulary version bump: contract-keeper first, a new published vocabulary version, never an edit of a published one).
  - **Community data (invariants 4 and 6).** Decide whether cup ratings feed aggregates, and per place (a place's page would be a new aggregate: five distinct raters, subtract on delete, EU only) or not at all. A place is also personal data of where a person drinks coffee: the policy, the deletion cascade and the export have to cover it.
  - **Cost (invariant 5).** A server-side place table and any aggregates per place add DynamoDB items; estimate against docs/06 before deciding (pay-per-use only). Ask the owner if it adds cost.
  - **Photos.** A photo of the cup could reuse the brew photo store (M2-T42) with the same local-only rule.
- **Artfulness (owner, 2026-11-26).** The owner wants an "artfulness" score for a cup (latte art, presentation) that OTHER people can see, but at the level of the place, not the coffee:
  - It is not one of the eight bean criteria (those are about how a bean tastes and stay as they are in vocabulary v3). No vocabulary change for beans, no ninth bean criterion. It belongs to the cup-at-a-place rating of this idea, as a score of its own with the same 1 to 10 scale in half steps (a new published vocabulary version when this is built, never an edit of v3; contract-keeper first).
  - It is shown per place as an aggregate, never as one person's rating: at least five distinct raters before it is returned (invariant 4), subtracted when an account is deleted, EU only (invariant 6). The photo of the cup stays on the device (M2-T42 and ADR 0033); only the score would be shared, so the privacy text, the App Privacy answers and the manifest need the update this idea already lists.
  - It needs the place to exist first: identifying a place without typing, the location question and the cost are the same open points as above, and artfulness cannot ship before them. Until then, brew photos (M2-T42 and the gallery) stay personal and carry no score.
  - Who sees place averages (free or paid) is a product decision for the owner when the idea is planned; it affects the business model.
- first step when it is planned: a design note (ADR) answering the points above, with the owner's decision on location and invariant 1, before any contract or code.

### Share package photos with Open Food Facts (deferred by the owner, 2026-12-04)
- Photos first, no typed text; an explicit tap per upload; sent through our server with an anonymous per-user id; only barcoded products; metadata stripped.
- Before it: privacy policy and terms (#37), the CC BY-SA licence in them (irrevocable), where their servers are (invariant 6), an Open Food Facts account and API usage form (human), the secret stored in AWS.

### Retailer listing and opt-in offers (direction: ADR 0059; not planned)
- Plan in `docs/08-monetization-strategy.md`, "Retailers". Nothing is built before a chain or merchant shows interest, except a consent text that names retailers.

### M2-T174 iOS: photos are stored small (JPEG at a sensible size), the bag look is no longer a large PNG
- status: in-progress (built on the Mac, waits for the reviewer)
- note for the reviewer: Cup photos 1600 px / 600 KiB, label photos 2048 px / 1 MiB (server limits unchanged, now Limits.serverMaxBytes for the presigned post), both shrink rather than fail; bag look is HEIC with alpha (9.8 KB against 98.7 KB as PNG for the 250x340 art), kept label at most 720 px. No store schema or contract change; old files are not re-encoded (decided: not worth the risk). The backdrop is already no longer made (M2-T196).
- owner: ios-engineer
- batch: ios-images (with M2-T172, M2-T173) or the next app batch; store format change: check with the store and sync rules before batching (2026-12-08: not in ios-methods; the app batch after it)
- depends: none
- implements: owner request of 2026-12-07 ("photos taken get stored and sized efficiently rather than as large pngs")
- acceptance:
  - Findings to confirm first (put them in the pull request): cup photos (`BrewPhotoLimits.encoding`, 2048 px, up to 2 MiB) and label photos (`LabelPhotoEncoder.Limits.upload`, 4096 px, up to 8 MiB) are already baseline JPEGs without metadata; the large PNGs are the bag look made from the package photo (`BagLookMaker`: the tinted bag and the backdrop are encoded `.png`, the label `.jpeg`).
  - Bag look: the bag and the backdrop are stored as lossy files at the pixel size they are shown at (the display's pixel size, at most 1200 px on the long side), HEIC or JPEG with the alpha where the cut-out needs it (WebP or HEIC with alpha, or a PNG only where a transparent edge cannot be kept otherwise, at a reduced size and 8 bit); a test shows the stored size of a typical bag look is at most 25 percent of today's.
  - Cup photos: longest side 1600 px and at most 600 KB (qualities 0.8 down to 0.45); label photos keep what the server accepts (contract, ADR 0016) but are encoded at 2048 px and at most 1 MiB, which stays readable for the label check. State the numbers and the reason in the pull request.
  - Existing files stay readable and are not rewritten on open; an optional one-time background re-encode on the free-space clean-up may shrink old files (a decision for the pull request, only if it is safe offline and idempotent; never delete an original before the new file is verified).
  - Backup and export carry the smaller files; the privacy wording does not change.
  - Tests: encoder size limits with fixed fixture images, orientation and metadata stay stripped, old large files still load, bag look size test.
  - Mac: the `ios` job.

### M2-T176 iOS: remove the hidden offer preview before the public launch
- status: todo (owner-triggered: when the owner says the offer is decided or the public launch is near; and in every case before the first App Store or App Review submission, because App Review builds carry a sandbox receipt and would open the gate, guideline 2.3.1)
- owner: ios-engineer
- depends: M2-T175
- implements: M2-T175
- acceptance:
  - Delete the folder `ios/Cupmark/OfferPreview/` (`OfferPreviewGate.swift`, `OfferPreviewModel.swift`, `OfferPreviewViews.swift`), `ios/CupmarkTests/OfferPreviewTests.swift` and `ios/CupmarkUITests/OfferPreviewUITests.swift`.
  - Remove the wiring: in `ios/Cupmark/RootView.swift` the `offerPreview` state, `.environment(\.offerPreview, ...)`, `.offerPreviewBanner(...)` and `offerPreview.provider(over:)` (back to `.environment(\.entitlementProvider, entitlementProvider)`); in `ios/Cupmark/Shelf/ShelfScreen.swift` the `offerPreview` environment value, `.offerPreviewSwitch()`, the `.allowsHitTesting(offerPreview?.isAvailable ?? false)` (back to `false`) and `.underlyingProvider` in `serverProvider()`; in `ios/Cupmark/Welcome/WelcomeModel.swift` the `PreviewEntitlementProvider` unwrap; the keys `preview.paid`, `preview.free`, `preview.switch` in `Localizable.xcstrings` and `L10n.swift`.
  - Remove the note in docs/04 (title screen, "Offer preview") and the section in `ios/README.md`.
  - A search for `OfferPreview`, `offerPreview` and `PreviewEntitlementProvider` finds nothing; the string, colour and accessibility audits and the `ios` job pass. Mac: the UI run (smoke set, ADR 0075).

### M2-T186 iOS: every place that names or hard-codes 5 raters follows the new number of 3
- status: in-progress (2026-12-09; ready for the reviewer. Note for the reviewer: `CommunityState.minimumRaters` is 3 and is the one number; any `raters` below it is `.notEnoughRatings` in `CommunityState` and `BeanPageState` (invariant 4: the client guard refuses a body that breaks the contract). The "x of 3 ratings" progress text was dropped because the server never serves a count below 3 (invariant 4), so there is no count to show. Recipe ranges have no client count to test (ADR 0047). `explore-five-raters` is now `explore-min-raters`; the consent text in the app says 3 and a line is in the lawyer checklist; `site/` is untouched on purpose.)
- owner: ios-engineer
- batch: alone (touches the community and explore screens and the strings; not batched with the bag-screen batches)
- depends: M2-T185
- implements: M2-T184; docs/04 (community numbers); ADR of M2-T184
- reading (checked in the code): `CommunityState.minimumRaters` (`ios/Cupmark/Community/CommunityState.swift`, used by `ExploreBeanModel` as `CommunityState.minimumRaters`) is the app's copy of the rule; comments and texts that name 5: `CommunityState.swift`, `CommunityViews.swift`, `Explore/ExploreBeanModel.swift` ("5 or more", "Fewer than 5 raters"), `Explore/ExploreRecipeRanges.swift`, `ExploreBeanScreen.swift` and `ExploreScreen.swift` (identifier `explore-five-raters`), the strings in `Localizable.xcstrings` and `L10n.swift` (the "not enough ratings" sentences and the progress text), `ios/README.md`, UI tests `ExploreUITests`, `CommunityNumbersUITests`, `CommunityBeforeRatingUITests`, and the generated `API.swift` comments (regenerated by M2-T185). A fresh `grep` for "raters", "5 ratings", "of 5", "five" over `ios/` at the start of the task is the list; do not trust this one.
- acceptance:
  - `CommunityState.minimumRaters` is 3 and is the only number in the app for this rule; every comment, string (en and de) and test that says 5 for this rule says 3; the progress text reads "x of 3 ratings" (de: "x von 3 Bewertungen"), where x is the server's count when the server gives one, else the existing sentence without a number (the app never invents a count); the identifier `explore-five-raters` is renamed to a neutral `explore-min-raters` in code and tests. The app still shows no number the server did not return: the client check against the minimum stays as a second guard (a body with 2 raters shows the sentence, with 3 the number).
  - Strings: the string audit passes (en and de complete, plural forms where a count is spoken); VoiceOver reads the new sentence; the diagram of M2-T181/T182 uses the same constant for its community shape.
  - Tests: model tests at 2, 3 and 4 raters for the bean page, the confirm screen, the give-to-get overall-only state and the recipe ranges; UI tests changed to the new number, not weakened; a search of `ios/` finds no remaining "5 raters" meaning this rule.
  - Mac: the `ios` job and the touched UI tests; one UI run (smoke set, ADR 0075).

### M2-T187 Privacy text and lawyer checklist: the lower threshold of 3 raters (lawyer check, not blocking)
- status: todo
- owner decision, 2026-12-08: the website pages are deferred to the website rework before launch ("defer ... we will do a rework before launch"). Until then `site/` and its test keep saying five, and M2-T185 and T186 do not wait for it. The rework must say 3 and must be done before launch.
- owner: contract-keeper (text and docs only)
- batch: alone
- depends: M2-T184
- implements: M2-T184; `docs/design/privacy-lawyer-checklist.md`; the privacy text of the app and the web page (find them with a search for "5 raters", "five ratings" and "aggregate" in `docs/`, `ios/Cupmark/Localizable.xcstrings` and the privacy page source)
- acceptance:
  - The privacy text (app and the published privacy page source, en and de) says that community numbers are shown only when at least 3 different people have rated; no other change to the privacy text; the strings change together with M2-T186 or after it (if the string sits in `Localizable.xcstrings`, the change is made in the same pull request as M2-T186 instead and this task only records it).
  - A new entry in `docs/design/privacy-lawyer-checklist.md`: "Minimum of 3 distinct raters for aggregates (ADR of M2-T184)": the question for the lawyer (is a mean of 3 pseudonymous ratings, with no free text, anonymous enough under GDPR and the age and consent rules the checklist already covers; is "at least 3 people" wording sufficient in the privacy text), the facts (the data are ids from the closed vocabulary, a 3-rater mean, no free text, no other user ids), the old rule for comparison (5), and the status "open, lawyer check, not blocking".
  - needs: human (owner): the lawyer check is an owner action; open a GitHub issue with the label `human` when this task is done (checklist item, links to the task and pull request); it does not block the app or the deploy.
  - Tests: `scripts/check-no-free-text.sh` passes; docs and strings only.

### M2-T188 Tooling: the full UI run uses two simulators at the same time
- status: todo
- owner: ios-engineer (scripts only; no app code)
- batch: alone (tooling)
- depends: none
- implements: owner request of 2026-12-07 ("actually, do two simulators"): the full UI run took about 90 minutes on one simulator; split it over two.
- acceptance:
  - `scripts/local-check.sh --ui-full` splits the UI test classes into two groups of about equal expected time (a fixed list kept in one place in `scripts/`, with a test that fails when a UI test class is in neither group, so a new class cannot be forgotten) and runs the two groups at the same time, each on its own simulator (two named simulators created or reused by the script, each with its own derived data folder and `scripts/ci/prime-storekit.sh` run once per simulator), then merges the two results into one pass or fail with the failing tests named.
  - The unit tests stay on one simulator and run first. `--ui` (the lighter suite) may also use the two simulators. Clean up: both simulators are shut down and erased after the run (disk upkeep rule); a failed or interrupted run leaves no simulator running.
  - Measure and write down in `scripts/README` or the script help: time of the full run before and after on this Mac; if the run is not at least 30 percent faster, say so and keep the split only if it is not slower.
  - The AccessibilityAuditTests stay skipped as today. The run must give the same set of executed tests as one simulator (test: the two groups together equal the one-simulator list).
  - Tests: `scripts/local-check.test.mjs` covers the split (every class in exactly one group, the commands built for both simulators, the merge of two results including one failure); a real full run on this Mac is the demonstration. Docs: the next-task skill and CLAUDE.md "Environment notes" one line each.

### M2-T190 ADR and docs: move brews from one bag to another (replaces "Wrong coffee?" for a bag with brews)
- status: todo
- owner: contract-keeper (ADR and docs only; no `contracts/` change, see the reading)
- batch: alone
- depends: none (written next to M2-T189, whose part 2 removes the row)
- implements: owner decision of 2026-12-07 (the "Wrong coffee?" row goes, ADR 0064 describes the swap) and owner request "find a mechanism that supports the user moving bagless brews"; docs/04 (bag screen, brews); ADR 0012, ADR 0064, ADR 0025
- reading (checked in the code and contract, 2026-12-07):
  - A brew names its bag with `shelf_entry_id` in `BrewInput`, and `PUT /brews/{brew_id}` (`replaceBrew`) already accepts another `shelf_entry_id`: `replaceBrew` in `backend/src/repository/repository.ts` checks that the new entry exists in the caller's partition (404 otherwise) and moves `brewCount` from the old to the new entry in the same transaction (ADR 0012). So moving a brew is an edit of that brew; no new endpoint, no field, no vocabulary change, no contract change.
  - The app: `StoredBrew.shelfEntry` is the relationship; the pull (`Puller`) already re-links a pulled brew to the bag the server names; a local edit goes through `markUpdated(brew)` and one queued `PUT /brews/{brew_id}` (as `rateBrew` does). Remove of a bag is blocked only by `liveBrewCount > 0` (`AccountStore.markDeleted`, `ShelfEntryEditorModel.delete`), so a bag whose brews have moved can be removed with what exists.
  - Brew photos, private notes (ADR 0044) and the rating hang on the brew's local id, not the bag, so they move with it; the server holds no photos and no notes.
  - Aggregates: the nightly rebuild takes each cup's coffee from the shelf entry (ADR 0064 point 12), so a moved brew counts for the target bag's coffee at the next successful run, for its original day; nothing is recomputed at the time and no task is needed. If both bags have the same coffee nothing changes in any aggregate. Give-to-get reads the bags (ADR 0064 point 3) and follows at once.
- acceptance:
  - A new ADR (next free number) decides: (1) the mechanism is one `PUT /brews/{brew_id}` per moved brew with the target bag's `shelf_entry_id`, everything else of the body unchanged, in particular `vocabulary_version` stays the brew's own (a move never raises it; the pinned-vocabulary rule: the app only writes a version it bundles, and a brew stored with a newer version than the app is read-only and cannot be moved); (2) several brews are several queued operations, each idempotent, with no batch endpoint (a batch call would be a contract change for a rare action); (3) offline first: the local relationship changes in one save with the queued operations (ADR 0025); (4) conflict rules, last write wins as ADR 0025: a move not yet sent is not undone by a pull; a stale edit of the same brew from another device (for example a rating made before it learned of the move) must not move the brew back, so new builds read `GET /brews/{brew_id}` before sending a brew `PUT` that is not a move and send the server's `shelf_entry_id` if it differs (the answer of ADR 0064 point 9, one extra read per such write; older builds can still move it back, accepted); (5) the target must exist: a target bag still `pendingCreate` makes the move wait for the bag's create, a target that the server refuses or has lost parks the operation and shows it on the sync issues screen, and the brew stays where the server has it until then; (6) a bag with no brews left is not removed by itself (deleting data is the person's act); the person removes it with the existing Remove, which now works; (7) free and paid users are the same: moving is personal log and needs no entitlement; (8) aggregates and give-to-get as in the reading; the 3-rater (M2-T184) or 5-rater minimum applies to the nightly items as before.
  - The ADR says what replaces "Wrong coffee?" for a bag with brews and for one without: nothing. A wrong coffee is corrected by moving its brews to the right bag (an existing bag or a new one made through the add flow) and removing the empty bag. For a bag without brews: Remove, then add the right coffee. The owner accepted this on 2026-12-07; ADR 0064 gets a line "the app part (M2-T152) is withdrawn by the ADR of M2-T190; the server part stays".
  - docs/04 (bag screen and brews) describes the move (paths and tap counts below); docs/07 and `docs/design/` need no change unless they name "Wrong coffee?" (search and fix the sentence). `scripts/check-no-free-text.sh` passes.
  - Tap counts (written into the ADR, tested by M2-T193 and M2-T194): from the bag screen, to move all brews to an existing bag: "Move brews" (1), "Select all" (2), "Next" (3), the target bag (4), "Move" in the confirmation (5). One brew from the brew's screen to an existing bag: "Move to another bag" (1), the target bag (2), "Move" in the confirmation (3). To a new bag for the right coffee: the same, but the target step is "New bag" and then the existing add flow (scan or search, about three taps for a catalogue coffee), after which the person lands on the confirmation with the new bag chosen; no step types text.
  - Tests: docs only; links resolve.

### M2-T191 Backend: pin that a brew can move to another bag (tests, no new endpoint)
- status: todo
- owner: backend-engineer
- batch: alone (backend)
- depends: M2-T190
- implements: ADR of M2-T190; ADR 0012; ADR 0064 points 3 and 12; `replaceBrew` in `backend/src/repository/repository.ts`
- acceptance:
  - Tests (unit and, where DynamoDB Local runs, integration) that `PUT /brews/{brew_id}` with another `shelf_entry_id`: (a) answers 200 and `GET /brews/{brew_id}` and `GET /brews` show the new bag; (b) the old entry's `brewCount` goes down by 1 and the new one's up by 1, in one transaction, also when `brewed_at` changes in the same request (the delete-and-put branch); (c) a target that does not exist or belongs to another user answers 404 and changes nothing (the user comes from the token); (d) repeating the same request gives the same state and the same counts; (e) moving 120 brews one by one leaves both counts exact; (f) after the move `DELETE /shelf/{old}` succeeds when its count is 0 and still answers 409 when it is not; (g) give-to-get follows the entry: a rated brew moved to a bag of coffee B unlocks B and no longer A unless another bag of A has a rated brew; (h) a brew write racing the move ends with exact counts after the retries of ADR 0012.
  - A test that the nightly rebuild (the existing aggregation test harness) counts a moved brew's cup for the target bag's coffee with its original day, and no longer for the old coffee; the minimum-raters rule applies to both items.
  - If a test finds a defect, fix it in this task (small) and say so in the pull request; then the server needs a dev deploy before M2-T192's check on a device (the lead may approve it as before; mind the deploy hold of the ratings tasks). With no code change there is nothing to deploy.
  - `backend/README.md` names the move in the brew section; no change in `contracts/` (`npm test` in `backend/` passes).

### M2-T192 iOS store and sync: move brews to another bag (one write, queued updates, no revert)
- status: todo
- owner: ios-engineer
- batch: alone (store and sync; never batched)
- depends: M2-T190, M2-T191
- implements: ADR of M2-T190 points 1 to 5; ADR 0025; docs/04 brews
- acceptance:
  - `AccountStore.moveBrews(_ brews: [StoredBrew], to bag: StoredShelfEntry)`: in one `write` (one save on the caller's actor) every brew that is not removed gets `shelfEntry = bag` and `markUpdated(brew)`; the brews' ratings, `vocabularyVersion`, photos and notes are untouched. A brew already on the target bag is skipped. Throws and changes nothing when the target is removed or `pendingDelete`, when any brew is removed (`pendingDelete`), or when any brew was stored with a newer vocabulary than the app (`newerVocabulary`, read-only). An empty list does nothing.
  - Queue: a brew the server has gets `pendingUpdate` and one `PUT /brews/{brew_id}` (no second operation if an unsent update already exists, `enqueueEdit(of:)`); a brew whose create is unsent keeps that one create, which carries the new bag; the body is built from the stored brew when sent, so it names the target's server id.
  - Order: a move to a bag that is still `pendingCreate` (made offline, also with a pending coffee, M2-T25) is sent after that bag's create, whatever the operations' sequence numbers (the engine defers the brew operation, as it does for a brew on a pending bag, and does not park it as `missingServerID`); a test covers: new bag offline, brews moved, app killed and restarted, reconnect, all arrive in the right order and the server's counts are exact.
  - The pull does not undo a move that has not been sent (a brew `pendingUpdate` keeps its local bag, as today for other fields); after it is sent a pull shows the server's bag. A brew pulled onto a different bag (moved on another device) is re-linked, and its photos and notes follow (test).
  - No revert by a stale edit (ADR of M2-T190 point 4): a brew `PUT` that is not a move first reads `GET /brews/{brew_id}` and sends the server's `shelf_entry_id` if it differs from the local one and the local bag was not changed by an unsent move (an operation marker, as for the coffee change of ADR 0064 point 9, no new field in the API); a 404 on that read is handled as today. Tests with a fake server: device A moves, device B (stale) rates, the brew stays on A's bag.
  - Failures: a refused move (404 target, then parked) leaves the brew's local bag as chosen and shows on the sync issues screen with the existing wording; the existing "retry" and "discard" keep working, discard puts the brew back on the server's bag (test); a 409, 429 or network error is retried as for every brew `PUT`.
  - Remove of the source bag: after every brew has moved (`liveBrewCount` 0) `markDeleted` succeeds and the bag's DELETE is queued after the brews' updates, so the server's count is 0 when it arrives; if a brew the device did not know (logged elsewhere) makes the server answer 409, the existing 409 path restores the bag (test).
  - Free and paid: no entitlement check; no network call is needed to move.
  - Tests: `AccountStoreTests` (write, throws, rollback of the whole batch when one brew fails), `SyncEngineTests` (order, restart, idempotent resend, stale edit, discard), `PullerTests` (re-link and unsent move kept); the existing outbox, pull and store tests pass; no schema change (no new model version; if one is found necessary, stop and raise it).
  - Mac: the `ios` job (store and sync, one run, and no UI in this task).

### M2-T193 iOS: "Move brews" on the bag screen (several brews to another bag)
- status: todo
- owner: ios-engineer
- batch: ios-move (with M2-T194; the same macOS run; M2-T192 is merged first, since it changes the store)
- depends: M2-T192, M2-T189
- implements: ADR of M2-T190; docs/04 bag screen
- acceptance:
  - A "Move brews" row (de: "Brews verschieben") in the bag's menu and, when the bag has at least one brew that is not removed, in the "My brews" group; with no brews it is not shown (nothing to move). Tapping it pushes a list of the bag's brews (date, method, rating overall, newest first, one compact row each, the same row look as the brew list) with a checkbox per row and "Select all" at the top; "Next" is off until one is chosen. A brew that is read-only (newer vocabulary) is shown off with the reason, as every greyed-out button of the app explains itself.
  - Next pushes the target list: all the person's other bags (not removed), each with the same bag line as the shelf (name, coffee, roaster, brew count; most recent first), a search is not needed (the shelf has no search either: list only); and a first row "New bag for another coffee" (the add flow of M2-T194, which returns here with the new bag chosen).
  - A confirmation (a sheet, not typed) says "Move 3 brews (2 rated) to <bag>?" with plural forms (en and de), and for a target whose coffee differs from this bag's one more sentence "Ratings count for <coffee> from then on" (the app's own statement of ADR 0064 point 12; no number from the community is shown); then one "Move" button. After it the app returns to this bag's screen, with the brews gone from "My brews" and its statistics and the diagram (M2-T181) recomputed, a short confirmation line (a toast of the app's existing kind) with "Show bag" that opens the target; VoiceOver announces the result.
  - What happens to the empty bag: when the last brew leaves, the bag screen simply shows no brews and "Remove" is now enabled (it was blocked only by brews); the reason text under a disabled Remove ("This bag has brews") adds the way out: "Move the brews to another bag to remove it" (en and de), so the person finds the path from the place where they are stuck. Nothing is removed without the person's Remove tap and its existing confirmation.
  - The "Wrong coffee?" row stays gone (M2-T189 part 2); nothing is added in its place beyond the above. The string audit passes (en and de, plural forms); no control accepts typed text; `scripts/check-no-free-text.sh` passes.
  - Tap count (tested): bag screen, "Move brews" (1), "Select all" (2), "Next" (3), the target bag (4), "Move" (5) for all brews to an existing bag; one brew chosen instead of all is the same count. The test asserts 5.
  - Tests: model tests (selection, select all, none chosen, read-only brew, a target list without the source and without removed bags, the confirmation text for one, two and many, same coffee and different coffee); UI tests for the whole path with fixtures (two bags, three brews) offline in airplane mode: the brews are on the target at once, the source shows none, Remove then works, and after the sync stub runs the fake server holds the new bags; accessibility labels and Dynamic Type at the largest size.
  - Mac: the `ios` job and the touched UI tests; the UI run once for the batch (smoke set, ADR 0075).

### M2-T194 iOS: "Move to another bag" on one brew, and "New bag for another coffee" through the add flow
- status: todo
- owner: ios-engineer
- batch: ios-move (with M2-T193)
- depends: M2-T192, M2-T189
- implements: ADR of M2-T190; docs/04 brews and the add flow (scan, describe, catalogue)
- acceptance:
  - On the brew's own screen (the one that shows the brew, its rating and photos and has its delete, `RatingScreen`) a "Move to another bag" row (de: "In andere Packung verschieben") in the same menu as delete; it opens the target list of M2-T193 (the same view, reused), then the confirmation ("Move this brew (rated) to <bag>?"), then returns to the brew, which now shows the new bag's name in its header, and the "Show bag" action. Off, with the reason, for a removed or read-only brew.
  - "New bag for another coffee" (both entry points): opens the existing add flow (scan, describe, catalogue pick) in a mode that creates the bag through the same path as today (`addShelfEntry`, offline, pending coffee allowed, M2-T25) and, when the person finishes it, returns to the confirmation with the new bag chosen; cancel at any point returns to the target list and leaves nothing behind (no bag is created before the add flow's own save). The bag is created in front of the shelf as for any new bag. No new typed field (the own name and own roaster of ADR 0058 are available as in the add flow, nothing more).
  - Tap count (tested): one brew to an existing bag: "Move to another bag" (1), the bag (2), "Move" (3). To a new bag for a catalogue coffee: "Move to another bag" (1), "New bag" (2), then the add flow's own taps to pick the coffee, then "Move" (the add flow's count is not changed by this task).
  - Sync: the new bag is `pendingCreate` and the brew's update waits for it (M2-T192); a UI test offline: add the new bag and move, kill and relaunch the app, still there; with the sync stub: the order of requests is bag create, then brew update, and the old bag's count on the server is one lower.
  - Tests: model tests for the single-brew path and the add-flow return (including cancel); UI tests for both paths; strings en and de; no typed text; check-no-free-text passes.
  - Mac: the `ios` job and the touched UI tests (with M2-T193 one UI run for the batch (smoke set, ADR 0075)).

### M2-T195 Device check of moving brews (owner)
- status: todo
- owner: lead (prepares), the owner checks
- batch: alone
- depends: M2-T193, M2-T194
- needs: human (owner): a TestFlight build on the owner's request (the owner triggers builds) and a device check. Open one GitHub issue with the label `human` as soon as the build exists, with this checklist: (1) a bag with two brews: "Move brews", select all, pick another bag, Move; the other bag shows both brews and their photos, the first bag shows none and Remove works; (2) one brew from its own screen to a new bag for another coffee (airplane mode on, then off): the order on the second device after a pull is the same; (3) the brew rated on a second device that has not pulled yet does not bring it back; (4) the next day, with a paid account that has 3 or more raters of the coffee, the community numbers of the old and new coffee follow (this needs the nightly run; informational); (5) the Remove reason text on a bag with brews points to "Move brews".
- acceptance: the issue exists and is current; the owner ticks the list or names the defects, which become tasks.

## M9 Brew methods and machine brews

Goal (owner, 2026-12-07): the brew method list shows what people most often use, in order of likelihood, with the rarer methods behind a switch; and a fully automatic machine (Vollautomat) or a pod machine can be logged the way those machines are set, on their category wheels, not in grams.

Proposal for the owner (plain words; the ADR in M9-T1 settles it):

1. **Order and the basic list.** Default list, most likely first: Fully automatic (Vollautomat), Pod or capsule machine (Tab/Pad machine), Espresso (portafilter, Siebträger), Moka pot, Filter coffee, Cold brew. The pod machine is new in the vocabulary; the others exist (`fully_automatic`, `espresso`, `moka_pot`, `batch_filter`, `cold_brew`).
2. **Advanced brewing techniques.** Behind one switch "Advanced brewing techniques" (Settings > Brewing methods, off by default): V60, French press, AeroPress, Chemex, Kalita, Cezve, Siphon, in that order of likelihood. The same Settings page lists each advanced method, so one can be switched on alone. A method already used in a brew you are editing or looking at is always shown, switch or not. The switch only changes what the picker offers; it is stored on the phone, never sent, and changes no data or aggregate.
3. **Machine brews on the category wheel.** A Vollautomat or pod machine has no grams or grinder in the user's hands, only a wheel for strength and one for the amount of water. For these methods the brew form shows two wheels instead of dose, water and grind: **strength** (5 steps, mild to extra strong) and **amount** (5 steps: ristretto, espresso, coffee, long, extra long). They are closed vocabulary ids, so no typed number or text (invariant 1). Ratings, recipes and the community's top settings then count steps, not grams, for these methods. Dose and water in grams stay for the other methods. If the owner's machine has a different number of steps, a later vocabulary version adds more; the ids of old steps never change.
4. **Not done here:** per-machine models, brand names, or a free-text wheel label (all would need free text or a long closed list).

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M9-T1 | the ADR; the owner answers the two questions in it |
| alone (contract) | M9-T2 | vocabulary v7 and the API brew fields |
| backend | M9-T3 | accept, check, store and aggregate the new fields |
| alone (store and sync) | M9-T4 | the app's store and sync for the new fields |
| ios | M9-T5 to T9 | method order and switch, machine wheels, display, recipes and top settings; one full UI run |
| alone (deploy, human) | M9-T10, T11 | dev deploy; the phone check |

### M9-T11 Human: check methods and machine wheels on the phone
- status: blocked (owner action; waits for M9-T10 and the ios-methods batch)
- owner: human
- depends: M9-T9, M9-T10
- implements: owner request of 2026-12-07
- acceptance:
  - A GitHub issue with the label `human` lists, one at a time: the order of the picker; the switch and the per-method rows; the wheels for the owner's own Vollautomat (do the steps match the machine?); an old brew still opens; a V60 brew stays visible with the switch off.

## M10 Brew tutorials

Goal (owner, 2026-12-07): when a brew is made, the person can open a tutorial for the preparation method they chose: step by step instructions with helpful pictures made with fal.ai.

Facts and defaults: fal.ai is already approved by the owner for the app's art (2026-11-30, D17; `scripts/art/README.md`, `art/title-screen/README.md`); the key is never stored in the repo (`FAL_KEY` in the environment or the proxy), and a flux call costs a few cents. The tutorial pictures are made offline by a script and shipped in the app's asset catalogue; the app calls no image service (invariant 7). The texts are written by us (original wording, no copied guides), kept in the app's string catalogue in en and de, one tutorial per method id of the vocabulary (basic methods first, the advanced ones and the machine methods of M9 after). No user text is involved (invariant 1). An owner budget cap for image calls is part of M10-T1.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M10-T1 | the ADR: scope, format, picture style, budget cap |
| alone (content) | M10-T2 | the step texts en and de for every method, reviewed by the owner |
| tooling | M10-T3, T4 | the picture script and the first sample; the owner checks the style |
| ios | M10-T5 to T8 | the tutorial in the brew form, strings, pictures, tests; one full UI run |
| alone (human) | M10-T9 | the phone check |
| alone (design) | M10-T10 | ADR 0092: tutorials managed on the admin page (done) |
| alone (contract) | M10-T11, T12 | rules file and audit v6; then the admin and app routes |
| backend | M10-T13 to T17 | store and validation, admin text routes, app read route, photo routes, picture route (T13 alone: it holds the item layout) |
| alone (infra) | M10-T18 | the two functions, routes, the switch, dark |
| admin-tutorials | M10-T19, T20 | the Tutorials view: texts; photos |
| alone (deploy) | M10-T21 | dev deploy with or after M11-T17 |
| ios-tutorials-2 | M10-T22 to T24 | read and cache with fallback, lazy photos, audits and tests (after T21) |
| alone (docs) | M10-T25 | docs 04, 05, 06 and the admin README |
| alone (contract) | M10-T27 | the publish 409 names its reasons |
| alone (human) | M10-T26 | the owner's first photos and a text edit in closed testing |

Owner change of 2026-12-10 (ADR 0092, amends ADR 0082): one AI hero picture per method (13, not 97) as a placeholder; a shotlist for the owner's own photographs; a Tutorials section on the admin page to upload and manage photos and to rewrite the step texts (draft and publish); the app reads published texts and photos from a read-only route with a cache and the shipped texts as the offline fallback, and hides a step's photo until it exists. The seventh exception to invariant 1 (operator-written tutorial texts, response only) is approved by the owner; the lead writes the CLAUDE.md wording. M10-T3 to T8 keep their numbers and are re-scoped below; T10 to T26 are new.

### M10-T2 Content: the step texts for every method, en and de
- status: in-review (files and lint done 2026-12-10: `contracts/reference/tutorials.v1.json`, `tutorial-texts.v1.json`, `contracts/lib/tutorials.mjs`; reading list `docs/design/tutorial-texts-for-review.md`; done when the owner has read the texts and the reviewer approved; owner edits become edits of this task)
- owner: planner
- depends: M10-T1, M9-T2
- implements: ADR 0082
- acceptance:
  - `contracts/reference/tutorials.v1.json` (step order and picture names) and the texts for every method of vocabulary v7, en and de, each step one or two short sentences in plain words, original wording, no brand names, quantities only as ranges the vocabulary or the recipe ranges already contain; safety lines where hot water or steam is used. A lint checks every method id has a tutorial, every step has both languages and a picture name, and no text is longer than the ADR's limit.
  - The owner reads the texts (a GitHub issue with the label `human`, one checklist per method group) before pictures are made; changes become edits of this task.

### M10-T5 iOS: the tutorial screen
- status: needs-mac-verification (built 2026-12-12 in batch ios-tutorials; unit tests and the UI test are written, the Mac run is pending; ADR 0082 as amended by ADR 0092)
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T4, M10-T1
- implements: ADR 0082 as amended by ADR 0092
- acceptance:
  - A generic tutorial screen driven by the reference file and the method id: step card with the text and, only where a step has one, the picture, swipe or Next, progress dots, a Close button; the picture is decorative for VoiceOver (the step text is read); Dynamic Type: the picture shrinks, the text wraps and scrolls; Reduce Motion respected; strings en and de through the catalogue (the shipped fallback). A step with no photo draws no picture and keeps no empty space; the method's hero picture (shipped asset, M10-T4) shows on the first card only (ADR 0092 point 7). The screen reads its content through one small model (`TutorialContent`: step id, text en and de, optional photo reference, optional hero reference) built here from the shipped file only; the server content joins it in M10-T22. Pure model tests (step order, first and last step, a method without a tutorial gives none, a step without a photo has no picture, the hero only on the first card).

### M10-T6 iOS: the "How to brew" entry in the brew form
- status: needs-mac-verification (built 2026-12-12 in batch ios-tutorials; the How to brew button and its UI test are written; tap counts in the PR; the Mac run is pending)
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T5
- implements: ADR 0082
- acceptance:
  - After a method is chosen, the brew form shows "How to brew" (a button of at least 44 pt) that opens the tutorial of that method; changing the method changes the tutorial; a method without a tutorial hides the button; nothing is saved or sent by opening it; the repeat-brew path and the Save button take the same taps as before (count in the PR). Where the person's recipe has amounts (dose, water), the matching steps show them (display only).
  - UI test: choose a method, open the tutorial, go to the last step, close; the brew can still be saved. Existing brew UI tests pass unchanged.

### M10-T7 iOS: the tutorials for all methods
- status: needs-mac-verification (built 2026-12-12 in batch ios-tutorials: the 13 hero pictures, 487,725 bytes at 800 px; the generated data and the catalogue entries; the Mac run is pending)
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T6, M9-T6
- implements: ADR 0082 as amended by ADR 0092
- acceptance:
  - The texts and reference entries of every method of vocabulary v7 are in the app as the shipped fallback (catalogue entries generated from `tutorial-texts.v1.json`), including the machine methods, and the hero picture of every method is in the asset catalogue; a test fails if a method id has no tutorial or no hero, or a hero name points to a missing asset. The app size effect is measured (about 1 MB expected) and written in the PR; the colour, accessibility and string audits pass.

### M10-T8 iOS: audits and docs for the tutorials batch
- status: needs-mac-verification (built 2026-12-12 in batch ios-tutorials: docs/04 brew log updated, art README filled in; the Mac run of the smoke set is pending)
- owner: ios-engineer
- batch: ios-tutorials
- depends: M10-T7
- implements: ADR 0082
- acceptance:
  - docs/04 (brew logging) and the design notes updated (shipped texts and heroes; the server part follows in M10-T22 to T25); Sources lists the picture tool as the art's origin only if the rights statement says so; the privacy texts need no change (state why in the PR). Mac: the `ios` job and the UI run (smoke set, `scripts/local-check.sh --ui-smoke`, ADR 0075) for the batch.

### M10-T9 Human: check the tutorials on the phone
- status: blocked (owner action; waits for the ios-tutorials batch)
- owner: human
- depends: M10-T8
- acceptance:
  - One at a time on the phone: the button appears after a method is chosen; the steps and hero pictures are right for two or three methods the owner knows well (a wrong picture or step is reported); Close and saving a brew work; nothing is slower. (The server-driven part, photos and rewritten texts, is checked in M10-T26.)

### M10-T18 Infra: the tutorial functions, routes, prefix and the switch (dark)
- status: in-review (2026-12-14: built and tested offline, no guardrail change needed; done when the `cdk diff --no-lookups` against the deployed dev stack is shown in the PR by the lead with the dev profile, then deployed with M10-T21)
- owner: infra-engineer
- batch: alone (infra)
- depends: M10-T12, M10-T14, M10-T15, M10-T16, M10-T17, M11-T10
- needs: human only if `cdk diff` shows that the permission boundary of the deploy role must be widened for the two new roles; then the owner applies the guardrail change (`scripts/aws/apply-guardrails.sh`) before the deploy (M10-T21), and a `human` issue says exactly which statement.
- implements: ADR 0092 points 8 and 9; CLAUDE.md invariants 5, 6, 9
- acceptance:
  - A function `cupmark-<stage>-admin-tutorials` and its admin routes on the existing admin API behind the operator authorizer only (template test: none on the app authorizer): own role with the tutorial items, `s3:PutObject` and `s3:GetObject` on `uploads/operator/*` and `tutorial/*`, no delete, no listing; reserved concurrency (no provisioned), a log group with retention set.
  - A function `cupmark-<stage>-tutorials-read` serving `GET /tutorials` and `GET /tutorial_pictures/{picture_id}` on the app API behind the app authorizer; own read-only role (the tutorial items, `s3:GetObject` on `tutorial/*`); the SSM standard parameter `/cupmark/<stage>/tutorials-enabled` created off in every stage, readable by both functions only.
  - The photo bucket's CORS for the admin origin already allows the staging POST (ADR 0088); no new bucket, no CloudFront, no `sharp`. Template tests: no NAT, no VPC, no WAF, no fixed-fee resource, `cupmark-` names and `project=cupmark` tags, the existing routes, roles and pools unchanged, no resource of another project referenced. `cdk diff` is shown in the PR. `cdk synth` and `npm test` in `infra/` pass. Not deployed. docs/05 components and docs/06 cost lines (estimates) updated.

### M10-T21 Dev: deploy the tutorial functions and set the dev switch
- status: blocked (waits for M10-T18 merged and for M11-T17, the admin hosting and API in dev)
- owner: infra-engineer (run by the Mac lead under ADR 0054)
- batch: alone (deploy)
- depends: M10-T18, M10-T19, M10-T20, M11-T17
- needs: human only for a boundary change named in M10-T18; the dev deploy itself is the lead's under ADR 0054. Nothing is deployed to prod; prod needs the owner's own yes.
- implements: ADR 0054; ADR 0092 point 9
- acceptance:
  - `cdk diff` of the dev stage shows only `cupmark-` changes (the two functions, their roles and routes, the switch parameter); anything else stops the task. After the deploy: the admin routes answer 401 without a token and refuse an app-pool token; `GET /tutorials` needs an app token; with the switch off it answers `available: false`; the lead sets the dev switch to `on`; a draft saved and published through the page appears in `GET /tutorials`; a published photo answers on `GET /tutorial_pictures/{id}` and an unpublished one 404. The note records the commit, the time and the result. Prod is not touched.

### M10-T22 iOS: read the tutorials from the server, cache them, fall back to the shipped texts
- status: needs-mac-verification (`TutorialStore`, `TutorialServerContent`, `APIClient.tutorials`; unit tests in `TutorialServerTests`)
- note: not tried against a real server: M10-T21 (the dev deploy and the dev switch) is still blocked, so only the fake client and the stub were used.
- owner: ios-engineer
- batch: ios-tutorials-2
- depends: M10-T21, M10-T7
- implements: ADR 0092 point 7
- acceptance:
  - A small client for `GET /tutorials` (generated types) and a cache of the last answer and its revision as a file in the app's cache directory (not the store, not synced, excluded from backup; no store schema change): opening a tutorial shows the cached or shipped content at once and asks the route in the background with the cached revision as `If-None-Match`, at most once an hour and only when a tutorial is opened; 200 swaps in the new content, 304 keeps the cache, `available: false`, an error, offline, a different `contract_version`, or an unknown method or step all keep the shipped content (an unknown step is ignored; no crash). Server text replaces the shipped text per step and language; a missing language falls back to the shipped one. The app sends no user data and no id of the person beyond the token.
  - Pure tests with a fake client: the merge, the hourly limit, 304, every failure keeps the shipped content, an old cache with an unknown step id, the tap count of the brew form unchanged. Strings through the catalogue; no force unwraps. Mac: unit tests and the smoke set.

### M10-T23 iOS: step photos fetched lazily and hidden until they exist
- status: needs-mac-verification (`TutorialPictureStore`, `TutorialModel`; unit tests and a UI test of the unreachable server)
- owner: ios-engineer
- batch: ios-tutorials-2
- depends: M10-T22
- implements: ADR 0092 point 7
- acceptance:
  - A card whose step has a `photo_id` fetches `GET /tutorial_pictures/{id}` when it is about to show (and prefetches the next card), caches the file by picture id in the cache directory, and shows it above the text; while it loads, on a failure or offline, the card shows its text with no picture and no placeholder; a step with no `photo_id` shows no picture; the method's hero (the server's `hero_photo_id` if present, else the shipped asset) shows on the first card only. The picture is decorative for VoiceOver; Dynamic Type and Reduce Motion as in M10-T5. A new picture id replaces the old one on the next revision; the old file is removed from the cache.
  - Pure tests with a fake client and a temporary directory (hidden without an id, hidden on a failure, cached after the first load, no second request for a cached id, hero precedence). UI test: open a tutorial offline: the text shows and the brew can still be saved. Existing tutorial UI tests pass.

### M10-T24 iOS: audits and docs for the server-driven tutorials
- status: needs-mac-verification (docs/04 updated; the cache size of the 110 server pictures is an estimate until the operator has uploaded them, see the PR)
- owner: ios-engineer
- batch: ios-tutorials-2
- depends: M10-T23
- implements: ADR 0092
- acceptance:
  - The colour, accessibility and string audits pass; the privacy texts need no change (state why in the PR: only the token goes to our own server, nothing about the person); the app size (the shipped growth stays at about 1 MB against the 8 MB target) and the cache size of all 110 pictures (a download, not part of the app size) are measured and written in the PR; docs/04 (brew logging, the tutorial) updated. Mac: the `ios` job and the UI smoke set (`scripts/local-check.sh --ui-smoke`, ADR 0075) for the batch.

### M10-T25 Docs and the end-to-end check for tutorials on the admin page
- status: todo
- owner: backend-engineer
- batch: alone (docs)
- depends: M10-T21
- implements: ADR 0092
- acceptance:
  - docs/04 (the tutorial and the operator's tutorial management), docs/05 (item set, routes, bucket prefix, functions, switch), docs/06 (cost lines as estimates) and `admin/README.md` updated; a test (backend, with the store double) walks one method through draft, photo, publish, `GET /tutorials`, `GET /tutorial_pictures/{id}` and a second publish, and checks that ETag and revision change; the shotlist and the review list are mentioned as the owner's checklists.

### M10-T26 Human: the first real photographs and a text rewrite in closed testing
- status: blocked (owner action; waits for M10-T21 and the ios-tutorials-2 batch in a build)
- owner: human
- depends: M10-T24, M10-T21
- needs: human. Sign in to the admin page (the operator account of M11-T18), open Tutorials, upload a photo for two or three steps and one hero, rewrite one text in English and German, check the preview, publish; then on a phone with the new build open the tutorial: the new text and photo appear, other steps still show no photo, offline shows the old content. Also say which stage the closed testers' builds read (open question 2 of ADR 0092) and whether the hero should show on every step without a photo (question 1). A `human` issue holds the checklist when T21 is done.
- acceptance:
  - The owner reports the checklist done or lists what failed; the lead records the answers in ADR 0092.

### M10-T82 iOS: a picture for every tutorial step in the app bundle
- status: needs-mac-verification (built 2026-12-13; the Mac run of the unit tests and the tutorial UI tests is pending)
- owner: ios-engineer
- depends: M10-T7
- implements: ADR 0092 addendum of 2026-12-13 (owner approved the AI step pictures that day)
- acceptance:
  - All 97 steps of `tutorials.v1.json` have a HEIC image set (long edge 960 px, quality 60) in the asset catalogue, made by `scripts/art/tutorials/build-step-assets.mjs`; the 13 hero image sets keep their names and are the final heroes; the total is under 3 MB. Every card shows its step picture (the hero on the first card as before); a step with no asset shows no picture and reserves no space; the picture is decorative for VoiceOver; no network. Tests: every step has an asset (Node and XCTest), a UI test that a card shows a picture, the accessibility audit at both text sizes. What's new release 30.

## M11 Operator shop capture and AI proposals

Goal (owner request, 2026-12-07, verbatim): "for the admin panel: i want to be able to walk through the supermarket and photograph all bags and a button that makes use of claude to start agents to search the web to fill in information on the products." The operator walks through a shop, photographs many coffee bags in a row on the phone-first admin page (M4-T40), and presses one button that starts a server-side job: a Claude model reads each photo and, if the owner allows web search, looks the product up; the result is a set of proposals for the operator to review. Nothing is published automatically.

**Cost, EU and third-party decisions block the build.** This milestone sends photos to a model and may send search queries to a search service, so it adds cloud cost, may move data outside the EU (invariant 6), may involve a third party (invariants 7 and 8) and a new kind of input (photos) that ADR 0048 point 9 excluded for any model step. Under CLAUDE.md "Stop and ask the human" none of the build tasks that call a model or search the web (M11-T6 onward, except the plain upload of T5) starts until the owner has answered the decisions of M11-T2. The contract and the plain capture path (T3, T5, T10, T12) do not call a model and may be built after the ADR (T1) without the answers; the owner may also stop at "capture only". Nothing is deployed to prod; the dev deploy follows ADR 0054 and needs no model access until T14.

Design rules the ADR (T1) must keep (from the owner's request and CLAUDE.md):
- Owner-only (the operator group of ADR 0060's addendum), through the existing operator pool and authorizer (M4-T38); no app route, no app user, no user id from a body (invariant 3).
- Photos go to a private operator prefix of the existing photo bucket, never served to the app; metadata stripped (ADR 0016, D12); a visit groups photos by a server-generated visit id and a closed shop-kind id, never a typed shop name.
- "Use Claude" is a job, not a publisher: it reads the photo and proposes; every proposal is an operator-review item with a reason id and an audit record (ADR 0048 point 3: a proposal until confirmed). Every field of a proposal maps to the closed vocabulary or is dropped; a value that does not fit becomes a vocabulary proposal (a contract-keeper change the operator reviews), never a string in the API or in app-facing data (invariant 1).
- Web text is never copied into an entry (ADR 0069: type from the physical package only; no shop-website or Open Food Facts text in entries); web results may only support vocabulary ids.

Estimates (ESTIMATE, not measured, prices not checked online; to be replaced by the first dev bill). Per bag (2 to 4 photos, one call with several images): photo only about 0.006 to 0.06 EUR (one photo alone about 0.003 to 0.02 EUR); photo plus web search (several model turns, search results read, 2 to 5 search queries), about 0.05 to 0.30 EUR. One shop visit of 60 bags: about 0.4 to 3.6 EUR photo only, 3 to 18 EUR with search. Proposed cap: 15 EUR a month per stage, a hard stop in the code (T6), an alarm at 80 per cent (T11), and a per-run cap of 100 photos; the owner sets the numbers in T2. No fixed monthly fee (invariant 5): S3 storage, SQS requests, Lambda, per-token model use and per-query search only.

**Queue order (owner, 2026-12-09: "I would like to start going out and scan coffees").** The fastest honest path to a working phone-first capture page in dev, WITHOUT any model or search step (those need the owner's console work and cost; T4, T6, T8, T9, T11, T13 and T14 follow later). Everything in steps 1 to 5 is Node work: no Mac and no macOS run, so it runs in parallel with the iOS home batch. Batches of up to six; contract, deploy and human tasks stand alone.

| Step | Batch | Tasks | Needs the owner? |
| --- | --- | --- | --- |
| 1 | alone (design) | M11-T1 | no. The lead writes the ADR; the answers of M11-T2 are already in |
| 1 (parallel) | admin-host | M4-T39, M4-T56 | no to build; cost 0 to 1 EUR a month, see M11-T17 |
| 2 | alone (contract) | M11-T3 | no |
| 3 | capture-server | M11-T5, M11-T10 | no to build |
| 4 | capture-page | M11-T12 | no to build |
| 5 | alone (deploy) | M11-T17 | yes: approvals 1 and 2 below; run by the Mac lead (ADR 0054) |
| 6 | alone (human) | M11-T18 | yes: logins and the walk |

Steps 1 (both batches) and 2 can run at the same time; 3 needs 2; 4 needs the admin-host batch and 3; 5 needs 4; 6 needs 5. Five build batches, one deploy, one human check: seven in all, of which the first two build batches and the contract batch can run today.

What the owner must approve or do, as separate `human` items (the lead opens one GitHub issue per item when its step becomes actionable; none is needed before step 5 except item 1, which can be asked now):
1. Cost approval for the admin hosting (S3 and CloudFront on the default domain, no WAF, no custom domain; expected 0 to 1 EUR a month; ADR 0048 decision 1 was approved on 2026-12-01, this is the yes to the first deploy) and for the capture storage (S3 and requests only, cents for a shop visit).
2. Approval of the dev deploy of the operator pool, the admin API, the hosting and the capture routes (`cdk diff` shows only `cupmark-` resources; ADR 0054; dev only, no prod).
3. Create the admin logins with TOTP in `cupmark-dev-operator` (the owner or the deputy; credentials are never the lead's).
4. The phone check and the first shop walk (M11-T18); photograph packaging only, no people.
Not needed for this path: model access, a search key, any spend cap (M11-T14), the lawyer (M8-T29; capture alone publishes nothing).

Minimum viable path to photograph on a shop visit: M11-T1, M4-T39, M4-T56, M11-T3, M11-T5, M11-T10, M11-T12, then deploy (M11-T17) and the walk (M11-T18). The page signs in, starts a visit with a closed shop kind, takes photo after photo, queues them in the phone's browser and uploads them to the private prefix, also after a lost connection. The photos then sit in `operator-captures/` for 90 days (lifecycle of T10) until the analysis tasks (T4, T6, T8, T9, T11, T13, T14) exist; analyse a visit within that time or the photos expire. M4-T40's other views, M4-T50 and M4-T51 are not on this path.

Later batches (after the walk; the analysis half): 

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M11-T4 | start analysis, proposals, audit v4 |
| backend-1 | M11-T6, T8 | job runner (fake model client in tests), proposal store |
| infra-2 | M11-T19, M11-T11 | queue, worker and analysis routes; then model permission and the spend alarm |
| alone (backend) | M11-T9 | writes to the catalogue path, so on its own |
| admin-page-2 | M11-T13 | the analysis button and the review view |
| alone (human) | M11-T14, T15 | model access and dev deploy of the analysis; the phone check of the analysis in a shop |
| removed | M11-T7, T16 | no web search, no typed note (owner, 2026-12-07) |
| alone (contract) | M11-T25 | the bag's barcode and the operator lookup (with or right after T3) |
| capture-barcode | M11-T26, T27 (T30 only if the wasm decoder wins) | the cache-only lookup route; the decoder spike (T27 can start any time) |
| capture-barcode-page | M11-T28 | scan on the page; after T12, T26, T27 |
| alone (contract) | M11-T21 | the fallback picture routes; needs T3 and M8-T11 |
| fallback-picture | M11-T22, T23, T29 | backend with precedence and the switch; the admin page; the infra grants; after T9 and T13 (the analysis path) |
| alone (human) | M11-T24 | dev switch on by the lead; lawyer or written go before prod |

### M11-T7 Backend: the web search step
- status: removed (owner, 2026-12-07: no web search at first; reopen as a new task if the owner later names an EU search service)
- owner: backend-engineer
- depends: M11-T6, M11-T2
- needs: human. The owner chooses option B or C of M11-T2 item 3, names the search service and its terms, and creates its API key (a Parameter Store SecureString in eu-central-1 by the owner or under ADR 0054's rules; never in the repo, tests or docs). With option A this task is closed as not needed.
- implements: M11-T1's ADR point (c); CLAUDE.md invariants 1, 6, 7, 8
- acceptance:
  - A `SearchClient` port with one method (a query of at most a fixed number of words built only from the product words read off the pack, never a photo, a user id or an operator id) and one adapter that calls the chosen service with `fetch` (no SDK); the key is read from the parameter at run time and never logged; no key means the step is off and the job continues without it (test).
  - The model may ask for a search only through this port; the results are passed to the model for support, and the job keeps from them only vocabulary ids and a closed `web_supported` reason; no web text is stored or copied into a proposal (test: a fake result containing text never appears in a stored item or an API answer; ADR 0069 rule).
  - Per-photo query cap, per-query cost added to the spend counter of T6, a search error leaves the proposal photo-only. Tests with a fake search client: `backend/test/admin/capture-search.test.ts`.

### M11-T9 Backend: confirm or reject a proposal into the catalogue
- status: todo (waits for T8 and for M8-T10 and M4-T41)
- owner: backend-engineer
- depends: M11-T8, M8-T10, M4-T41, M4-T37
- implements: M11-T1's ADR point (d); ADR 0048 points 3 and 6; ADR 0060; ADR 0069 points 1 and 5
- acceptance:
  - `POST /admin/capture_proposals/{proposal_id}/decision` is a dry run then a confirm (M4-T37's `confirmation_id`). Reject writes a `decided` audit record; confirm creates or updates a curated entry as a **draft** through the same handler and validation as M8-T10 (the rules of M4-T41 run on it first and their reason ids are shown in the dry run), never published: publishing stays its own step (ADR 0069 point 1) (test: after confirm the bean is unchanged for the app until published).
  - A vocabulary proposal is confirmed only by recording the decision and a task for the contract-keeper: no route changes `contracts/vocabulary/` (test), the operator opens the change as a normal contract task.
  - A replayed or expired confirmation is refused; a proposal already decided is 409; every decision writes an audit record naming the operator by opaque id, pointing at the proposal (`overrides`).
  - The name and maker (if present) are not applied by the route: the operator enters them in the entry form of M8-T17 (test: the confirm body has no text field).
  - Tests: `backend/test/admin/capture-decisions.test.ts`; the existing M8-T10 tests pass unchanged.

### M11-T37 Backend: the 30-day sweep of decided visits
- status: todo (added 2026-12-10, split out of M11-T19)
- owner: backend-engineer
- depends: M11-T6, M11-T9 (the "decided" state comes from confirm and reject)
- note (review 2026-12-10): the audit record needs a contract-first step (contract-keeper, audit v6: a sweep process and photo and visit count keys) or must reuse existing ids such as `capture` with `capture_deleted`; decide when planning. Runbook for M11-T14: parked dead-letter messages can simply be dropped, and a run started while an aborted run's messages are still worked can analyse a bag twice, within the cap.
- implements: ADR 0088 point 8 (photos deleted 30 days after a visit is fully decided, 90 days as the lifecycle backstop); CLAUDE.md invariants 5, 8, 9
- acceptance:
  - A backend function (a handler entry `admin-capture-sweep` and its logic under `backend/src/admin/`) that deletes, for every visit decided 30 days ago or more, the photos under `operator-captures/` with every version, the raw uploads and the capture items of that visit. It writes an audit record with ids and counts only and keeps going after one visit fails.
  - Test with a fake clock: a visit decided 29 days ago keeps its photos, one decided 31 days ago loses them, an undecided visit is left alone for the 90-day lifecycle; a second run changes nothing (idempotent).

### M11-T38 Infra: the daily schedule and function of the sweep
- status: todo (added 2026-12-10, split out of M11-T19; waits for M11-T37)
- owner: infra-engineer
- depends: M11-T37, M11-T19
- implements: ADR 0088 point 8; CLAUDE.md invariants 5, 6, 9
- acceptance:
  - A daily EventBridge Scheduler entry in the existing jobs group and a function `cupmark-<stage>-admin-capture-sweep` (arm64, reserved concurrency 1, 14-day logs, own role: delete, delete-version and list-versions on `operator-captures/*` and `uploads/operator/*` only, the table actions of the capture function, no read of other prefixes). Template tests as in T10 and T19; docs/05 and docs/06 updated; `cdk synth` and `npm test` pass. Not deployed. Dark: the schedule is DISABLED in prod.

### M11-T11 Infra: model permission and the spend alarm
- status: todo (decisions 1 and 2 of M11-T2 answered on 2026-12-07: Bedrock in the EU, cap 15 EUR a month; waits for its dependencies)
- owner: infra-engineer
- batch: infra
- depends: M11-T19, M11-T6, M11-T2
- needs: human. The owner's answers to M11-T2 items 1 and 2 (cap value, region or EU profile); model access enabled in the console is M11-T14.
- implements: M11-T1's ADR; ADR 0048 point 9 conditions; CLAUDE.md invariants 5, 6, 7, 8
- acceptance:
  - The worker role may `bedrock:InvokeModel` only on the named model or inference-profile ARNs in eu-central-1 (template test: no wildcard resource, no other region, no `bedrock:*`); with search option B or C it may read exactly one Parameter Store parameter `/cupmark/<stage>/capture-search-key` and nothing else (template test); no Secrets Manager, no customer-managed key.
  - The stage configuration holds the monthly cap, per-run cap and the on/off switch of the job (default off, like ADR 0067's switch); a CloudWatch alarm on the month-to-date spend metric the worker publishes (a custom metric, billed: state the cost in the pull request) at 80 per cent of the cap, to the existing `cupmark-<stage>-alerts` topic, and a second alarm on the dead-letter queue depth. Template tests for both; no billing-metric alarm in another region (invariant 6).
  - `cdk synth` and `npm test` pass. Not deployed.

### M11-T13 Admin page: the analysis button and the review view
- status: blocked (waits for T12 and T9; the owner's answers of T2)
- owner: backend-engineer (plain HTML and TypeScript as M4-T40)
- batch: admin-page-2
- depends: M11-T12, M11-T9, M8-T17
- implements: ADR 0088 points 9 to 13; ADR 0048 point 8; ADR 0069 point 5
- acceptance:
  - On a visit: a button "Analyse with Claude" that first shows the dry run (bag and photo count, per-run cap, the cost range and whether the month's cap would be exceeded), asks for confirmation, then shows the run state (polling, count of bags done, spend so far); a stop reason such as `budget_stopped` is shown with its reason id label.
  - A review list of the visit's proposals as stacked cards: the bag's photos as a strip (front, back, side), the picks as labels from the vocabulary, the reason id, the version, the web-supported flag, a duplicate marker; confirm and reject with the dry-run result and a confirmation dialog that fits a small screen; vocabulary proposals in a separate section, each with a note that confirming only records the decision and opens a contract task. Name and maker, if the owner allowed them, are shown as text (`textContent`, test with markup), with no copy button into an entry other than the operator typing them in the M8-T17 form.
  - A photo flagged as a person is not shown (placeholder with its reason id). Every decision appears in the audit log view.
  - Tests: Vitest with jsdom from fixed responses (`admin/test/capture-review.test.ts`): the dry-run and confirm flow, budget stop display, markup in a name, the vocabulary section; the page still loads no external script. Not deployed by this task.

### M11-T14 Human: model access, search key and dev deploy of the analysis
- status: blocked (owner action; waits for M11-T2, T6, T19, T11 and T13; the capture path deploys earlier through M11-T17)
- owner: human
- depends: M11-T2, M11-T11, M11-T13, M11-T18
- needs: human. FIRST (owner step, from M11-T19): review and apply the two guardrail policy changes (`scripts/aws/cupmark-cfn-execution-policy.json` gets `sqs:*` on `cupmark-*` queues, `scripts/aws/cupmark-boundary-policy.json` gets the four SQS runtime actions on `cupmark-*-capture-analysis`) with `scripts/aws/apply-guardrails.sh`; without them the stack with the queue cannot deploy. Then, in the AWS console (dev account, eu-central-1): enable model access for the chosen Claude model or EU inference profile (and fill in any use-case form the model maker requires); confirm the chosen region or profile shows only EU regions; with search option B or C create the key parameter (never in the repo, chat or an issue); confirm the cap numbers. The lead may then deploy the dev stage under ADR 0054 with the job switch still off and turn it on for the phone check; no prod deploy. A GitHub issue with the label `human` lists these steps.
- acceptance:
  - A one-bag dry run in dev (the owner's own packaging photos, front and back) returns a proposal; the audit record and the spend counter are written; with the cap set to zero the job refuses with `budget_stopped`. The first dev bill line for the model is noted in docs/06 against the estimate.

### M11-T15 Human: phone check of the analysis in a shop
- status: blocked (owner action; waits for M11-T14; the first capture-only walk is M11-T18)
- owner: human
- depends: M11-T14
- acceptance:
  - A GitHub issue with the label `human` lists, one at a time on the phone in a shop: sign in with the code; start a visit; photograph at least 20 bags in a row, each with a front and a back photo (the page stays fast); switch the phone to flight mode for five photos and back (they upload by themselves); a photo with a person in it is removed and counted; press "Analyse with Claude", read the cost range, confirm; review the proposals (right bag? right picks? anything invented?); confirm one and reject one; the confirmed one is a draft and not in the app until published; the cost of the visit against the estimate. Findings become fix tasks.

### M11-T18 Human: operator logins and the first capture-only shop walk
- status: todo (owner action, GitHub issue 639; M11-T17 is done and the owner has a dev admin login)
- owner: human
- batch: alone (human)
- depends: M11-T17
- needs: human. Create one login per admin in `cupmark-dev-operator` with TOTP (the owner or the deputy; credentials never go through the lead). Then on the phone, one step at a time: open the page, sign in, start a visit with a shop kind, photograph at least 20 bags in a row, put the phone in flight mode for five photos and back (they upload by themselves), reload the page mid-queue (nothing lost), delete one capture. Packaging only, no people. A `human` issue with this checklist is opened when T17 is done. Findings become fix tasks.
- acceptance:
  - The owner reports the sign-in works and the photos are counted as uploaded in the visit list. No analysis is run: the analysis button does not exist yet (M11-T13).

### M11-T16 Admin page: operator note (only if the owner approves the exception)
- status: removed (owner, 2026-12-07: no typed note, invariant 1 stays intact)
- owner: backend-engineer (with contract-keeper first for the marked field)
- depends: M11-T13, M11-T2
- needs: human. The owner approves a new exception to invariant 1 as an ADR (length limit, one named file in `admin/`, operator-only, never in an app answer, never sent to the model). The lead then changes `CLAUDE.md` invariant 1 and `scripts/check-no-free-text.sh` in the same pull request, as ADR 0043, 0044, 0058 and 0060 did.
- implements: owner request of 2026-12-07 (the note, as an owner decision)
- acceptance:
  - A contract change marks one operator-only field with `x-free-text: operator_note`, request and read-only response, `maxLength` bounded, rejected by the app lint everywhere else; the page has exactly one new typed input in one named file, rendered as text only; the note is stored with the capture, deleted with it, never in an audit record, a log, an app answer or the model input (tests). `scripts/check-no-free-text.sh` allows exactly that file.

### Proposed additions (not in the backlog, for the owner or the lead)
- (Planned since 2026-12-09, no longer proposals: the barcode scan on the capture page is ADR 0088 addendum 3, M11-T25 to T28; using a captured photo as a coffee's fallback picture is addendum 2, M11-T21 to T24 and T29, which amends ADR 0069 point 6 for the switched-on case and stays dark in prod until the lawyer, D5.)
- A per-visit "unpublish all drafts" button, if a bad run fills the review queue.
- Showing the month's model spend on the admin page's health view (a read route).

### M11-T20 Operator: carry confirmed catalogue entries and pictures from dev to prod
- status: blocked (needs prod to exist with its own approval and cap; the lawyer answer of M8-T29 for shop photos as catalogue pictures; owner decision 2026-12-09, ADR 0088 addendum)
- owner: backend-engineer
- depends: M11-T9, M8-T29, M11-T22, M11-T24
- implements: owner request 2026-12-09 ("the pictures taken I will want to later also be used for the prod environment"); ADR 0088 addendum 2 (the entry's `capture_image_id` copy carries over only after T24, with a new id under prod's own `catalogue/` prefix; prod's switch is separate); only the results carry over, raw capture photos still expire
- acceptance:
  - A controlled operator step (dry run first, then a confirmed run, audited with the audit/v4 process) copies confirmed catalogue entries and their chosen picture (the stripped, resized copy) from the dev stage to prod; it never copies raw capture photos or unconfirmed proposals; it reads only `cupmark-` resources and writes only to the prod stage's own resources, with prod credentials a human supplies.
  - A photo that was flagged with a person is never copied; every copy is listed with ids and counts; no secret in the repo; no new fixed-fee resource.
  - Tests with fakes for both stages; the lawyer's answer is recorded in the task before the first real run.

### M11-T22 Backend: promote a capture photo to a fallback picture, precedence and the switch
- status: todo (waits for T21, T5 and M11-T9; built dark)
- owner: backend-engineer
- depends: M11-T21, M11-T5, M11-T9, M8-T11
- implements: ADR 0088 addendum 2; ADR 0069 point 6 (server copy); ADR 0067 (switch pattern); CLAUDE.md invariants 1, 3, 5, 9
- acceptance:
  - The two routes of T21 behind the operator authorizer. Choosing reads the stripped capture photo (never the raw staging object), checks that it is a JPEG with a long edge of at most 1600 px, writes a new `catalogue/<image_id>.jpg` through the catalogue store (`backend/src/images/catalogue-store.ts`) with a new id each time, stores `capture_image_id` on the entry and writes the audit record with ids only. Choosing again replaces the pointer (new id). Removing clears the pointer, writes the audit record and deletes the object (and its versions) if the delete permission of ADR 0088 addendum 2 Open (c) is granted, else it only clears the pointer (test for both).
  - The photo bucket copy survives the capture expiry: a test with a fake clock removes the capture photo (point 8 and its sweep) and the catalogue copy is still served by `GET /catalogue_images/{image_id}`.
  - **Precedence (the core test table).** `curated.image_id` in an app read is: the entry's own promoted picture if it has one; else (only while the switch is on) the `capture_image_id` when the bean has no CoffeeDB picture and no Open Food Facts `image_id`; else absent. Cases: own picture beats capture; CoffeeDB or Open Food Facts picture beats capture; no source gives capture; when an Open Food Facts picture appears later the capture picture is no longer returned, with no write; switch off or unset gives exactly today's answers (a test that runs the existing M8-T9 read tests with the switch off and with no `capture_image_id`, unchanged); a person-flagged photo can never be set.
  - Not tested: "CoffeeDB beats capture on a curated bean", because a bean with `catalogue_coffee` never has `curated` (ADR 0069); the cases "Open Food Facts beats capture" and "own picture beats capture" cover the order.
  - The switch `/cupmark/<stage>/capture-pictures-enabled`, `on` only, cached at most 60 seconds, off when missing, invalid or unreadable (as ADR 0067's), never in the repository; the account export and the app routes never return `capture_image_id` by name.
  - Tests: `backend/test/admin/capture-picture.test.ts` and the extended read tests. No new resource. The infra part is a separate task, M11-T29, owned by infra-engineer.

### M11-T23 Admin page: choose and remove the fallback picture
- status: todo (waits for T22 and M11-T13's review card; built dark)
- owner: backend-engineer (plain HTML and TypeScript as M4-T40)
- depends: M11-T22, M11-T13
- implements: ADR 0088 addendum 2 point 2
- acceptance:
  - On the proposal's review card and the entry view: the bag's photos as a strip with the front photo preselected, a button "Use as picture" and, when set, a preview with "Remove picture" (confirmation dialog with the dry-run result); a photo flagged as a person is not offered; a note on the page says the picture is a fallback that a roaster's, CoffeeDB's or Open Food Facts's picture replaces, and that it is switched off for the app until the lawyer's answer. No text field (`scripts/check-no-free-text.sh` passes with no allowance).
  - Tests (jsdom): preselect, refuse a flagged photo, choose, replace, remove, and the page still loads no external script.

### M11-T24 Human: lawyer answer or written go before the capture pictures are switched on
- status: blocked (owner action; M8-T29 lawyer questions)
- owner: human
- depends: M11-T22, M8-T29
- needs: human. A GitHub issue with the label `human`, created by the lead when T22 is merged. Owner addition 2026-12-09: the dev stage has the switch ON during the test phase. (1) The lead sets `/cupmark/dev/capture-pictures-enabled` to `on` after T22 is deployed to dev (a lead action under ADR 0054, not a builder task) and notes it in the dev deploy note; the owner checks on the phone that a captured coffee shows its photo and that a better source replaces it; The dev switch before the lawyer is acceptable only while dev has internal testers only (ADR 0023, ADR 0036); if external testers join, the lead switches it off first. (2) before prod: the lawyer's answer on packaging artwork, people caught by chance and shop permission, or the owner's written go for prod; prod has its own switch, default off, and its own yes (M11-T20).
- acceptance:
  - The dev switch state is recorded in the dev deploy note; the lawyer's answer or the go for prod is recorded in docs/07 (D5) and the ADR before any prod switch. The app needs no build for the switch.

### M11-T30 Infra: allow WebAssembly in the admin page's content security policy (only if T27 picks the wasm decoder)
- status: todo (conditional: not needed while the pure-JavaScript decoder is used; opens only if the first shop walk shows it reads too few codes, T27 lead decision 2026-12-09)
- owner: infra-engineer
- depends: M11-T27
- implements: ADR 0088 addendum 3 (decoder)
- acceptance:
  - `contentSecurityPolicy` in `infra/src/admin-site.ts` gets `'wasm-unsafe-eval'` in `script-src` and nothing else changes (no `unsafe-eval`, no external host); template test with the exact policy string; the wasm file is served from the same origin. Not deployed by this task.

### M11-T36 Human: lawyer line and prod decision for the position lookup
- status: blocked (owner action; wait for M8-T29)
- owner: human
- depends: M11-T35, M8-T29
- needs: human. A GitHub issue with the label `human`, created by the lead when T35 is merged: (1) add one line to the open lawyer questions of M8-T29 (and `docs/design/privacy-lawyer-checklist.md`, section 3): the operator's own rounded position goes to a public OpenStreetMap Overpass service on his tap; (2) the dev switch is on for testing by the owner (a lead action under ADR 0054); (3) before prod: the lawyer's answer or the owner's written go. Prod's switch stays off until then.
- acceptance:
  - The answer or the go is recorded in docs/07 and ADR 0088 addendum 5 before any prod switch.

Batch advice for T32 to T35: T32 (contract) alone and first, one PR; T33 and T34 may share one PR (same route and its infra, both backend-side, no iOS) but must not merge before the dev stage run of T33's tests; T35 (page) in its own PR after them, and may join the next admin-page batch if one is open. Nothing is deployed by these tasks; the lead runs the dev deploy (ADR 0054) and sets the switch. T36 is not a PR.

## M12 Early appeal and offers

Owner request (2026-12-07, verbatim): "please put your suggestions to make the app attractive in the early stage on the backlog. also prepare the app for points 1 and 2 regarding affiliates/advertisement. can you prepare a mechanism that will research a list of roasters in Germany with the proposal at a later date?" The basis is the research report of 2026-12-07 (affiliate options, legal and platform rules, a subscription worth paying for at zero community ratings). This milestone holds the app and server side of the first two parts; the roaster research mechanism is M13.

Owner decisions of 2026-12-07 (points 1 and 2 of the report): (1) the version 1 scope is reopened for affiliate links (docs/03 lists them as out of scope; M12-T1 changes that line); (2) the strict opt-in stays (ADR 0059 and its addendum: nothing paid is shown unless the user switched it on). Decisions 3 to 6 of the report are still open or taken by the lead under ADR 0014 (see the list at the end of the milestone).

**Built dark.** Everything in this milestone is built so that nothing paid can be seen until the owner decides, with three locks that all must be open: (a) the "Show offers" setting in the app, OFF by default; (b) a server-side offers switch per stage, OFF by default and off when unset, like ADR 0067's CoffeeDB switch; (c) the lawyer check (M12-T4, with M8-T29 and issue #37) and the owner's go in M12-T47 before the switch is turned on anywhere but a dev test. With the switch off the offers route returns nothing, the redirect answers 404 and the app never asks the person. Fixed rules for every task: no Amazon links and no Amazon price (the report, section B); a commission never influences a rating, an aggregate, a ranking, an order, a search result or the 3-rater rule (ADR 0079; a repository-layer test greps that no aggregate or ranking code reads offers); an offer sits in its own card, labelled "Anzeige" (de) or "Ad" (en) on the card itself, never in a list, search result, widget or notification; a plain unpaid link to the roaster stays where there is one; the link goes through the server redirect `/go/{placement_id}` with no user id, no cookie, no IP address logged and only an anonymous day counter (ADR 0043, 0059); no third-party SDK (invariant 7), no secret in the repository (invariant 8), no fixed-fee resource (invariant 5), eu-central-1 (invariant 6). Nothing is deployed to prod by a task here.

ADR numbers (0077 and 0078 have since been taken by the price and coach decisions of 2026-12-08): the next free numbers after 0076 (M11-T1) at planning time are 0077, 0078 and 0079; the lead takes the real next free number when a task is built.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M12-T1, then M12-T2 | the offers ADR and the lawyer and wording list |
| alone (human) | M12-T3, M12-T4 | the operator-text decision; the lawyer check |
| alone (contract) | M12-T5, then M12-T6 | contract-keeper first, one PR each |
| backend-offers | M12-T7, T8, T9 | switch and read, redirect and counter, admin registry |
| alone (infra) | M12-T10 | the new unauthenticated route stands alone |
| alone (deploy) | M12-T11 | dev deploy with the switch off |
| ios-offers | M12-T12 to T15 | the setting, the card on two screens, audits; one full UI run |
| alone (human) | M12-T16 | phone check of the dark state |
| alone (design) | M12-T17 | the early-appeal ADR (empty state, paid personal features, trial order) |
| ios-appeal-1 | M12-T18, T19, T21, T22 | empty state, trial order, dial-in model and card |
| alone (contract) | M12-T20 | the dial-in reference file |
| ios-appeal-2 | M12-T24, T25, T29, M14-T86 (M12-T23 blocked on M12-T23a; M12-T26 keeps the batch name for a later pull request) | year, share images, first tutorial free, drawer floor |
| alone (human, then iOS) | M12-T27, M12-T28 | App Group, then the widget (project target change) |
| lists | M12-T30 (contract, alone), T31, T32, T33, T34 | curated lists; the contract and the backend stand alone |
| alone (human) | M12-T35, T36, T37 | founders' price, lifetime, App Store Connect |
| alone (design, human, iOS, tooling) | M12-T38 to T42 | seeding raters: QR code, link, share card |
| alone (human) | M12-T43 to T48 | Awin, roaster talks, tax, App Privacy, switch-on gate, phone check |
| see its own table | M12-T49 to T75 | CoffeeDB behind the subscription, curated deals (owner, 2026-12-10; ADR 0093) |

### M12-T2 Docs: lawyer questions, App Privacy re-check and wording drafts
- status: todo
- owner: planner
- batch: alone (design)
- depends: M12-T1
- implements: ADR from M12-T1; the research report section B; `docs/design/privacy-lawyer-checklist.md`; M8-T29; issue #37
- acceptance:
  - `docs/design/privacy-lawyer-checklist.md` and the questions of M8-T29 gain one section "Offers" with the report's questions, each one line: the label wording ("Anzeige", "Werbung", "Bezahlter Link") and whether a paid listing is an ad; whether the label on the card itself is enough; whether the DSA ad transparency duty (Art. 26, who paid) applies to us; price statements (PAngV, none shown); joint responsibility for a plain link to a network (UWG and DDG, the publisher terms of Awin and a data annex); the privacy policy text; whether a redirect from our own domain is allowed by the network; Apple 3.2.2(iii) and 2.5.18 (no ads in widgets or notifications; a way to report an ad: the feedback screen); the coupon code deal as a written agreement (one page, M12-T44); and, for M13, whether a first contact with a roaster by email or phone needs prior consent (UWG section 7) or must go by letter or contact form.
  - A list of the App Privacy answers and privacy manifest lines to re-check before the switch is turned on (no tracking prompt expected: nothing is passed to anyone; no new data type collected; the anonymous counters already named in M4-T29) and the public sentences to change (companion page, privacy policy, App Store description), in en and de, for the owner's offline stream.
  - No code changes.

### M12-T3 Human: may the operator-entered coupon code and list titles stay inside invariant 1?
- status: blocked (owner action; stops M12-T5 from returning the code and M12-T30 from returning list titles)
- owner: human
- batch: alone (human)
- depends: M12-T1
- needs: human. One question (the lead's recommendation first): the coupon code of an offer (for example CUPMARK10) and the title and one-line blurb of an editorial list (M12-T30) are texts the operator types on the admin page and the app only displays; no app user types them and no app route accepts them. Is that covered by the operator-text rule of ADR 0060 (the catalogue's names and makers)? Recommended: yes, with fixed patterns (code: upper-case letters and digits, 4 to 20; list title and blurb: a length limit), both read-only in responses, marked in the contract like the catalogue's `x-free-text` fields, listed by name in the ADR. If the answer is no, the app shows the code only through a fixed list of codes in a vocabulary version per deal, which is slow; the owner decides. If a new exception is wanted, it is an ADR and the lead changes CLAUDE.md invariant 1 and `scripts/check-no-free-text.sh` in the same pull request, as for ADR 0043, 0044, 0058 and 0060.
- acceptance:
  - A GitHub issue with the label `human` holds the question and the answer; the ADR of M12-T1 gets an addendum with it; tasks that depend on the answer are unblocked.

### M12-T4 Human: lawyer check for offers (opens the lock for turning the switch on)
- status: blocked (owner action; the offers switch stays off until this is done)
- owner: human
- batch: alone (human)
- depends: M12-T2, M8-T29
- needs: human. The owner's lawyer (the same one as issue #37) answers the questions of M12-T2 and confirms the label wording and the sentence under the card. Nothing else of M12 waits for this; only M12-T47 (switch on) and M12-T43 (Awin) and any first contact with a roaster (M13) do.
- acceptance:
  - The answers are recorded in the issue and in the ADR of M12-T1 as an addendum; each change they ask for becomes a task (string, text or contract change). If the lawyer says the label wording differs, the strings of M12-T13 follow.

### M12-T5 Contract: offer kinds, the offers read routes and the redirect
- status: todo (the code field waits for M12-T3)
- note (2026-12-10, ADR 0093): the offer `source` and the deals list follow in M12-T51; if this task is not yet merged, its vocabulary version may carry `offer_sources` too.
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T1
- implements: ADR from M12-T1 points (d), (g), (i); ADR 0043; CLAUDE.md invariants 1, 2, 3
- acceptance:
  - A new vocabulary version after v7 (v8 at planning; v1 to v7 untouched, a test pins them) adds `offer_kinds` (`coupon_code`, `partner_link`, `own_shop_link`) and `offer_discounts` (`pct_5`, `pct_10`, `pct_15`, `pct_20`), labels en and de; `VocabularyVersion.maximum` follows and the backend accepts the version (deploy order: backend before app, the note of M2-T73a).
  - `contracts/openapi.yaml` (the next minor version) gains: `GET /offers/status` (authenticated; `{ "available": boolean }`, true only when the server switch is on and at least one placement is active; no other field), `GET /beans/{bean_id}/offers` (authenticated; at most one offer: `placement_id` (server id pattern), `offer_kind` and optional `discount` (vocabulary ids), optional `code` (the operator-held coupon code: pattern `^[A-Z0-9]{4,20}$`, read-only, marked `x-free-text: offer_code` only if M12-T3 says it needs the marker; the field is not added before the answer), the shop's display name is the catalogue roaster name already in the bean answer, not a new field; an empty list when nothing applies) and `GET /go/{placement_id}` (no security scheme, answers 302 with a `Location` header and no body, 404 otherwise; a response header list that excludes `Set-Cookie`).
  - Lint and tests: no request or response field is a free string except the marked code; `/go` has no parameter named like a user, device or token and no request body (test); the schema of the offers answer has no aggregate, count, price or ranking field (test); the redirect target never appears in a schema (the app learns only the placement id); `contracts/test/` extended; `contracts/README.md` notes the version.

### M12-T6 Contract: the operator's placement registry with offer fields
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T5, M4-T35 (done), M4-T36, M4-T37
- implements: ADR from M12-T1 points (d), (g), (h); ADR 0048 (placement registry, richer shape), ADR 0051
- acceptance:
  - `contracts/admin.openapi.yaml` gains the read and the dry-run-then-confirm write of the placement registry entries: placement id (server-generated), the bean or roaster id it belongs to (server ids), `offer_kind`, `discount`, the active flag, an optional `from` and `until` day, the operator's coupon code and the target URL (operator-entered; both marked `x-free-text` and bounded: code pattern as in M12-T5, URL `https` only with a maximum length), the allowed host list as part of the stage settings, the per-day counter cap, and the read of counters per placement and day (`opened_in_store`, `shown`, `tapped`; integers). The operator id is never in a request.
  - Writes follow the dry-run and `confirmation_id` rule (the contract lint says which route lacks it). `audit` ids needed for a placement change (decision and subject kind) are appended in the next `audit/v<N>` file (earlier files untouched) if the existing ones do not fit. The app contract and its lint are untouched (test).
  - Tests: `contracts/test/admin.test.mjs` extended; the admin lint allows exactly the two named fields as free text.

### M12-T7 Backend: the offers switch, `GET /offers/status` and `GET /beans/{bean_id}/offers`
- status: todo
- owner: backend-engineer
- batch: backend-offers
- depends: M12-T5, M12-T6
- implements: ADR from M12-T1 points (b), (d), (e); ADR 0067 (the switch pattern); CLAUDE.md invariants 1, 3, 4
- acceptance:
  - A server-side setting per stage `offers_enabled`, off when unset or when the registry is missing. Off: `/offers/status` says `available: false` and `/beans/{id}/offers` returns an empty list, with no registry read beyond the switch (test).
  - The offer for a bean follows the neutral rule of the ADR in one pure function (own shop link first, else the partner that stocks it, else none; ties by the oldest placement id, never by commission or counter), unit-tested; inactive, not yet started and expired placements are ignored by day.
  - The user id from the token is used for authentication only and is stored nowhere by these routes (test: no write, no log of the id); the code is returned only if M12-T3 allows it.
  - A repository-layer test greps that no aggregate, ranking, nightly rebuild or search code imports the offers module (offers never influence ratings or rankings).
  - Tests: `backend/test/offers/read.test.ts`, with the switch on and off, expiry, a bean without a placement, a plain `own_shop_link`.

### M12-T8 Backend: the redirect `GET /go/{placement_id}` and the anonymous counter
- status: todo
- owner: backend-engineer
- batch: backend-offers
- depends: M12-T5, M12-T6, M4-T16 (done)
- implements: ADR from M12-T1 points (g), (h); ADR 0043 (anonymous counters); CLAUDE.md invariants 3, 5, 6
- acceptance:
  - A handler with no authorizer: it reads no `Authorization` header, cookie or body. An active registered placement with the switch on gives a 302 to the registry's target with `Cache-Control: no-store` and no `Set-Cookie`; everything else (switch off, unknown or malformed id, inactive, expired, a target that is not `https` or not on the host allow-list) gives a 404 with no write (table test, including `http://`, a `javascript:` value, a host not on the list and a redirect target with credentials).
  - The counter adds one to the item of placement and UTC day with an atomic add (the item of M4-T16: no user id, no device id, no time finer than the day; a test asserts the stored attribute names); the per-placement daily cap stops writes past the cap but the redirect still works (test); two parallel requests sum correctly.
  - Nothing about the caller is read or logged: a test captures all log output for a request with an IP address and a user agent in the event and finds neither; the log line holds only the placement id and the result id.
  - The partner link in the registry is never rewritten, no parameter is added or removed by the handler (test), so the only tracking is whatever the owner put in the target.
  - Tests: `backend/test/offers/go.test.ts`; DynamoDB Local scenario for the parallel add (skips silently when the local port is not available, the existing rule).

### M12-T9 Backend: the admin placement registry and the offers counters read
- status: todo
- owner: backend-engineer
- batch: backend-offers
- depends: M12-T6, M4-T36, M4-T37, M4-T38
- implements: ADR from M12-T1 points (d), (g), (h); ADR 0048, ADR 0051
- acceptance:
  - The admin routes of M12-T6 behind the operator authorizer (403 without the operator claim; an app token never passes: table test), with dry run then confirm for every write; the reader of `Repository.registeredPlacementIds` migrates to the richer shape and drops inactive ids (the note of M4-T16); a confirmed write writes an audit record naming the operator by opaque id; the coupon code and the URL are validated (pattern, `https`, allow-list) and never written to an audit record or a log (test).
  - Counters per placement and day are read by the operator only; no route returns a counter to an app user.
  - Tests: `backend/test/admin/placements.test.ts`; the existing M4-T16 tests pass unchanged.

### M12-T10 Infra: the route, throttling and the switch
- status: todo
- owner: infra-engineer
- batch: alone (infra)
- depends: M12-T7, M12-T8, M12-T9
- implements: ADR from M12-T1 points (g), (h); CLAUDE.md invariants 5, 6, 9
- acceptance:
  - `GET /go/{placement_id}` is added with no authorizer (template test: the only unauthenticated app route besides those that already exist is named in the test, and no other route lost its authorizer); the API access log format of the stage omits the source IP address and the user agent, or the route has no access log (template test); route-level throttling (rate and burst) is set in the API's own settings (no WAF); the Lambda has a small reserved concurrency (no provisioned concurrency) and a log retention.
  - The stage configuration holds `offers_enabled` (default false) and the daily cap; an alarm on the route's request count above a threshold to the existing `cupmark-<stage>-alerts` topic (a CloudWatch alarm: state the cost in the pull request).
  - Template tests: no NAT, no VPC, no WAF, no fixed-fee resource, `cupmark-` names and `project=cupmark` tags, the existing routes and authorizers unchanged, no other project's resource referenced. docs/05 (components) and docs/06 (cost lines as estimates) updated. `cdk synth` and `npm test` in `infra/` pass. Not deployed.

### M12-T11 Dev: deploy the offers server with the switch off
- status: blocked (waits for M12-T10; the ratings deploy hold of M2-T136 still applies, no server merge until a dev deploy has run)
- owner: human (the lead may approve and run the dev deploy under ADR 0054)
- batch: alone (deploy)
- depends: M12-T10
- needs: human. The lead's dev deploy approval (ADR 0054, dev stage, `cupmark-` resources only). The switch stays off. For the phone check of M12-T16 the lead turns it on in dev only, with one test placement the owner knows (a dummy code and a dummy target on the allow-list), and off again afterwards.
- acceptance:
  - In dev with the switch off: `/offers/status` says false, `/go/<id>` is 404 and writes nothing, the offers read is empty. With the switch on and a test placement: the redirect returns 302 and the counter of the day is 1; the log of that call has no IP address. Results noted in the issue.

### M12-T12 iOS: the "Show offers" setting, off by default, asked once
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T7 (contract M12-T5), M4-T29, M4-T22
- implements: ADR from M12-T1 points (b), (l); ADR 0059 and its addendum
- acceptance:
  - A switch "Show offers" in Settings, off by default, kept only on the device (one defaults key; "Remove local data" and account deletion forget it; no sync, so no store or sync change). The row exists only when `GET /offers/status` (asked at most once a day, only when signed in) says `available`; with `available: false` or an error the row is absent and nothing else about offers appears. The info icon (shared `InfoButton`) explains in plain words: what offers are, that they are labelled "Ad" or "Anzeige", that Cupmark may earn a commission and that it never changes a rating or a ranking.
  - The one-time question after the first finished bag appears only when the server says `available`, once, with two plain choices; "Not now" keeps it off and does not ask again for 90 days; either choice is recorded on the device only.
  - Switching off drops every held offer and cancels pending offer events; switching on makes nothing visible until the card of M12-T13 finds an offer.
  - Tests: pure model tests (default off, availability false hides the row, the ask-once and 90-day rules with a fake clock, switching off clears state); a UI test with the launch argument that fakes the server's status; strings en and de through the catalogue; no network call to the offers route while the setting is off (fake client test).

### M12-T13 iOS: the labelled offer card and the coffee page
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T12, M7-T91 (done), M4-T28 (done)
- implements: ADR from M12-T1 points (c), (d), (e), (j), (l)
- acceptance:
  - A shared `OfferCard`: title "Buy again" (de equivalent), the shop or roaster name from the bean, the discount "10 percent" from the vocabulary id and the code as selectable text with a "Copy code" button (copying to the pasteboard is not typing), a button "Open shop" of at least 44 pt that opens `https://<api host>/go/<placement_id>` with `openURL` (Safari, never an in-app web view), a tag "Ad" (en) or "Anzeige" (de) inside the card's own frame at the top, and under the card the sentence of the ADR; no price, no Amazon wording. The card for an `own_shop_link` has no tag and is not counted as paid.
  - It appears on the coffee page only when the setting is on, the server says available and the offers route returned an offer for that coffee; otherwise nothing is drawn and no space is kept. It is never in a list, a search result, a ranking, Explore, a widget or a notification (a test lists the views that may host the card: the coffee page and the bag screen).
  - Events: `shown` once per placement and day when the card is on screen, `tapped` on "Open shop", through the existing batcher and its consent (nothing recorded before consent, ADR 0043 addendum).
  - VoiceOver reads "Ad" first, then the card; Dynamic Type wraps and scrolls; light and dark; strings en and de.
  - Tests: model tests (every visibility rule above), snapshot-free UI test with a faked offer: the tag is inside the card; tapping "Open shop" asks the URL opener with the expected URL; with the setting off no card exists.

### M12-T14 iOS: the offer card on the bag screen
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T13
- implements: ADR from M12-T1 point (c); ADR 0065 (the bag screen)
- acceptance:
  - The same card below the facts on the bag screen of a bag whose coffee has an offer, with the same rules and tests; it never appears on a finished-bag row or on the shelf tile; the repeat-brew path and the screen's scroll behaviour are unchanged (the existing UI tests pass without edits).

### M12-T15 iOS: audits and docs for the offers batch
- status: todo
- owner: ios-engineer
- batch: ios-offers
- depends: M12-T14
- implements: ADR from M12-T1
- acceptance:
  - docs/04 and the design notes updated; the Sources page needs no change (state why); the privacy manifest and `docs/design/privacy-lawyer-checklist.md` are checked and a line added only if something changed; the colour, accessibility and string audits pass; `scripts/check-no-free-text.sh` passes. Mac: the `ios` job and the UI run (smoke set, `scripts/local-check.sh --ui-smoke`, ADR 0075) for the batch.

### M12-T16 Human: check the dark state on the phone
- status: blocked (owner action; waits for M12-T15 and M12-T11)
- owner: human
- batch: alone (human)
- depends: M12-T15, M12-T11
- needs: human. On the phone against dev, one at a time: with the server switch off nothing about offers is visible anywhere (Settings has no row, no question after a finished bag); with the lead's test placement on, the Settings row appears, off by default; switch it on, the card shows on the coffee page and the bag screen with the tag "Ad" or "Anzeige" on the card itself; "Open shop" opens Safari; switching off removes it; the card is not in any list or search.
- acceptance:
  - A GitHub issue with the label `human` holds the checklist; findings become fix tasks.

### M12-T18 iOS: the honest empty state for community data
- status: todo
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T17, M4-T23, M4-T24, M4-T48
- implements: ADR from M12-T17 point (a); ADR 0057; CLAUDE.md invariant 4
- acceptance:
  - Wherever a community number would show and the server answers "not enough raters" (the community tag under a bag of the title shelf, built with the sentence by M4-T48 and only checked here; the bag screen, the bean page, rankings), the screen shows "Not enough raters yet" in plain words with the person's own rating beside it; no count, no "x of 3", no bar that fills, in any language; the server answer is never asked for a count (test: the model has no field for one).
  - Strings en and de; VoiceOver reads the sentence; a test with a fake aggregate client for 0, 1, 2 raters (all show the sentence only) and for the community threshold (ADR of M2-T184, currently 3 raters; the number shows).
  - Existing community UI tests follow the new wording without weakening what they prove.

### M12-T19 iOS: the trial month and the paywall lead with personal features
- status: needs-mac-verification (`PaywallFeatures.swift`, `PaywallFeaturesTests`; the paywall lists only the features the app has, see the PR)
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T17, M4-T22
- implements: ADR from M12-T17 point (b); docs/08 (paywall placement)
- acceptance:
  - The paywall and the trial banner list the personal features first and the community features after (a model test pins the order), in plain words, en and de; the paywall is still never shown at onboarding or in the logging flow (existing tests pass); where a free person meets a paid personal feature the sheet opens the same paywall, no new purchase path. No change to products, prices or the entitlement logic. StoreKit tests run on the Mac only (ADR 0055).

### M12-T21 iOS: the dial-in model (pure)
- status: needs-mac-verification (`DialInRules`, `DialInAdvisor`, `DialInPhrases`; `dialin.v1.json` bundled and on the CI path list; `DialInAdvisorTests`)
- note: with no earlier brew the order of the rules file `contracts/reference/dialin.v1.json` is the reference (M12-T20, ADR 0083 point e); a change is skipped when tried between two rated brews and the overall score went down (unrated brews are skipped).
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T20, M9-T6
- implements: ADR from M12-T17 point (e)
- acceptance:
  - A pure `DialInAdvisor`: from a rated brew and the person's earlier brews of the same bean and method it returns at most two ordered change ids from the reference file (what has already been tried and rated worse is skipped; with no earlier brew it returns the reference recipe's direction); nothing is written to a brew and nothing leaves the phone. Tests with fixed brews: too sour then finer or hotter, too bitter then coarser or cooler, a change tried before is not repeated, a method without rules returns none, a machine method never suggests a grind change.

### M12-T22 iOS: the dial-in card after a rated brew (paid)
- status: needs-mac-verification (`NextTimeCard.swift`, `RatingResult.nextTimeChanges`; `NextTimeCardTests`, `RatingResultUITests` trial and free; the smoke set is the lead's)
- owner: ios-engineer
- batch: ios-appeal-1
- depends: M12-T21, M12-T19, M4-T22
- implements: ADR from M12-T17 points (b), (c), (e)
- acceptance:
  - After a brew is rated, a card "Next time" shows the advisor's changes in plain words (strings en and de) for a subscriber or a person in the trial; a free person sees one line that names the feature and opens the paywall (never in the middle of logging; shown after saving only). The card never changes the saved brew and never blocks the next step. The existing brew UI tests pass unchanged; a new UI test covers a trial user and a free user. Mac: the `ios` job and the touched UI tests.

### M12-T23 iOS: "Beans like yours" (paid)
- status: todo (unblocked by M12-T23a, contract 0.36.0, once that branch is merged. What the app reads: the roaster's declared flavour categories are `CatalogueCoffee.flavour_categories`, `FlavourCategory` ids (13), not note ids; the model compares a bag's picked `FlavourNote` ids through their category in the vocabulary (`Vocabulary.FlavourNote.flavourCategory`), and an absent field means not known, not none. Candidates come from the existing `GET /roasters/{roaster_id}/coffees`, no new route: one request per roaster of the person's best-rated bags (the `roaster.roaster_id` of their bean reads; a bag without a roaster adds none), at most 3 roasters, the first page only (`limit` 100), at most once a day or per opening of Explore and cached on the phone for that day; a free or expired person makes no request (the locked line only); the subscription gate of ADR 0093, the caller's CoffeeDB day cap (429) and the shared hour budget apply, and any answer but 200 drops that roaster's candidates or hides the section; the coffees of the person's own bags are left out of the five.)
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M7-T80 (done or planned), M7-T86, M12-T19, M12-T23a
- implements: ADR from M12-T17 point (f)
- acceptance:
  - A pure `SimilarCoffees` model: from the person's best-rated bags (4 or 5 beans) it scores the offered coffees of the catalogue by shared origin, process, roast and note ids and returns at most five, with the shared attributes as the reason ("Washed, Ethiopia, floral"); no community score, aggregate or ranking field is read (test: the model's input type has none). If the offered-coffees answer lacks an attribute the model needs, this task stops and the planner adds a contract task first (the app reads only what ADR 0070's routes already return).
  - A section "Beans like yours" in Explore for subscribers and trial users; free people see the title and one locked line that opens the paywall; the section is absent when the person has no rated bag. It is not a placement and carries no offer. Tests: fixed shelves and a fixed catalogue give a fixed list; no rated bag gives none; strings en and de.

### M12-T23a Contract and server: flavour notes on catalogue coffees and a bounded candidate read
- status: in-review (built on branch task/m12-t23a-flavour-notes, contract-keeper then backend-engineer, 2026-12-14. (a) contract 0.36.0: the optional array is named `flavour_categories` with `FlavourCategory` items (`x-vocabulary: flavour_categories`, 1 to 13, unique, the vocabulary's order), not `flavour_notes`: the keyword mapping points at the 13 flavour categories (ADR 0053 point 5) and `flavour_notes` already means the 81 note ids a person picks; the list left `UNBOUND_LISTS`. The server asks CoffeeDB for `tasting_notes` with the coffee fields and maps them at once (`backend/src/coffeedb/flavour.ts`; longest phrase of up to three words, at most 30 notes of at most 100 characters); only ids reach the cache and the answers of the coffee list, the coffee page and the coffees of the day; left out when nothing maps. (b) the second option, no new route and no new cost: candidates through the existing per-roaster route, the app's rules are in M12-T23's status. Tests: `contracts/test/catalogue-flavour.test.mjs`, `backend/test/coffeedb/flavour.test.ts`, the store, client, lookup and API tests. Open: ADR 0093 question 2 (whether CoffeeDB's Pro plan includes tasting notes) also decides whether this field stays filled; cached coffees from before the deploy carry no categories for up to 24 hours.)
- owner: contract-keeper, then backend-engineer
- batch: alone (contract)
- depends: M12-T17, M7-T86 (the blocker of M12-T23)
- acceptance:
  - (a) An optional `flavour_categories` array of the 13 flavour category ids (named so because `flavour_notes` already means the 81 note ids; ADR 0053 point 5; confirmed by the lead 2026-12-14) on `CatalogueCoffee` and `CatalogueCoffeeDetail`, mapped by the server through `contracts/mappings/coffeedb/v1/flavour_keywords.json`, left out when nothing maps.
  - (b) A capped, offered-only read of candidate coffees across roasters with vocabulary-id query parameters only (origin, process, roast_level) and no score field; or, the planner's choice, the candidates are limited to the roasters of the person's best bags through the existing per-roaster route (then no new route).
  - Contract tests, server tests; no free text, no community score.

### M12-T24 iOS: coffee year and trends (paid)
- status: needs-mac-verification (`CoffeeYear.swift` pure model, `CoffeeYearModel.swift`, `CoffeeYearScreen.swift` with Swift Charts and VoiceOver summaries, the entry at the foot of Statistics: a NavigationLink for the trial and subscribers, one locked line that opens the paywall for a free person; the cost per cup is a range from the price band and the dose; `PaywallFeature.coffeeYear` is named now; `CoffeeYearTests`, `CoffeeYearUITests` passed on the Mac simulator; the phone check is the owner's)
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M12-T19
- implements: ADR from M12-T17 point (g)
- acceptance:
  - A "My coffee year" screen reached from Statistics (the free statistics stay as they are): how taste shifted over months (the average per criterion per month from the person's own brews), the best bag per method, cups per month and cost per cup only where a price was entered; a pure model with fixed brews tests the months, a missing price and an empty year; subscribers and the trial see it, a free person sees the title and a locked line. Everything runs on the phone; Dynamic Type, VoiceOver summaries for charts, strings en and de.

### M12-T25 iOS: the yearly review and a rating card as share images
- status: needs-mac-verification (`ShareCards.swift`: `YearReviewCard` and `RatingCard` hold only vocabulary labels, numbers and the catalogue's coffee and roaster name; `ImageRenderer` at a fixed width, cream on espresso, a small app-name mark, no link; `ShareLink` to the system share sheet on "My coffee year" and on the bag screen of a rated catalogue coffee (the rating card is free, the yearly review is inside the paid coffee year); `ShareCardsTests` (the fields of every model, the own name and maker never reach a card, a render smoke test) and `CoffeeYearUITests` (the share button) passed on the Mac simulator; no UI test opens the share sheet, and the bag's rating card has no UI test because no fixture bag is a rated catalogue coffee; the phone check is the owner's)
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T24
- implements: ADR from M12-T17 point (g); the research report (seeding raters: a share card)
- acceptance:
  - From the coffee year, the person shares a yearly review image (`ImageRenderer`, the system share sheet; nothing is uploaded and nothing is typed); and from a rated catalogue coffee a rating card image with the coffee and the person's own rating. Each image holds only vocabulary labels, numbers and the catalogue's own coffee and maker name; a test fails if the image model takes an own bag name, an own maker, a note or a photo (ADR 0058, 0044). No tracking link in the image; a small Cupmark mark only.
  - Tests: the image model with fixed data (the fields it accepts), a render smoke test; strings en and de.

### M12-T26 iOS: freshness reminders (paid)
- status: needs-mac-verification (built 2026-12-14: Settings switch with 7, 14, 21 or 35 days, permission asked on turn-on, one local notification per open bag with a roast date at 09:00, generic text, cancelled on finish, delete, sign-out, account deletion and Remove local data; free people see the title and a locked line; unit and UI tests pass on the Mac; phone check of a real reminder open)
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M12-T19
- implements: ADR from M12-T17 point (h)
- acceptance:
  - A switch "Freshness reminders" in Settings (off by default) with a closed choice of days after the roast date (for example 7, 14, 21, 35); turning it on asks the system permission then, not before; a local notification is scheduled per open bag that has a roast date and removed when the bag is finished or deleted; the text is generic ("A bag is at its best now", en and de) with no bag name; nothing is sent to the server and no offer ever appears in a notification (test over the strings). "Remove local data" and account deletion cancel them.
  - Tests: a pure scheduler with a fake clock (the date for each choice, a bag without a roast date is skipped, a finished bag is cancelled), a fake notification centre; no UI test needs the permission dialog.

### M12-T27 Human: the App Group for the widget
- status: blocked (owner action; before M12-T28)
- owner: human
- batch: alone (human)
- depends: M12-T17
- needs: human. In the Apple Developer account the owner creates the App Group and the widget's App ID (as for Sign in with Apple); the lead adds the entitlements to the project.
- acceptance:
  - The identifiers are noted in the issue (never any key or profile in the repo).

### M12-T28 iOS: a read-only home-screen widget (paid)
- status: todo
- owner: ios-engineer (Opus, the project target changes)
- batch: alone (project target)
- depends: M12-T27, M12-T26
- implements: ADR from M12-T17 point (i); L1
- acceptance:
  - A widget extension showing the days since the roast of the open bag and the last brew's method and rating, from a small snapshot the app writes into the App Group container (not the store); no network, no token in the widget, no offer, no ad, no free text; paid features follow the entitlement the app writes into the snapshot (an expired person sees a plain "Open Cupmark" view). "Remove local data" and account deletion delete the snapshot. Tests: the snapshot model and its deletion; the extension's timeline provider with fixed snapshots. Mac: the `ios` job and a widget smoke run.

### M12-T29 iOS: the first tutorial is free
- status: needs-mac-verification (`TutorialAccess.swift`: the free tutorial is the basic method the person brews most, ties by the vocabulary's order, a person with no basic brew gets the first basic method in the vocabulary's order, never the one in the picker (review); the brew form's "How to brew" stays, shows a lock and opens the plans for a free person; `TutorialAccessTests`, `TutorialUITests` free and trial, all six TutorialUITests passed on the Mac simulator; the phone check is the owner's)
- owner: ios-engineer
- batch: ios-appeal-2
- depends: M12-T17, M10-T7, M12-T19
- implements: ADR from M12-T17 point (d); ADR 0075
- acceptance:
  - The tutorial of the one free method opens for everyone; the others open for subscribers and trial users and open the paywall for a free person; the "How to brew" button stays visible everywhere and the repeat-brew path keeps its tap count. A model test pins which methods are free; existing tutorial tests pass.

### M12-T30 Contract: curated lists
- status: todo (list titles and blurbs wait for M12-T3)
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T17, M12-T3, M8-T10
- implements: ADR from M12-T17 point (j); ADR 0060, 0069
- acceptance:
  - App contract: `GET /lists` (authenticated, paged: list id, title, blurb, number of coffees, a `free` flag) and `GET /lists/{list_id}` (ordered catalogue bean ids only, the app resolves them through its normal catalogue reads); title and blurb read-only and marked as operator text per M12-T3; no score, count of raters or ranking field; `editorial: true` is constant. Admin contract: create, edit, publish and unpublish a list (dry run then confirm, operator-entered title and blurb bounded and marked, coffee ids as server ids, the operator may only add published catalogue coffees). Lint and tests as for M12-T5; version bump noted.

### M12-T31 Backend: curated lists
- status: todo
- owner: backend-engineer
- batch: alone (backend; new store items and an admin write path)
- depends: M12-T30, M4-T37, M8-T10
- implements: ADR from M12-T17 point (j)
- acceptance:
  - The app routes read published lists only; the admin routes write with dry run, confirm and an audit record; a list may only hold published catalogue coffees and a coffee that is later unpublished drops out of the read with no error; no aggregate or ranking code reads lists (repository grep test); the newest published list has `free: true`, the others `false` (ADR); the user id comes from the token and is not stored. Tests: `backend/test/lists/`.

### M12-T32 Infra: curated lists routes
- status: todo
- owner: infra-engineer
- batch: lists
- depends: M12-T31
- implements: ADR from M12-T17 point (j); CLAUDE.md invariants 5, 6, 9
- acceptance:
  - The app routes on the app authorizer, the admin routes on the operator authorizer only (template tests); no new fixed-fee resource; `cdk synth` and `npm test` pass; docs/05 updated. Not deployed.

### M12-T33 Admin page: the lists view
- status: todo
- owner: backend-engineer (plain HTML and TypeScript as M4-T40)
- batch: lists
- depends: M12-T31, M4-T40, M8-T17
- implements: ADR from M12-T17 point (j); ADR 0048
- acceptance:
  - A phone-first "Lists" view: create, reorder and publish a list; the title and blurb are the only typed inputs of the view, in one named file allowed in the check script by the owner's answer of M12-T3 (otherwise the task keeps them out); the coffee picker is the existing catalogue search; the dry run and confirmation dialog as in the other views. Vitest with jsdom; the page loads no external script. Not deployed.

### M12-T34 iOS: curated lists in Explore
- status: todo
- owner: ios-engineer
- batch: lists
- depends: M12-T31, M12-T33, M12-T19
- implements: ADR from M12-T17 point (j)
- acceptance:
  - A "Picks" section in Explore: list rows with the tag "Editorial" on each; a list opens to its coffees (the normal coffee page); a locked list shows the paywall for a free person, the free list opens; no score, rater count or rank on a list row; strings en and de. Tests: model tests for the free and locked rules; UI test with a fake lists answer. Mac: the `ios` job and the touched UI tests.

### M12-T35 Human: the founders' price (one question)
- status: blocked (owner decision)
- owner: human
- batch: alone (human)
- depends: M12-T17
- needs: human. One question: should early subscribers get a locked first-year founders' price, and at what price? Lead's recommendation: yes, a first-year introductory price below the 29.99 EUR a year of ADR 0077, for example 19.99 EUR (the first-year offer docs/08 suggests), available until a set date or a number of subscribers, then the normal price; it costs nothing in the cloud. Statistics, export and sync stay free unless the owner says otherwise in the same issue.
- acceptance:
  - The answer is recorded in the issue and docs/08; the next tasks follow it.

### M12-T36 Human: an optional lifetime purchase (one question)
- status: blocked (owner decision)
- owner: human
- batch: alone (human)
- depends: M12-T17
- needs: human. One question: is a one-off lifetime purchase offered, and at what price? Lead's recommendation: not now. docs/08 advised waiting six months because a lifetime sale hides the renewal signal; at zero community data early cash and goodwill may matter more, so if the owner says yes, an early-supporter lifetime at about 2.5 times the yearly price (about 50 EUR), for a limited time. Lifetime changes how the entitlement works (it never expires), so it is not a small switch.
- acceptance:
  - The answer is in the issue and docs/08; with "yes" the planner expands M12-T38; with "no" M12-T38 is closed.

### M12-T37 Human: App Store Connect products for the founders' price
- status: blocked (owner action; waits for M12-T35)
- owner: human
- batch: alone (human)
- depends: M12-T35
- needs: human. In App Store Connect the owner sets the introductory or promotional price and the dates as decided (a human step, ADR 0039; no code change if the product ids stay the same). Never any key in the repo.
- acceptance:
  - A GitHub issue with the label `human` lists the steps; the StoreKit test configuration in the repo is updated by an engineer to match; the paywall shows Apple's price strings, not hard-coded ones (existing test).

### M12-T38 Planner: expand the lifetime purchase (only if M12-T36 says yes)
- status: blocked (waits for M12-T36)
- owner: planner
- batch: alone (design)
- depends: M12-T36
- acceptance:
  - A short ADR and tasks for the entitlement change (a non-consumable product, the backend entitlement that never expires, refunds and revocation, the paywall, the privacy answers), each task with an owner agent and acceptance criteria. Closed as not needed if M12-T36 says no.

### M12-T39 ADR: the roaster QR code, the link and the share card
- status: todo
- owner: planner (ADR 0079 at planning time)
- batch: alone (design)
- depends: M12-T1
- implements: the research report (seeding first raters); ADR 0043; CLAUDE.md invariants 1, 3, 7
- acceptance:
  - The ADR records: a QR code on a roaster's bag or flyer that holds one https link of the companion site, `https://<site>/c/<coffee id>` (a server catalogue id; no user, no campaign or tracking parameter), which opens the coffee page in the app through a universal link and, when the app is not installed, shows the App Store page; the same QR may carry the roaster's offer code on a card printed by the roaster (the code is shown in the app's offer card, not in the link); no analytics on the site beyond what the owner's host already logs (the privacy text says so); the QR images are made by an operator script (M12-T42); the share card of M12-T25 carries no link. The ADR names what the owner's offline stream must host (the apple-app-site-association file) and the Associated Domains capability (human, M12-T40). Import from other apps is excluded (it would need typed text).

### M12-T40 Human: the link domain for coffee QR codes
- status: blocked (owner action; waits for M12-T39)
- owner: human
- batch: alone (human)
- depends: M12-T39
- needs: human. The owner hosts the apple-app-site-association file on the companion site's domain and adds the Associated Domains capability to the app's identifier in the Apple Developer account; the lead adds the entitlement. The file's content is prepared by the lead in the issue.
- acceptance:
  - A GitHub issue with the label `human`; a test link opens the app on the phone.

### M12-T41 iOS: open a coffee from its link
- status: todo
- owner: ios-engineer
- batch: alone (project entitlement)
- depends: M12-T40, M7-T91 (done)
- implements: ADR from M12-T39
- acceptance:
  - A universal link with a catalogue coffee id opens the coffee page (signed-in people; others go to onboarding first and then the page); an unknown or malformed id shows the app's normal not-found state; the link is read for its id only, nothing is stored or sent because of it, no parameter other than the id is read (test with fixed URLs, including extra parameters and a foreign host). Mac: the `ios` job and a UI test with the launch URL.

### M12-T42 Tool: the QR code maker for roasters
- status: todo
- owner: infra-engineer
- batch: alone (tooling)
- depends: M12-T39
- implements: ADR from M12-T39
- acceptance:
  - `scripts/qr/make-qr.mjs <coffee id> --out <dir>` writes an SVG and a PNG of the link of the ADR (a small MIT-licensed QR library or a self-written encoder, no network call, no SDK; the licence is checked and noted), refuses an id that does not match the id pattern and an output directory inside the repo's tracked paths other than an ignored one; Node tests for the pattern, the output names and that the encoded text equals the link exactly (a decoder in the test or a fixed module matrix). No secret, no network.

### M12-T43 Human: the Awin publisher account (only after the lawyer check)
- status: blocked (waits for M12-T4)
- note (2026-12-10, ADR 0093): the application itself moves to M12-T70 (the owner applies now); this task keeps only the lawyer's look at the merchant terms and data annex before a first link goes live.
- owner: human
- batch: alone (human)
- depends: M12-T4, M12-T46
- needs: human. The owner opens an Awin publisher account: a website with imprint and privacy policy, bank details and the small refundable deposit; registers the App Store link as the promotional site; applies to one merchant at a time. Awin's terms and any data annex go to the lawyer before signing. The partner link goes into the admin page's registry (M12-T9), never into the repository, a chat or an issue.
- acceptance:
  - A GitHub issue with the label `human` holds the steps; the first approved merchant and its commission are noted (no account data).

### M12-T44 Human: roaster talks and the one-page deal
- status: blocked (owner action; waits for M12-T4 and the M13 proposal)
- owner: human
- batch: alone (human)
- depends: M12-T4, M13-T5, M13-T7
- needs: human. The owner talks to three to five roasters from the reviewed list of M13 using the proposal template, and signs a one-page agreement per roaster (coupon code, discount, commission or flat fee, what the roaster may say, that ratings are never influenced, an end date, no data exchange). The lawyer may look at one agreement (M12-T4's issue). Nothing is sent automatically (M13).
- acceptance:
  - Per roaster: a line in the issue (name only, no personal data), the agreement signed, the code and discount for the admin page; the first deal is entered by the operator in M12-T9's registry in dev, then prod after M12-T47.

### M12-T45 Human: tax adviser for commission income
- status: blocked (owner action)
- owner: human
- batch: alone (human)
- depends: M12-T1
- needs: human. The owner asks the tax adviser about commission and listing income (registration, VAT, invoicing, the income from Awin and from roasters) before the first payout.
- acceptance:
  - The answer is noted in the issue and docs/08 (no figures about the owner).

### M12-T46 Human: App Privacy answers and the public wording
- status: blocked (owner action; before the switch is turned on)
- owner: human
- batch: alone (human)
- depends: M12-T2, M12-T4
- needs: human. The owner (offline stream) changes the companion page, the privacy policy and the App Store description to the sentences of M12-T1, and re-checks the App Privacy answers in App Store Connect with the list of M12-T2.
- acceptance:
  - A GitHub issue with the label `human`, ticked; the lead checks `site/` copies in the repo for the same sentences (en and de).

### M12-T47 Human: the switch-on gate
- status: blocked (owner decision; waits for M12-T4, M12-T46, M12-T44 and M12-T16)
- owner: human
- batch: alone (human)
- depends: M12-T4, M12-T16, M12-T44, M12-T46
- needs: human. The owner says yes or no to turning the offers switch on in prod, with at least one signed roaster deal, the lawyer's check done, the public wording live and the phone check passed. A prod deploy and the switch are the owner's decision (CLAUDE.md); the lead does not turn it on alone.
- acceptance:
  - The issue holds the four ticked preconditions and the decision; the switch value is changed through the stage settings by the owner's approved deploy.

### M12-T48 Human: check the early-appeal features on the phone
- status: blocked (owner action; waits for ios-appeal-1, ios-appeal-2, the widget and the lists)
- owner: human
- batch: alone (human)
- depends: M12-T22, M12-T26, M12-T28, M12-T34
- needs: human. One at a time on the phone: "Not enough raters yet" with no count; the trial lists personal features first; the dial-in card after a rated brew; "Beans like yours"; the coffee year and a shared image (no own bag name in it); a freshness reminder; the widget; a list and its "Editorial" tag; the first tutorial free and a locked one.
- acceptance:
  - A GitHub issue with the label `human` holds the checklist; findings become fix tasks.

### M12 CoffeeDB behind the subscription, curated deals for everyone (owner, 2026-12-10; ADR 0093)

Owner decisions of 2026-12-10: (1) CoffeeDB access goes behind the subscription (CoffeeDB announced a Pro plan, EUR 19 a month plus VAT, 10,000 requests an hour, not yet buyable; the free plan is non-commercial). (2) The owner plans to apply at Awin for affiliate programmes (Tchibo and other coffee sellers) as added value for free users. Design: ADR 0093.

What must exist at the end (traced):
- Every route that reads CoffeeDB answers `403 entitlement_required` to a person without paid access, after the CoffeeDB switch and before any cache read or CoffeeDB call; the user from the token, the state from the profile and the verified App Store record (ADR 0093 points 1 to 3; ADR 0046 points 1, 6 and 7).
- A saved CoffeeDB coffee keeps its kept name without a subscription (ADR 0093 point 5; ADR 0067 point 3).
- Free people see locked teasers with no CoffeeDB data, never in the logging flow; "Roasters near you" is Apple Maps only for them; the pick entry on the scanner is hidden for them (ADR 0093 point 4).
- Every offer carries `source`; curated deals in a "Deals" list a person opens; Awin links made at the admin write from the public publisher id; a Deals screen on the admin page (ADR 0093 points 7 to 10).
- The server's CoffeeDB hourly budget is a stage setting, so it can be raised when Pro is bought (ADR 0093 point 14).

**Built dark and gated.** Prod's CoffeeDB switch stays off until #242 (CoffeeDB's written reply for a subscription app), the lawyer (#37) and the purchased plan (M12-T71), then M7-T77. The deals stay behind the three locks of ADR 0081 and the offers switch; partner links wait for Awin's acceptance (M12-T70) and exist only as made-up fixtures in tests until then. The deal's shop name, title and short text wait for the owner's wording of invariant 1 (M12-T72); nothing that returns them is built before. Nothing here is deployed to prod; dev deploys are the lead's under ADR 0054.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M12-T49 | ADR 0093 |
| alone (contract) | M12-T50; M12-T51; M12-T52 | contract-keeper first, one PR each |
| backend-coffeedb-gate | M12-T53, T54, T55 | the gate, the picture function, the budget setting |
| backend-deals | M12-T56, T57 | the offer source and `GET /deals`; the admin deals and the Awin link maker |
| alone (infra) | M12-T58; M12-T59 | the picture function's profile read and the budget; the deals routes |
| alone (admin page) | M12-T60 | may join the next admin-page batch |
| ios-coffeedb-paid | M12-T61 to T64 | gating, teasers, the Deals list, audits; one smoke run plus the changed UI tests |
| alone (docs) | M12-T65 | privacy pages, Sources, docs/05 |
| alone (deploy) | M12-T66; M12-T67 | lead, dev only |
| alone (human) | M12-T68 to T75 | phone check, CoffeeDB, Awin, Pro, the two owner answers, Deal of the day, the first deal |

Critical path: T50, T53, T58, T66, then T61 and T62 (the app can be written once T50 is merged), T68. Owner answers T72 and T73 should come early; they block only the deal texts and the switch-on.

### M12-T50 Contract: "subscription needed" on every CoffeeDB route
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T49
- implements: ADR 0093 points 1 to 3; ADR 0046 points 4 and 6; CLAUDE.md invariants 1, 3
- acceptance:
  - `contracts/openapi.yaml` (the next minor version) adds `'403': $ref: '#/components/responses/EntitlementRequired'` to `GET /roaster_countries`, `GET /roasters`, `GET /roasters/{roaster_id}/coffees`, `GET /catalogue_coffees/{catalogue_coffee_id}`, `GET /catalogue_daily`, `GET /catalogue_pictures/{image_id}` and `POST /beans` (only when the body holds `catalogue_coffee_id`, said in the description); each description states the order: token, then the CoffeeDB switch (its existing off answer), then the entitlement, then the lookup; the response stays without a body.
  - `GET /beans/{bean_id}` says that for a caller without paid access a bean from a catalogue coffee carries only the kept name (no roaster, website or picture fields); the schema already makes them optional, or it is made so without removing a field.
  - The `EntitlementRequired` description names the CoffeeDB routes beside the community routes.
  - Tests in `contracts/test/`: every route whose operation is in the list above has the 403 (a test with the list); no other route gains it; no new request field; the Swift and zod generators still build; `contracts/README.md` notes the version.

### M12-T51 Contract: the offer source and the curated deals list
- status: todo (the shop name, title and short text fields wait for M12-T72)
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T49, M12-T5
- implements: ADR 0093 points 7 and 8; ADR 0081 points (c), (d); ADR 0084; CLAUDE.md invariants 1, 2
- acceptance:
  - `source` (`operator_curated`, `coffeedb`) on the offer schema of M12-T5, as a closed list in the same new vocabulary version as `offer_kinds` if that version is not published yet, else the next one (published versions untouched; a test pins them).
  - `GET /offers/status` gains `deals_available` (boolean; true only when the offers switch is on and at least one curated deal is active).
  - `GET /deals` (authenticated): at most 50 active curated deals, each with `placement_id`, `offer_kind`, `source` (always `operator_curated`), optional `discount` (vocabulary id), optional `code` (the pattern of M12-T5, marked as operator text), optional `valid_until` (a date). After M12-T72 says yes, and only then: `shop_name`, `title`, `short_text`, read-only, `maxLength` 40, 60 and 140, marked as operator text like the editorial lists of M12-T30.
  - Lint and tests: no request field; no picture, CoffeeDB id, catalogue coffee id, price, count, aggregate or ranking field on a deal (test); the redirect target never appears in a schema; version noted.

### M12-T52 Contract: curated deals in the admin placement registry
- status: todo (the text fields wait for M12-T72)
- owner: contract-keeper
- batch: alone (contract)
- depends: M12-T51, M12-T6
- implements: ADR 0093 points 9 and 10; ADR 0048, ADR 0051
- acceptance:
  - `contracts/admin.openapi.yaml`: a curated deal is a placement with `source: operator_curated` and no bean or catalogue coffee id; for `partner_link` it takes an Awin merchant id (`^[0-9]{1,10}$`) and a destination (`https`, at most 500 characters) instead of a full target; for `coupon_code` and `own_shop_link` a plain `https` link; the dry run answers the composed target so the operator sees it; the shop's host list is part of the registry entry. After M12-T72 says yes: shop name, title and short text, operator text with the limits of M12-T51.
  - Dry run then confirm for every write (the admin lint); audit decision and subject ids appended in a new `audit/v<N>` file only if the existing ones do not fit; the operator id is never in a request.
  - Tests: `contracts/test/admin.test.mjs` extended; the admin lint allows exactly the named operator-text fields; the app contract unchanged by this task (test).

### M12-T53 Backend: the entitlement gate on the CoffeeDB lookup routes
- status: todo
- owner: backend-engineer
- batch: backend-coffeedb-gate
- depends: M12-T50, M4-T8 (done)
- implements: ADR 0093 points 1, 2 and 5; ADR 0046 points 1 and 6; ADR 0067 point 3; CLAUDE.md invariants 3, 4
- acceptance:
  - `/roaster_countries`, `/roasters`, `/roasters/{id}/coffees`, `/catalogue_coffees/{id}`, `/catalogue_daily` and `POST /beans` with `catalogue_coffee_id` call the shared entitlement check after the switch and before any cache read or CoffeeDB call. Table test per route with a fixed clock: `free` and `expired` give 403 with no body; `trial` and `subscribed` give today's answer; switch off gives today's off answer for every state.
  - A 403 makes no CoffeeDB call, no cache read, no budget or per-user count and no daily pick build (fake client and fake table count zero).
  - `GET /beans/{bean_id}` for a caller without paid access makes no CoffeeDB call and returns the kept name without roaster, website or picture; with paid access as today (test both).
  - The user id is read only from the token (a test adds another user's id as a query parameter and a header, and in the body of `POST /beans`, and shows the answer follows the token's user).
  - A structural test lists every module that imports the CoffeeDB client and fails if its handler does not call the check before it.
  - Tests: `backend/test/coffeedb/entitlement-gate.test.ts`; the existing lookup tests pass with a paid caller.

### M12-T54 Backend: the picture function checks the entitlement
- status: todo
- owner: backend-engineer
- batch: backend-coffeedb-gate
- depends: M12-T50, M7-T109
- implements: ADR 0093 points 1 and 2.3; ADR 0090; ADR 0046 point 6
- acceptance:
  - `GET /catalogue_pictures/{image_id}` in `cupmark-<stage>-pictures` answers 403 with no body for `free` and `expired` before any fetch, copy or cap count; `trial` and `subscribed` as today; the pictures switch off as today (table test with a fixed clock).
  - It uses the same shared check as the API function (one module, no copy; a test imports it from one place).
  - The fallback path of ADR 0090 in the API function applies the same check (test).

### M12-T55 Backend: the CoffeeDB hourly budget from the stage settings
- status: todo
- owner: backend-engineer
- batch: backend-coffeedb-gate
- depends: M12-T49
- implements: ADR 0093 point 14; ADR 0067 addendum (the shared budget)
- acceptance:
  - The shared budget of source calls per UTC hour (800 today) is read from the stage settings (an integer, default 800, bounded 1 to 9,000) instead of a constant; the per-user daily cap is unchanged; a test with 800 and with 9,000 shows the budget stops at the setting and the 429 pause is unchanged.
  - No CoffeeDB call is added; the README of the backend names the setting.

### M12-T56 Backend: the offer source and `GET /deals`
- status: todo (the text fields wait for M12-T72)
- owner: backend-engineer
- batch: backend-deals
- depends: M12-T51, M12-T7
- implements: ADR 0093 points 7 and 8; ADR 0081 points (b), (e)
- acceptance:
  - Every offer answer carries `source`; a `coffeedb` offer is returned only to a caller with paid access and the opt-in rules of M12-T7, an `operator_curated` one with the opt-in rules only (pure function, table test over source and entitlement).
  - `GET /deals` returns the active curated deals by day (not yet started and expired ones left out), ordered by the oldest placement id, never by commission or counter (test); empty when the offers switch is off, with no registry read (test). `/offers/status` sets `deals_available`.
  - No deal answer holds a CoffeeDB id, name, picture or text (test over the answer); the user id is used for authentication only, not stored or logged (test).
  - The repository grep test of M12-T7 covers the deals module (no aggregate, ranking or rebuild code imports it).
  - Tests: `backend/test/offers/deals.test.ts`.

### M12-T57 Backend: the admin curated deals and the Awin link maker
- status: todo (the text fields wait for M12-T72; real merchants wait for M12-T70)
- owner: backend-engineer
- batch: backend-deals
- depends: M12-T52, M12-T9
- implements: ADR 0093 points 7, 9 and 10; ADR 0081 point (g); ADR 0048
- acceptance:
  - A pure `makeAwinLink(publisherId, merchantId, destination)` returns `https://www.awin1.com/cread.php?awinmid=<m>&awinaffid=<p>&ued=<encoded destination>`; it refuses an empty or non-digit publisher or merchant id, a destination that is not `https`, carries credentials or a fragment, or whose host is not on that deal's shop host list; it never adds `clickref` or any other parameter (table test, including a destination that already carries a `clickref`, which is refused).
  - The admin write of a `partner_link` deal stores the composed link as the target; the dry run returns it; a deal with `source: coffeedb` or with a catalogue coffee id is refused for any link kind (test); with the stage's publisher id empty a `partner_link` deal cannot be set active (test).
  - Dry run, confirm and an audit record with ids only; the code, link and texts never in an audit record or a log (test).
  - Tests: `backend/test/admin/deals.test.ts` with made-up merchant ids and hosts only.

### M12-T58 Infra: the picture function reads the profile; the budget setting
- status: todo
- owner: infra-engineer
- batch: alone (infra)
- depends: M12-T54, M12-T55
- implements: ADR 0093 points 2.3 and 14; CLAUDE.md invariants 5, 6, 9
- acceptance:
  - The role of `cupmark-<stage>-pictures` may `dynamodb:GetItem` on the existing table, limited to profile keys as far as IAM allows (template test pins the action, the table ARN and the condition; no write, query or scan).
  - The stage configuration holds the hourly CoffeeDB budget (dev and prod 800) passed to the API function; template test.
  - No new resource; `cupmark-` names and tags; no other project's resource referenced; `cdk synth` and `npm test` in `infra/` pass. Not deployed.

### M12-T59 Infra: the deals routes and the Awin publisher id setting
- status: todo
- owner: infra-engineer
- batch: alone (infra)
- depends: M12-T56, M12-T57, M12-T10
- implements: ADR 0093 points 8 and 9; ADR 0081 point (h); CLAUDE.md invariants 5, 8, 9
- acceptance:
  - `GET /deals` on the app authorizer; the admin deal routes on the operator authorizer only (template tests; no route lost its authorizer).
  - The stage configuration holds the Awin publisher id, empty in every stage (a public number set later by the owner's change; no secret, no Parameter Store secure value); template test that it is empty by default.
  - No new fixed-fee resource; `cdk synth` and `npm test` pass; docs/05 (routes) updated. Not deployed.

### M12-T60 Admin page: the Deals screen
- status: todo (the text inputs wait for M12-T72)
- owner: backend-engineer (plain HTML and TypeScript as M4-T40)
- batch: alone (admin page; may join the next admin-page batch)
- depends: M12-T57, M12-T33
- implements: ADR 0093 point 10; ADR 0084; ADR 0048
- acceptance:
  - A "Deals" view beside "Lists": per deal the shop host list, the discount (vocabulary pick list), the offer kind, an optional code (validated by the pattern before sending), the link (Awin merchant id and destination, or a plain `https` link), active, from and until; after M12-T72, the shop name, title and short text with their limits. The dry run shows the composed link; the confirmation dialog as in the other views.
  - The typed inputs live in one named file allowed by the no-free-text check; no other file of the page gains a text input (the check passes).
  - Vitest with jsdom: validation, the dry-run display, confirm; the page loads no external script. Not deployed.

### M12-T61 iOS: CoffeeDB only with paid access
- status: todo
- owner: ios-engineer
- batch: ios-coffeedb-paid
- depends: M12-T50, M4-T18 (done)
- implements: ADR 0093 points 4 and 5; ADR 0046 point 4; docs/08 (no paid door in the logging flow)
- acceptance:
  - The catalogue client maps a 403 on a CoffeeDB route to "subscription needed" (a typed result, not an error); the app asks no CoffeeDB route while the entitlement it holds is `free` or `expired`, except `GET /roaster_countries` and `GET /catalogue_daily` at most once a day each, to learn whether each path exists (a 403 means it does, an off answer that it does not); a fake client test counts the requests per state.
  - "Roasters near you" and "More Artisans" use Apple Maps only for free and expired people: no roaster list request, no CoffeeDB tile (model test).
  - The pick entry "No barcode? Pick the roaster" is hidden in the add flow for free and expired people, with no teaser; "Describe the coffee instead" is unchanged (model and UI test).
  - A bag of a CoffeeDB coffee shows its kept name and credit without roaster or picture after a 403 (the stock bag art), and everything again with paid access (model test).
  - Tests: unit tests with fake entitlement and fake client; the existing catalogue UI tests pass for a paid launch state.

### M12-T62 iOS: the locked teasers
- status: todo
- owner: ios-engineer
- batch: ios-coffeedb-paid
- depends: M12-T61, M4-T22 (done)
- implements: ADR 0093 points 4 and 6
- acceptance:
  - "Highlight of the day" for free and expired people after a 403: one card with stock bag art and the line "Three new coffees from German roasters every day, with a subscription" (en, de), opening the paywall; no card after a 503 or with the switch off.
  - The globe opens the paywall with one teaser line after a 403; "More Artisans" shows one line "More specialty roasters with a subscription" under the Apple results, opening the paywall.
  - A teaser view takes no CoffeeDB value: its model has no name, picture, count or country field (test); no teaser appears in onboarding or the add flow (test over the hosting views).
  - VoiceOver reads each teaser as one button; Dynamic Type; strings en and de through the catalogue. UI tests with the launch argument that fakes a free entitlement and a 403.

### M12-T63 iOS: the "Deals" list
- status: todo (shows deal texts only after M12-T72; nothing visible while the offers switch is off)
- owner: ios-engineer
- batch: ios-coffeedb-paid
- depends: M12-T51, M12-T13
- implements: ADR 0093 point 8; ADR 0081 points (c), (j), (l)
- acceptance:
  - One home-screen row "Deals" / "Angebote" directly under "Highlight of the day", with the tag "Ads" / "Anzeigen" on the row and no deal content; present only when `GET /offers/status` (at most once a day, signed in) says `deals_available`; absent otherwise and on any error.
  - A tap opens the list: `GET /deals` once per opening, each deal in the `OfferCard` of M12-T13 (tag "Ad" / "Anzeige" in the card, the commission sentence under it, "Open shop" opens `/go/<placement_id>` with `openURL` in Safari); no picture; an empty answer says "No deals right now".
  - Events `shown` and `tapped` through the existing batcher and its consent only (test). Nothing is stored beyond the session.
  - Tests: model tests for the row rule and the list; a UI test with a faked status and deals: the tag is on the row and in each card, "Open shop" asks the URL opener with the expected URL. Strings en and de.

### M12-T64 iOS: audits and UI tests of the batch
- status: todo
- owner: ios-engineer
- batch: ios-coffeedb-paid
- depends: M12-T61, M12-T62, M12-T63
- implements: ADR 0093
- acceptance:
  - The colour, accessibility and string audits pass; `scripts/check-no-free-text.sh` passes; docs/04 says what was built (the "Planned (ADR 0093)" lines become the description). Mac: the `ios` job, the smoke set (`scripts/local-check.sh --ui-smoke`, ADR 0075) and the UI tests of what the batch changed.

### M12-T65 Docs: privacy pages, Sources and docs/05
- status: todo
- owner: planner
- batch: alone (docs)
- depends: M12-T53, M12-T56, M12-T64
- implements: ADR 0093 points 13 and 15; `docs/design/privacy-lawyer-checklist.md` section 4
- acceptance:
  - `site/index.html` and `site/de/index.html`: the CoffeeDB paragraph says CoffeeDB data is shown only with a subscription and our server asks CoffeeDB only for people who have one; an "Offers and deals" paragraph names the redirect and that Awin and the shop see the browser after a tap (wording marked "draft until the lawyer", M12-T4). The app's Sources page needs no change unless the strings say "free" (state which).
  - docs/05 lists the gate in the request path of the CoffeeDB routes and the deals routes. No code changes.

### M12-T66 Dev: deploy the CoffeeDB gate
- status: blocked (waits for M12-T58)
- owner: human (the lead may approve and run the dev deploy under ADR 0054)
- batch: alone (deploy)
- depends: M12-T53, M12-T54, M12-T55, M12-T58
- needs: human. The lead's dev deploy (ADR 0054, dev stage, `cupmark-` resources only); no server merge waits on another deploy.
- acceptance:
  - `cdk diff` of dev shows only `cupmark-` changes (an IAM statement, a setting, code). After the deploy, with a free test account `GET /roaster_countries` answers 403 and with a trial or sandbox-subscribed account 200 (or `not_available` with the switch off); results and the commit noted in the task. Prod untouched.

### M12-T67 Dev: deploy the deals server with the switch off
- status: blocked (waits for M12-T59 and M12-T11)
- owner: human (the lead may approve and run the dev deploy under ADR 0054)
- batch: alone (deploy)
- depends: M12-T59, M12-T11
- needs: human. The lead's dev deploy; the offers switch stays off. For the phone check the lead turns it on in dev only, with one made-up deal (a dummy merchant id, a dummy destination on the allow-list), and off again afterwards.
- acceptance:
  - Switch off: `deals_available` false, `/deals` empty. Switch on with the dummy deal: the row and the deal appear, `/go/<id>` answers 302 to the composed link with no `clickref`. Noted in the issue.

### M12-T68 Human: check the gate and the Deals list on the phone
- status: blocked (waits for M12-T64, M12-T66, M12-T67)
- owner: human
- batch: alone (human)
- depends: M12-T64, M12-T66, M12-T67
- needs: human. On a TestFlight build against dev: (1) an account in its trial or with a sandbox subscription (a TestFlight purchase costs nothing) sees CoffeeDB as before; (2) a free account (older than 30 days without a subscription, or a cancelled sandbox subscription that ran out) sees Apple Maps only in "Roasters near you", the teaser for "Highlight of the day", the globe and "More Artisans", no pick entry on the scanner, and its saved CoffeeDB coffees by name; (3) with the lead's dummy deal the "Deals" row with "Ads", the cards with "Ad" and "Open shop" in Safari.
- acceptance:
  - A GitHub issue with the label `human` holds the checklist; findings become fix tasks.

### M12-T69 Human: send CoffeeDB the Pro plan questions
- status: blocked (owner action; can be done now)
- owner: human
- batch: alone (human)
- depends: M12-T49
- needs: human. One email to CoffeeDB, recorded on issue #242 (the owner has asked them to make contact): (1) is a subscription app allowed on Pro, or does it need an agreement (their page says both); (2) does Pro include the flavour profiles; (3) may Pro's "synced copy" be used offline on phones (we plan not to rely on it: direct lookup, 24-hour cache, no copy kept, ADR 0067); (4) when can Pro be bought; plus the open questions of M7-T2. Nothing is sent about users.
- acceptance:
  - The reply is on #242 and quoted in an addendum to ADR 0093; an answer that narrows the plan becomes fix or removal tasks.

### M12-T70 Human: the Awin application, its fees and requirements
- status: blocked (owner action; can be done now)
- owner: human
- batch: alone (human)
- depends: M12-T49
- needs: human. The owner checks on Awin's own pages Awin's current publisher fees (a deposit or sign-up fee, payout thresholds) and what it requires for an application (a live website with imprint and privacy policy, an App Store listing, traffic), then applies with the companion site and, once live, the App Store link, and applies to Tchibo and other coffee merchants one at a time. Merchant terms and any data annex go to the lawyer before a first link goes live (M12-T4). The publisher id is public and goes into the stage settings by a reviewed change; account data never goes into the repository, an issue or a chat. Replaces M12-T43 for the application (the owner's decision of 2026-12-10 lets the application go ahead before the lawyer).
- acceptance:
  - A GitHub issue with the label `human` holds the fees, the requirements, the date of application and Awin's answer (no account data); with an acceptance, M12-T75 is unblocked.

### M12-T71 Human: buy CoffeeDB Pro and size the budget
- status: blocked (waits for M12-T69: CoffeeDB's written answer, and the plan being buyable)
- owner: human
- batch: alone (human)
- depends: M12-T69, M12-T55
- needs: human. The owner buys Pro (EUR 19 a month plus VAT; the owner's explicit decision, a fixed third-party fee outside AWS, ADR 0093 point 14) only after CoffeeDB has confirmed in writing that the subscription app may use it; creates the Pro key on CoffeeDB's page and stores it as the existing SecureString `/cupmark/<stage>/coffeedb-api-key` (never in the repository); the lead then sets the hourly budget of M12-T55 to fit the plan by a reviewed change. Prod switch-on stays with M7-T77.
- acceptance:
  - The issue records the plan, its date and the new budget (no invoice or account data); the tax adviser question (M12-T45) names the plan.

### M12-T72 Human: may a curated deal's shop name, title and short text be operator text?
- status: blocked (owner decision; can be answered now)
- owner: human
- batch: alone (human)
- depends: M12-T49
- needs: human. One question, the lead's recommendation first (ADR 0093 point 11): extend invariant 1's fourth exception (ADR 0084) to "a coupon code, an editorial list's title and short text, and a curated deal's shop name, title and short text", each with a length limit in the contract, written by the operator on the admin page, response only, never typed by a user and never accepted from the app. Recommended: yes. On yes, the lead edits CLAUDE.md and `scripts/check-no-free-text.sh` in its own pull request (as for ADR 0084); on no, deals show only vocabulary values (kind, discount) and the code.
- acceptance:
  - The answer is in the issue and an addendum to ADR 0093; M12-T51, T52, T56, T57, T60 and T63 take or drop the text fields accordingly.

### M12-T73 Human: does opening the "Deals" list count as switching it on?
- status: blocked (owner decision; can be answered now)
- owner: human
- batch: alone (human)
- depends: M12-T49
- needs: human. One question (ADR 0093 point 8): ADR 0059's addendum says nothing paid is shown unless the person switched it on. Does a deliberate tap on a home row named and tagged "Deals" / "Ads", which shows no deal content itself, count as that switch for the list? Recommended: yes, subject to the lawyer (checklist section 4). On no, the row appears only while "Show offers" is on.
- acceptance:
  - The answer is in the issue and an addendum to ADR 0093; M12-T63 follows it.

### M12-T74 Human: "Deal of the day" in the free slot
- status: blocked (waits for M12-T75: the first curated deals)
- owner: human
- batch: alone (human)
- depends: M12-T75, M12-T4
- needs: human. Once the first curated deals exist and the lawyer has answered: should free people see a "Deal of the day" from the curated deals in the place of the "Highlight of the day" teaser? Not decided before (owner, 2026-12-10). On yes the planner adds the tasks.
- acceptance:
  - The answer is in the issue and an addendum to ADR 0093.

### M12-T75 Human: the first Awin merchant and the first curated deal in dev
- status: blocked (waits for Awin's acceptance, M12-T70)
- owner: human
- batch: alone (human)
- depends: M12-T70, M12-T60, M12-T67, M12-T72
- needs: human. After Awin accepts the owner and a merchant: the owner (or the lead with the owner's data) sets the stage's publisher id by a reviewed change, adds the merchant's hosts to the allow-list and enters the first deal on the admin page in dev; checks the composed link in the dry run and one tap on the phone. Prod only after M12-T47.
- acceptance:
  - The issue records the merchant (name only) and the date; the deal works in dev end to end.

### M12 owner decisions that remain
- Report decision 3 (direct roaster deals first, Awin second, Amazon not now): the plan assumes yes (Amazon excluded in M12-T1).
- Report decision 4 (which new features are paid; "statistics stay free" final): the lead decides in M12-T17 under ADR 0014 unless the owner changes it; no cost.
- M12-T3 (operator-entered text inside invariant 1), M12-T35 (founders' price), M12-T36 (lifetime: yes or no and price).
- The human gates: lawyer (M12-T4), Awin (M12-T43), roaster deals (M12-T44), tax adviser (M12-T45), App Privacy and wording (M12-T46), switch-on (M12-T47).
- ADR 0093 (2026-12-10): M12-T72 (deal texts inside invariant 1), M12-T73 (the Deals list as the opt-in), later M12-T74 (Deal of the day); the CoffeeDB email (M12-T69), the Awin application (M12-T70), buying Pro (M12-T71).

### M12 proposed additions (not in the backlog, for the owner or the lead)
- A café or forum pilot (Kaffee-Netz, Home-Barista) to seed first raters: owner's time, no code.
- A neutral "equipment" offer kind (grinders, De'Longhi through Awin): the offer kinds already allow it; the question is only whether it appears on a method or machine screen.
- Showing the card to subscribers who asked to hide it is covered by the setting; a separate "hide for subscribers" is not needed.

## M13 Roaster outreach research

Owner request (2026-12-07, verbatim): "can you prepare a mechanism that will research a list of roasters in Germany with the proposal at a later date?" The mechanism does the research later, on the owner's trigger, and sends nothing: a read-only operator script that lists German roasters into a private file outside the repo, a playbook an agent follows, a one-page proposal template (coupon code deal, first-raters QR code, commissions never change ratings), and a human gate where the owner reviews the list before anyone is contacted.

**Built dark.** Nothing in this milestone contacts anyone. No email, form, message or call is automated; no agent may send anything (a rule in the playbook and a check in the tool: it has no send function and no network call except GET). The list is business contact data and is never committed: it lives outside the repository and the repository refuses it (a check). Only business, not personal, data: a roaster's name, city, shop address on the web, and the URL of a contact page; no person's name, no personal email address, no phone number. Dependencies: the offers ADR (M12-T1) defines the deal the proposal offers; the lawyer check (M12-T4) must be done before any first contact with a roaster (and answers whether first contact by email needs prior consent, UWG section 7; the playbook says first contact by letter, contact form or a personal introduction until then). The research and the review may happen earlier. Source terms: CoffeeDB's terms (updated 2 December 2026, ADR 0067) allow caching for 24 hours, forbid copying the catalogue, and free use is non-commercial; a one-off list of a country's roasters for business outreach may not be covered, so M13-T2 asks first. No secrets in the repository: the CoffeeDB key is read from the environment at run time and never printed or written.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M13-T1 | the ADR and the source question |
| alone (human) | M13-T2 | CoffeeDB's answer or the fallback source |
| tooling | M13-T3, T4 | the list script and the list check |
| docs | M13-T5, T6 | the playbook and the proposal template |
| alone (human) | M13-T7 | the owner triggers the research run and reviews the list |

### M13-T1 ADR: the roaster outreach research mechanism
- status: todo
- owner: planner (ADR 0080 at planning time)
- batch: alone (design)
- depends: M12-T1
- implements: owner request of 2026-12-07; ADR 0067 (CoffeeDB terms), ADR 0061; CLAUDE.md invariants 6, 7, 8
- acceptance:
  - The ADR records: the purpose (find German roasters for the coupon-code deal of M12 and the first-raters idea); the data (business data only; the columns of M13-T3; no personal data; a status column); where it lives (a private folder outside the repo, default `~/Documents/cupmark-outreach/`, never committed, never in an issue, a chat or a pull request; the repo check of M13-T4); the sources in order: (1) the CoffeeDB roasters API if CoffeeDB's written answer allows a one-off business use, (2) our own catalogue's roaster list (M8, curated entries), (3) the owner's own list, (4) public pages found by an agent with web search under the playbook; what the agent may do (read public pages, fill columns, never send, never sign up, never fill a contact form, never create an account); what is never done (scraping behind a login, buying lists, emailing, phoning); retention (the file is kept while outreach runs and deleted when it ends; a roaster who says no is marked and not contacted again); and that GDPR applies to any personal data that slips in, so the check rejects it.
  - It lists the owner's open points (M13-T2, M13-T7) with the lead's recommendation.

### M13-T2 Human: CoffeeDB permission for a one-off research read, or the fallback
- status: blocked (owner action; may be answered in issue #242)
- owner: human
- batch: alone (human)
- depends: M13-T1
- needs: human. One question to CoffeeDB (in the existing written exchange, issue #242): may we make a one-off read of the German roasters' public list (name, city, shop url) for the owner's own business outreach and keep it in a private file for the length of that outreach? Without a yes, M13-T3 runs only on source (2) and (3) of the ADR and the agent's research fills the rest; the owner may also say to drop CoffeeDB as a source.
- acceptance:
  - The answer is in the issue and the ADR gets an addendum; M13-T3's default source follows the answer.

### M13-T3 Tool: `scripts/outreach/list-roasters.mjs`
- status: todo
- owner: infra-engineer
- batch: tooling
- depends: M13-T1, M13-T2 (the default source follows the answer)
- implements: ADR from M13-T1; ADR 0067 (the API facts: `GET /v1/roasters`, `country`, `limit` at most 200, `offset` at most 10000, `fields`, the key as a header)
- acceptance:
  - A read-only Node script (no dependency beyond Node's `fetch`, no SDK, no secret in the repo) that lists German roasters (`country=de`) page by page into a CSV outside the repo (`--out`, default `~/Documents/cupmark-outreach/roasters-de.csv`; it refuses an output path inside the repository, tested) with the columns `name`, `city`, `shop_url`, `has_affiliate_page` (empty: filled by the agent), `on_awin_or_network` (empty), `size_hint`, `specialty_focus`, `contact_page_url` (empty unless the source holds a public contact page; business contact only), `source` and `status` (`new`, `researched`, `approved_to_contact`, `contacted`, `declined`, `skip`). Only `GET` is possible (a test: the fetch wrapper throws for any other method); the key comes from the environment (`COFFEEDB_API_KEY`) and is never printed or written; with no key the script says what is missing and exits cleanly.
  - It respects the source's terms in code: it asks only for the fields it needs, pages at the documented limits, backs off on 429 using `Retry-After`, makes at most a stated number of calls per run and stops, keeps no response cache beyond 24 hours (raw pages in a temporary folder that is deleted at the end), a `--dry-run` prints the number of calls and writes nothing.
  - Re-running merges by shop url and never overwrites a row's `status` or the columns the agent or the owner filled (test with a half-filled file); a run summary prints counts only.
  - Node tests with fixture pages (no network): paging, the merge, the dry run, the refused path, GET only, no key. `scripts/outreach/README.md` explains how to run it on the owner's Mac.

### M13-T4 Tool: the outreach list check and the repository guard
- status: todo
- owner: infra-engineer
- batch: tooling
- depends: M13-T3
- implements: ADR from M13-T1
- acceptance:
  - `scripts/outreach/check-list.mjs <file>` validates a private list: the column names are exactly those of M13-T3, `status` is one of the allowed ids, urls are `https`, and no cell holds an email address, a phone number or a name-like personal field (a `mailto:` or `@` fails); it prints the first failing row number only, never the cell content. Node tests with fixtures.
  - `scripts/check-no-outreach-data.sh` fails if a tracked file under the repository matches `*roasters-de*.csv` or `*outreach*.csv`/`.xlsx`, or if `docs/outreach/` holds any file other than the playbook, the proposal template and a README; `.gitignore` lists the private folder name; the script is called from `scripts/local-check.sh` and CI, with a test that a planted file makes it fail.

### M13-T5 Docs: the research playbook
- status: todo
- owner: planner
- batch: docs
- depends: M13-T1, M12-T1
- implements: ADR from M13-T1; the research report sections A and C
- acceptance:
  - `docs/outreach/playbook.md`: how an agent researches the list on request, in steps: (1) read the private file, never copy its content into the repo, an issue or a pull request; (2) for each `new` row open the roaster's own shop and answer the columns: does the shop have an affiliate or partner page (look for "Partner", "Affiliate", "Partnerprogramm" in the footer), does the roaster appear on Awin, Adtraction, Daisycon or another network (public network pages or the roaster's own affiliate page; never sign up), a size hint (one small shop, a few products or a large range) and a specialty focus from the public site, and the url of the contact page; (3) sources: the roaster's own site, the public network listings, the roastmarket and Awin merchant pages; (4) what to skip: chains and supermarket brands, roasters with no shop, closed shops, anyone who refuses partners, personal pages and private persons; (5) the rules: never email, call, fill in a form, sign up or send anything; never record a person's name, email or phone number, only a business contact page; stop and ask when a page asks for a login; mark uncertain cells `unclear` instead of guessing; (6) the output is the private file only, the status moves to `researched`, and the agent reports counts in chat, no names. A short list of the report's rates as context (marked as estimates). The first contact rule (letter, contact form or personal introduction until the lawyer has answered, M12-T4).

### M13-T6 Docs: the one-page proposal template, German and English
- status: todo
- owner: planner
- batch: docs
- depends: M13-T1, M12-T1
- implements: ADR from M12-T1 (the coupon-code deal); the research report section E
- acceptance:
  - `docs/outreach/proposal-template.md` with a plain one-page proposal in German and in English: who Cupmark is (a free app for rating and logging coffee, no ads, no tracking, offers only if the user switches them on, labelled "Anzeige"/"Ad"); the proposal: a visible coupon code in the app for the roaster's coffees (a percentage the roaster sets), the roaster pays a commission or a flat fee per order that used the code (to be agreed; the template leaves the numbers as fields), no cookie, no tracking link, nothing about the customer reaches Cupmark; the first-raters idea: a QR code on the bag opens the coffee page in the app; the independence promise stated plainly: a commission never changes a rating, an aggregate, a ranking or a search result, the roaster's coffees are rated like every other and nobody is rewarded for rating them; what the roaster does not get: user data, individual ratings (averages only from the community threshold, ADR of M2-T184, currently 3 raters); end date and 14 days' notice; the contact is the owner by business address only. No claim about user numbers; placeholders for the owner's name and address are marked and never filled in the repo.
  - The wording is marked "draft until the lawyer has checked it (M12-T4)".

### M13-T7 Human: trigger the research run and review the list before any contact
- status: blocked (owner action; at a later date, on the owner's request)
- owner: human
- batch: alone (human)
- depends: M13-T3, M13-T4, M13-T5, M13-T6, M12-T4 (for any contact)
- needs: human. When the owner is ready, the owner (1) runs the list script on the Mac (or asks the lead to), (2) asks an agent to follow the playbook on the private file, (3) opens the file and reviews every row: ticks the roasters to approach (`approved_to_contact`), marks the others `skip`, and removes anything that looks personal, (4) decides how and when to make the first contact, after the lawyer's answer and with the signed-off proposal. No sending is automated by anything in the repository; each contact is the owner's own action.
- acceptance:
  - A GitHub issue with the label `human` holds the steps and counts only (no names, no contact data); the private file stays outside the repo; contact starts only after M12-T4 is done.

### M7-T109 Backend: accept the larger pictures real shops serve
- status: in-progress
- note (backend, 2026-12-07): code and review fixes are in; done only after the lead's dev deploy and phone check. Limits are 8 MiB and 9 million pixels; measured, a 9-megapixel decode needs 300 to 500 MB, more than the API function's 256 MB, so a memory guard refuses from the header what would not fit (at 256 MB about 4.5 million pixels for a PNG and 3.5 million for a 4:2:0 JPEG: the reported 1705 x 2557 PNG passes, by 3 %; 2500 x 3000 does not until the function has 512 to 1024 MB, an infra and cost question for the lead; ADR 0072 addendum).
- note (backend, 2026-12-09, follow-up of M7-T109; the lead called it M7-T108, which is the unrelated iOS bag-look task): 27 of 61 dev `getCataloguePicture` calls in 24 h were 503 `image_too_big` (the tile guard at 256 MB; a fetch over the limit logs `fetch_too_large`). Owner decision 2026-12-09: CoffeeDB pictures are accepted at any size; sharp (libvips, LGPL part unmodified and dynamic) is approved for the picture function only. Done in code, not deployed: `GET /catalogue_pictures/{image_id}` is served by its own function `cupmark-<stage>-pictures` (arm64, 1024 MB, 20 s, own role), 50 MiB and 8 s fetch, up to 200 million pixels from the header, tile by sharp (shrink-on-load) and the same encoder and stripper; the API function stays at 256 MB. ADR 0090 (and the ADR 0072 addendum of 2026-12-09), docs/05 and docs/06, `scripts/licence-policy.json` (14 exceptions), `backend/scripts/picture-modules.ts` (the linux-arm64 binaries from the lockfile, integrity checked). Needs the lead's dev deploy; then check on the phone, and in the log `Max Memory Used`, `Duration` p99 and the share of `image_too_big` of `cupmark-dev-pictures`, including a WebP followed by a JPEG in the same warm instance, a progressive 4:4:4 JPEG near the limit (about 100 million pixels), a large 16-bit PNG (time risk) and a CMYK JPEG (acceptance of this note); before prod, check that the reserved concurrency of all functions leaves the account at least 100 unreserved executions (the picture function reserves 10 in prod). Review fix, 2026-12-09: a progressive JPEG costs 2 bytes a pixel for each unit of load (measured 1208 MB for 196 MP at 4:4:4), so `sharpPixelBudget` refuses from the header what does not fit the function's memory: at 1024 MB about 108 million pixels at 4:4:4 and 81 million with four components; every other kind 200 million (ADR 0090). The pull request body must name M7-T109.
- owner: backend-engineer
- depends: M7-T93, M7-T104
- implements: ADR 0072 (addendum); owner, 2026-12-07: a "New today" card had no picture.
- cause (lead, from the dev logs and the source): `getCataloguePicture` answered 503 `image_too_big` for the card's coffee. Its picture (a Shopify PNG, 1705 x 2557 px, 4.7 MB) is over both limits, `MAX_PICTURE_BYTES` 3 MiB (`pictures/fetcher.ts`) and `MAX_PIXELS` 4 million (`pictures/image.ts`). Shop pictures are often this size.
- acceptance:
  - Raise the limits to 8 MiB and 9 million pixels (3000 x 3000); the other guards stay (interlaced PNG refused, type by the first bytes, size read from the header before decoding, https only, 2 redirects, SSRF guard). Check the decode of a 9 MP PNG and JPEG stays inside the function's memory and time (measure in a test, or lower the pixel limit and say why); a note in ADR 0072 (addendum) with the new numbers and the reason.
  - Tests: a 5 MB and a 2500 x 3000 picture now give a tile; one above the new limits is still refused as before; the existing refusal tests follow the new numbers.
  - The lead deploys to dev after review (ADR 0054) and checks the card on the phone.

### M7-T110 iOS: a stored bag of a catalogue coffee looks like its bag
- status: needs-mac-verification (2026-12-10: owner OK for option B; built by M14-T52 on branch `task/m14-t52-owner-build-fixes`, closed with it) (until 2026-12-10: blocked, owner decision needed, see "decision")
- owner: ios-engineer (store change: stands alone in review)
- batch: alone
- depends: M7-T108; the decision below
- implements: the point taken out of M7-T108 on 2026-12-08 (owner, 2026-12-07: "of course i want the bag to look like the bag").
- decision (owner): may the app's store keep the opaque CoffeeDB picture id (`image_id`, a hash of the checked picture address, never the address) of a saved bag, so that the look is made in memory from a fresh server copy each time, with nothing of the picture or the look on disk? It touches ADR 0072 point 4 and the 24-hour rule of CoffeeDB's terms (ADR 0067, ADR 0072 addendum "24 hours stays").
- options:
  - A. Keep the `image_id` with the saved bag (one optional local field, a store schema change; not synced, not exported). At each app start the look is made in memory from `GET /catalogue_pictures/{image_id}` (as the "New today" cards do, `NewTodayLooks`) and dropped with the screen. Open points: the id comes from a CoffeeDB answer, so keeping it longer than 24 hours needs the owner's reading of the terms; and the server's way back from the id lives only 24 hours after the record was read, so an old id can stop working and the bag falls back to the stock bag until the id is renewed.
  - B. Keep nothing new. The app asks the server for the current picture id of the bag's catalogue coffee when the shelf is read (at most once per sign-in and day, held in memory like "New today"), then makes the look in memory. No schema change and no question about the 24 hours, but it needs the bag to carry a reference to its catalogue coffee (to be checked: what the stored bean keeps) and a server answer that names the `image_id` for it (a contract change if no route does today), and it costs one small request per shelf read (pay per use, no fixed fee).
  - C. Leave it: a bag of a catalogue coffee shows the stock bag until the person takes the bag's own photo (M2-T166), which gives a look that is theirs to keep.
- decision (owner, 2026-12-10, relayed by the lead): option B chosen, owner OK 2026-12-10, built by M14-T52, with the extra catalogue reads (small pay-per-request cost). Access of a free account (lead's note of 2026-12-10 said a free account gets a 403 per catalogue bag at start): checked against `contracts/openapi.yaml`, both reads are free (`GET /catalogue_coffees/{id}` says "Free.", `GET /catalogue_pictures/{image_id}` has no 403), so a free account gets the look too and no 403; no skip by entitlement was built, because it would take the look away from free accounts. Should a 403 ever come, the app stops asking for that coffee for the session (`failed`), so it is one request per catalogue bag and session at most.
- note (2026-12-10, ios-engineer): the owner's check of the latest build reported the stock bag on a coffee added from a roaster's list as a defect; M14-T52 builds option B (the stored bean already carries the catalogue reference, and `GET /catalogue_coffees/{id}` already names the `image_id`, so no store or contract change). The lead confirms with the owner; then this task is closed by M14-T52.
- recommendation (builder, 2026-12-08): B if the stored bean already carries the catalogue reference, because nothing of CoffeeDB is kept longer than today and an old id cannot go stale; otherwise A with the id treated as CoffeeDB data (renewed whenever the coffee is read again, and not used once it stops resolving). C stays the behaviour until the decision.
- acceptance (after the decision):
  - A stored bag of a catalogue coffee with a picture shows, on the shelf, on the bag screen and in the backdrop, the look made from that picture (`BagFigure`, same maker as M2-T156); the stock bag while it loads, without a picture, with `pictures-enabled` off, offline and for a poor look.
  - Nothing of the picture or of its look is written to disk (no entry in the shelf look cache, no file); a test proves it. An own photo of the bag still wins over the catalogue picture.
  - No free text; the look is retried after a failed load (as M7-T108); tests for the choice (own photo, catalogue picture, none, failed, retry) and a UI test with the stub API.
  - Mac: the `ios` job and the touched UI tests.

## M14 Design review: flow, density and delight

Source: the designer and HCI review of 2026-12-07 (26 proposals: quick wins Q1 to Q10, next batch N1 to N10, bigger bets B1 to B6; kept in the lead's scratch notes, not in the repo). Every task names its review id in `implements:`. The review read the code and did not see the app running: the look, contrast and feel claims are unchecked, so each app batch ends with the owner's normal phone look (M2-T195 style) and nothing here is judged on looks alone.

**Order chosen:** the review's own ranking (impact for effort: Q1, Q2, Q4, Q3, then N1, N2 with N3, Q5, N4, Q6, N5), with the tasks that share files grouped into batches of six, so one macOS run and one full UI run serve a batch (ADR 0063). The quick wins come first, then the next batch, then the bigger bets. Anything that needs a design ADR or an owner decision has a preceding design task and is `blocked` until it is answered. The repeat-brew path (Add Brew, Save, last rating, Save = 4 taps today) must never get longer: every task that touches it says its count, and a UI test asserts it. No task here adds typed text (invariant 1), a third-party SDK, a fixed-fee resource or a new store schema, except where a design task asks the owner first (B3, B5). Planned elsewhere and only referenced, not duplicated: the radar diagram (M2-T181, T182), tutorials (M10), dial-in card (M12-T22), coffee year (M12-T24), share images (M12-T25), freshness reminders (M12-T26), widget (M12-T27, T28), machine wheels (M9-T6). The 3-rater threshold is the ADR of M2-T184; wherever a task here says "community threshold" it means that number, never a literal.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (design) | M14-T1 | one ADR with the addenda for Q1, Q4, Q5, Q6, Q7, Q9 |
| ios-design-1 (brew path and home pill) | M14-T2 to T7 | Q1, Q4, Q2, Q3, Q5, Q8; one full UI run |
| ios-design-2 (home entry, wording) | M14-T9 to T13, M14-T16, M7-T111 | Q10, Q6, Q7, N9, N7, N6 and the "New today" picture; seven tasks by the owner's decision of 2026-12-08 (more than the six of ADR 0063; this batch only, the limit stays six); M14-T8 went out with ios-bag-3 (#430); smoke set (ADR 0075) |
| alone (design) | M14-T14 | N5 rating in two layers (ADR) |
| ios-design-3 (brew form and rating) | M14-T15, T17, T18 | N4, N1, N5; M14-T16 (N6) moved to ios-design-2; one full UI run |
| alone (design, decided) | M14-T19 | N2 with N3 (home diet); unblocked 2026-12-07 |
| ios-design-4 (home structure, onboarding, settings) | M14-T20 to T22 | N2 with N3, N8, N10; T20 alone in its pull request if it grows past the soft goal; T21 and T22 unblocked 2026-12-07, T20 waits for T19 |
| alone | M14-T23 | B1 "Same again" |
| alone (design, decided), then charts | M14-T24, T25 | B6; T24 unblocked 2026-12-07 (weekly and bag charts free, coffee year paid) |
| alone | M14-T26 | B4 Live Activity |
| alone (design, decided), then iOS | M14-T27, T28 | B2 bottom bar; yes (owner, 2026-12-07); T27 only after M14-T20 has been seen on the phone |
| dropped | M14-T29 | B3 quick rating: no for now (owner, 2026-12-07); revisit with more community data |
| dropped | M14-T30, T31 | B5 typed local filter: no for now (owner, 2026-12-07) |
| next app batch after ios-design-3 | M14-T32 | B5 without typed text: A to Z index rail and recents in the roaster and coffee lists |
| alone (design), then iOS | M14-T39, T40 | owner feedback of 2026-12-09 on the title screen: one column, one radius, four kinds of element (`docs/design/home-element-system.md`); T40 before M14-T28 |
| alone (design), then iOS | M14-T41, T42, T43, T44 | owner feedback of 2026-12-09 on the iconography: seven icon families, one tint each (`docs/design/icon-system.md`). Order: T42 after M14-T40 (same rows); T43 part 1 (draw, preview sheet) may run beside T42 (no Swift or asset); T44 the owner approves the sheet; T43 part 2 (replace the assets) after T44 and T42 |

**Order after the owner's answers (2026-12-07):** ios-design-1, ios-design-2, M14-T14, ios-design-3 (M14-T15 to T18), then M14-T32 (next app batch), M14-T19 (design), ios-design-4 (M14-T20 to T22), M14-T23, M14-T24 then T25, M14-T26, and M14-T27 then T28 (T27 after M14-T20 is seen on the phone; the ADR settles what the home keeps once the bar exists, and both restructure navigation, so never in the same batch). M14-T21 and T22 can run once ios-design-3 is merged and M14-T10 is done (T22 also needs T20).

Owner decisions in this milestone (the lead opened one GitHub issue with the label `human`, "M14 design decisions"): all answered on 2026-12-07: M14-T19 yes (home order), M14-T22 yes (Settings headings), M14-T21 yes (consent page layout; only the lawyer-checklist entry stays `needs: human`, not a blocker), M14-T24 decided (weekly and bag charts free, coffee year paid), M14-T27 yes (bottom bar, after M14-T20), M14-T29 no for now (dropped), M14-T30 no for now (dropped, replaced by M14-T32). The lead ticks and closes the issue.

## Quick wins, batch ios-design-1: the brew path and the home pill

## Quick wins, batch ios-design-2: home entry and wording

## Next batch, rating and brew-form inputs

### M14-T17 iOS: a result moment after a rating
- status: in-progress (built on the Mac, waits for the reviewer)
- note for the reviewer: RatingResult.swift holds the numbers, the 5 s close and the card; the community line shows only when the rating screen already has numbers, no new request. Tests: RatingResultTests (5), RatingResultUITests (2); BrewPathUITests and RatingStableLayoutUITests passed unchanged. Repeat path stays 4 taps, the card closes by itself.
- owner: ios-engineer
- batch: the app batch after ios-nearby (with M14-T21 and M2-T174; the limit stays six; moved 2026-12-08, M7-T121 to T125 go first)
- depends: M14-T5
- implements: review N1; M12-T22 (the dial-in card will use the same view, not built here); CLAUDE.md invariant 4 (community numbers only from the server rules)
- taps: the repeat path stays 4: the card never needs a tap, it closes by itself after 5 seconds or by a swipe or a tap anywhere; with VoiceOver on it does not time out and has one "Done" button.
- acceptance:
  - After Save of a rating, a short card replaces the instant close: the overall score, "above/below your average for this bag by 0.4" (own numbers, on the phone), "brew number N of this bag", the community line only when the entitled community answer is already in memory on that screen (no new request, nothing stored, below the community threshold nothing is shown), and a "Done" button; no paywall, no offer, no ad on this card (logging flow).
  - Tests: the text model (first brew of a bag, above, below, equal, no history), the auto-close timer with a fake clock, Reduce Motion path, VoiceOver path; a UI test saves and lands on the home screen with no extra tap required.
  - Mac: one UI run for the batch (smoke set, ADR 0075).

## Next batch, home structure, onboarding and settings

### M14-T21 iOS: onboarding on one page and a short consent page
- status: in-progress (built on the Mac, waits for the reviewer)
- note for the reviewer: Two screens (intro and layered consent), full consent text unchanged behind info-onboarding-consent, agree control and stored profile unchanged; taps 3 to 2. OnboardingTests, OnboardingUITests (1), the onboarding audit and PaywallUITests pass. A lawyer-checklist entry was added (needs a human issue or a line in #37). The full text still says 5 people: that is M2-T186.
- owner: ios-engineer
- batch: ios-design-4 (2026-12-08: goes in the app batch after ios-nearby)
- depends: M14-T10
- implements: review N8; `Onboarding/OnboardingScreen.swift`; `docs/design/privacy-lawyer-checklist.md`
- taps: onboarding 3 (Next, Next, Get Started) before, 2 after (Get started, then the consent page's Continue), plus the consent switch if the person wants it; first launch to first rated brew about 23 before, 21 after together with M14-T8.
- decided (owner, 2026-12-07): yes, the consent page is three short lines with icons and the full text one tap away.
- needs: human (only the lawyer-checklist entry, not a blocker; the owner's layout decision is made): the consent page is shown in a new layout (three icon bullets: what is shared, who sees it, what never leaves) with the full current text one tap away behind an (i); the meaning of the words does not change and consent stays off by default. A new entry in `docs/design/privacy-lawyer-checklist.md` records the layout change; the lead opens a `human` issue; the owner decides whether to ship it before the answer.
- acceptance:
  - Page one: three icon lines (log, private, offline) and "Get started"; page two: the consent page as above; the existing consent states and the Settings switch behave as before; strings en and de; the full old text is reachable.
  - Tests: the page flow, consent off by default, consent on stores what it stored before; a UI test of the two-tap path; the audit tests pass.

## Bigger bets

### M14-T23 iOS: "Same again" saves the usual brew in one tap
- status: todo
- owner: ios-engineer
- batch: alone (new code path with App Intents, not batched)
- depends: M14-T2, M14-T3, M14-T7
- implements: review B1; docs/03 "under 30 seconds"; ADR 0028; the Lock Screen control and the widget button are left to M12-T27 and M12-T28 (not duplicated)
- taps: usual brew: Add Brew, Save, last rating, Save (4) before; "Same again", last rating, Save (3) after, and 1 tap when the person chooses "Later" on the rating; with the App Shortcut 0 taps to start. Add Brew keeps its 4-tap path unchanged.
- acceptance:
  - A visible second button next to Add Brew ("Same again", shown only when the target bag has an earlier brew; a visible control, not a long press, because hidden gestures are a finding) saves a brew with the last brew's numbers and the current time through the existing save path and opens the rating; "Later" keeps the brew, the rating screen still can delete it. A VoiceOver action does the same.
  - An App Shortcut "Log my usual" (App Intents in the app target, on-device, no network, no third-party code, no new entitlement) runs the same code; the phrase and title are strings en and de; the shortcut does nothing and says so when there is no earlier brew.
  - Tests: the pure "usual brew" builder (bag with and without a brew, finished bag, second call within a minute makes a second brew only after a second tap), the stored brew equals the last numbers, the intent calls the same function; UI test of 3 taps and of "Later"; no store schema change (if one is needed, stop and split).

### M14-T24 ADR: trends and charts, what stays free
- status: todo
- owner: planner (the lead writes it under ADR 0014)
- batch: alone (design)
- depends: M12-T17 (the ADR that splits free and paid personal features)
- implements: review B6; M12-T24 (paid coffee year and trends); docs/03 tiers
- decided (owner, 2026-12-07): the weekly brews chart and the per-bag chart (days since roast against overall) are FREE; the full coffee-year overview is PAID. The ADR still records it, and says where method comparison sits (inside the paid coffee year, as the lead proposed, unless the ADR finds a reason otherwise).
- acceptance:
  - The ADR records the split above, uses Apple's Swift Charts (a system framework, not a third-party SDK), keeps "statistics, export and sync stay free" as M12-T17 states it, and says that nothing free today moves behind the paywall.

### M14-T25 iOS: charts for the personal log
- status: blocked (waits for M14-T24, which is todo; the split is decided: weekly brews and bag chart free, coffee-year overview paid)
- owner: ios-engineer
- batch: alone
- depends: M14-T24, M14-T20, M2-T182
- implements: review B6; the ADR of M14-T24; the geometry and constant style of M2-T181
- taps: Statistics stays 1 tap from the home screen (M14-T20).
- acceptance:
  - The charts the ADR lists, in the Statistics screen, built from the local store only (pure series models: weekly brews, overall against days since roast for one bag, per-method averages); a locked chart shows the existing paywall entry only where the ADR says paid; every chart has an accessibility chart description and a data table fallback; Reduce Motion respected; no community number appears.
  - Tests: the series models with fixtures (empty, one point, many, a bag with no roast date), the free and paid visibility, a UI test per chart, the audit test.

### M14-T26 iOS: the brew timer as a Live Activity
- status: todo
- owner: ios-engineer (Opus, the project target changes)
- batch: alone
- depends: M12-T28 (the widget extension target), M12-T27 (the App Group, human)
- implements: review B4; invariant 5 and 7 (local only, no push server, no SDK)
- taps: timer start and stop unchanged (1 each).
- acceptance:
  - The running brew timer shows on the Lock Screen and in the Dynamic Island with the elapsed time and the method name; started and ended by the app (ActivityKit, local updates only, no push tokens, no server); no bag name or own name on it (a lock screen is visible to others, ADR of M12-T17 (h)); it ends when the timer stops, the app is killed or after the maximum timer length; with Live Activities switched off in the system the timer works as today.
  - Tests: the activity content model, start and end on timer events with a fake activity client, no own-name field in the model; Mac: the `ios` job; the device look is part of the owner's phone check. needs: human only if M12-T27 is not done (the extension target and its identifier are the owner's).

### M14-T27 ADR: a bottom bar with Shelf, Explore and Me
- status: todo
- owner: planner (the lead writes it under ADR 0014)
- batch: alone (design); written only after M14-T20 (the shorter home) has been seen on the phone, because both restructure navigation
- depends: M14-T20, M14-T22
- implements: review B2; ADR 0070 (replaced in part), the no-tab-bar choice of the shelf design
- decided (owner, 2026-12-07): yes, the owner wants a bottom bar with Shelf, Explore and Me (statistics, year and export), the shelf staying the first and branded screen. The lead's plan: build it after M14-T20 has been seen on the phone.
- acceptance:
  - The ADR records the yes, what lives in each place, how Add Brew and the scanner stay one tap from the shelf, the deep links and widget entries, and the tap counts.
  - The ADR settles how the bar interacts with the new home of M14-T19 and M14-T20: what the home screen keeps once the bar exists (for example whether the Explore card and "Your week" stay on the shelf or move to Explore and Me), so no destination is lost and nothing is shown twice without reason.

### M14-T28 iOS: bottom bar with three places
- status: blocked (waits for M14-T27, which is todo; becomes todo when that ADR is merged)
- owner: ios-engineer
- batch: alone (a navigation change touching every screen's tests)
- depends: M14-T27
- implements: review B2; the ADR of M14-T27
- taps: statistics 1, rankings 1, repeat brew 4: all unchanged.
- acceptance:
  - The bar and the three places as the ADR says; the shelf stays first and branded; every screen reachable before is reachable after (a test walks the old destinations); the repeat path is not longer; Reduce Motion, large text and small phone tests pass; UI tests follow, not weakened; one UI run (smoke set, ADR 0075).

### M14-T29 ADR: saving a rating with Overall alone
- status: dropped (owner, 2026-12-07; revisit when there is more community data)
- owner: planner (the lead writes it under ADR 0014; contract-keeper reads it before the follow-up)
- batch: alone (design)
- depends: M14-T18
- implements: review B3; docs/04 F3; ADR 0035; `contracts/` and aggregates (changes only after the owner says yes)
- needs: owner decision. One question: may a rating be saved with Overall alone (the other seven criteria optional), which changes the data model, the per-criterion rater counts in aggregates and the plausibility rules? (The lead recommends no for now; M14-T18 already cuts a repeat rating to 4 taps.)
- acceptance:
  - The ADR records the answer and the effects (contract fields optional, per-criterion counts against the community threshold, the straight-lining rule, export, deletion); for a yes it lists the follow-up tasks in contract-keeper, backend-engineer, ios-engineer order and the planner writes them then with `/plan-milestone`; for a no it is closed. No code in this task.

### M14-T30 ADR: a local filter in long lists (fourth typed-text exception)
- status: dropped (owner, 2026-12-07: no for now, no fourth typed-text exception; invariant 1 stays as it is. M14-T32 is the replacement)
- owner: planner (the lead writes it under ADR 0014)
- batch: alone (design)
- depends: M14-T20
- implements: review B5; CLAUDE.md invariant 1 (ADR 0043, 0044, 0058 are the precedent)
- needs: owner decision. One question: may one filter field exist in the roaster, coffee and country lists that narrows the list on the phone only, never stored, sent, logged or exported, as a fourth exception to the no-typed-text rule? (The lead recommends no for now: an alphabetical index and recents, which need no typed text, come first; see the proposed additions.)
- acceptance:
  - The ADR records the answer; for a yes it lists the directory (`ios/Cupmark/ListFilter/`), the rules (not stored, sent, logged, exported or restored; length limit; cleared on leaving) and the exact one-sentence edit the owner approves for CLAUDE.md invariant 1 (the lead makes it, not an agent); for a no it is closed and M14-T31 is dropped.

### M14-T31 iOS: the local list filter
- status: dropped (owner, 2026-12-07: M14-T30 answered no for now; M14-T32 is the replacement)
- owner: ios-engineer
- batch: alone
- depends: M14-T30
- implements: review B5; the ADR of M14-T30
- taps: finding a roaster in a long list: scroll before, a few keystrokes after; the add path counts are unchanged.
- acceptance:
  - A filter field in the lists the ADR names, in `ios/Cupmark/ListFilter/` only; the text exists only in view state; autocorrect, suggestions and dictation settings as the ADR says; no logging, no analytics, no state restoration, not read by anything but the filter function; `scripts/check-no-free-text.sh` is changed to allow exactly that directory and a test shows it still fails for any other typed field.
  - Tests: the pure filter function (case, diacritics, empty, no match), the clear on leaving, a UI test; the string audit passes.

### M14-T32 iOS: an A to Z index rail and recents in the roaster and coffee lists (no typed text)
- status: split (2026-12-14): M14-T32a (the A to Z rail on the roaster and coffee lists, coffee recents from the stored beans' `catalogueCoffeeID`, no schema change) needs-mac-verification; M14-T32b (roaster recents, with the store change, on its own) todo
- owner: ios-engineer
- batch: the next app batch after ios-design-3 (own batch, or with the tasks that touch the same lists)
- depends: M14-T18 (end of ios-design-3)
- implements: review B5 without typed text (owner, 2026-12-07: M14-T30 and M14-T31 dropped); the proposed addition named in M14-T30; invariant 1 unchanged
- taps: finding a roaster in a long list: a tap on a rail letter (1) instead of a long scroll; a recent roaster or coffee is 0 extra taps (visible at the top of the list); the add path counts are unchanged.
- acceptance:
  - The roaster list and the coffee list show a vertical A to Z index rail (letters from the names already in the list, `#` for the rest, sections only for letters that exist); a tap or drag on a letter jumps to its section; the rail is hidden when the list is short (a constant, not a literal in the view); VoiceOver reaches the sections by the rotor and the rail has an accessibility label from the strings en and de.
  - A "Recent" section at the top of each list shows the roasters and coffees the person last opened or used for a bag (at most a constant number, newest first), built from ids already in the local store (no new store schema; if one is needed, stop and split); empty until there is a first use, then the section does not show; recents are never sent, logged or exported beyond what the store already does.
  - No typed text anywhere: no text field, search bar or `searchable` in these lists; `scripts/check-no-free-text.sh` passes unchanged.
  - Tests: the pure sectioning function (letters, diacritics and case folding, umlauts, digits to `#`, empty, one item), the recents function (order, cap, duplicates, ids no longer in the vocabulary dropped), a UI test of the letter jump and of a recent entry, the string audit and the accessibility audit.
- M14-T32a: needs-mac-verification (2026-12-14, ios-engineer: built in batch ios-polish-2; unit tests `CataloguePickSectionsTests` (letters, diacritics, umlauts, digits to `#`, empty, one item, the rail's threshold, recents order, cap, drops, the store's recent coffees), UI tests `RateAndRailUITests` (rail jump, no rail on a short list, a recent coffee); the rail shows from 20 items and two letters (`CataloguePickSections.minimumItemsForIndex`), a short list stays plain; recents show at most 3 coffees of the roaster's list, newest bag first; the roaster list has no recents, that is M14-T32b. Taps: a far roaster is Browse roasters (1), a country (2), a rail letter (3), the roaster (4; review fixes 2026-12-14: an accessibility audit test of the long roaster list (`testTheLongRoasterListPassesTheAudit`, report-only like the others, the small rail letters are listed as a known hit-region case with the reason in the test) and a gating test that the rail is drawn at the default size and absent at an accessibility size; a drag along the rail jumps to the letter under the finger; recents ignore bags waiting to be deleted and beans with no live bag. Builder remark: in a UI test that saved a bag from the pick flow and reopened it from Home, the Add a bag tile was not hittable after the save; the lead checks this on origin/main)
- M14-T32b: todo (roaster recents: the store keeps no roaster, so it needs a new stored field; a store change stays on its own, CLAUDE.md)
- note (2026-12-09, ios-engineer): STOPPED, nothing built, left todo: the "Recent" section for roasters needs a new local field. The store keeps a bean's `catalogueCoffeeID`, name and link, but not the roaster (`StoredValues`: "`roaster` is not stored: it is held for the session only"), and nothing records which roaster or coffee a person opened. So roaster recents cannot be built from ids already in the store; they need a new stored field or table (a schema change), which this task forbids. Suggested split for the lead: (a) the A to Z rail on the roaster list (`RoasterListScreen`) and the coffee list (`CatalogueCoffeeListScreen`), reusing `PickListSections.indexLetter` and the country list's `CataloguePickIndex`, plus coffee recents from the stored beans' `catalogueCoffeeID` (newest first, only coffees the list offers), no schema change; (b) roaster recents with the store change on its own (CLAUDE.md: a store change keeps a task on its own).
### M14-T40 iOS: the title screen in one column with four kinds of element
- status: needs-mac-verification (built 2026-12-09 on branch `task/m14-t40-title-column`; results in the pull request) (the optional head "Your collection" is decided: yes, owner 2026-12-09)
- owner: ios-engineer
- batch: alone, or with M14-T38 (same files; T38 first)
- depends: M14-T39, M14-T20
- implements: `docs/design/home-element-system.md`; ADR 0089 addendum of 2026-12-09
- acceptance:
  - Tokens: an enum `HomeColumn` holds `inset` 16, `contentPadding` 16, `cornerRadius` 16, `itemGap` 8, `blockGap` 24, `tileGap` 8 and the row's least height 52 (`@ScaledMetric(relativeTo: .body)` where it is used). The list's own side margin is 0 on the title screen; the rows place themselves. `ThemeSectionHeader` takes a corner radius (default unchanged, so no other screen changes).
  - One view `HomeNavigationRow` draws every row that opens a screen: sync issues and bags to check (with their count), "Rankings and community numbers", "Your Brew Shots", "All bags"; "Your week" and "More Artisans" with the globe use the same plate, edges, radius and chevron (the 80 to 20 split and `ExploreRowParts` stay). `.headline` title, `ThemeRowIcon`, amber chevron, the whole row one target, label = visible title, no `.isLink`.
  - Heads, rows, state cards, the tile row and the pills are as wide as the column; the three Highlight cards fill it; the nearby strips and the community shelf start on the column and scroll to the screen's edge on both sides. Every plate, card and tile on the screen has the one radius; only the title pills are capsules and the gear a circle.
  - Nothing else changes: order of the blocks (ADR 0089), first-run screen, destinations, identifiers (`shelf-title`, `shelf-settings`, `shelf-sync-issues`, `shelf-pending-beans`, `trial-banner*`, `home-add-brew`, `home-cup-shot`, `home-your-week-header`, `home-your-week`, `nearby-*`, `home-explore-near`, `home-explore-browse`, `home-new-today-header`, `home-new-today-card`, `home-community-header`, `home-community-bag`, `home-explore-community`, `shelf-photo-gallery`, `shelf-all-bags`), strings (except the optional head below), store, sync, contract.
  - The head (owner said yes, 2026-12-09): a head "Your collection" / "Deine Sammlung" (`home-collection-header`) over "Your Brew Shots" and "All bags"; one new string in the catalogue, en and de.
  - Largest text and smallest phone as in the spec: at accessibility sizes a row's title wraps without a limit, the row with the globe becomes two rows, tiles and pills stack; on 375 by 667 nothing is cut and nothing but a strip scrolls sideways.
  - Unit test `HomeColumnTests`: the token values; three tiles fill the column exactly at 288, 343 and 398 pt.
  - Script test (`scripts/ios-scripts.test.mjs`): in the title screen's files `marbleRow(horizontal:` is called only with `HomeColumn.inset` or `0`, `themeCard(cornerRadius:` and `marblePlate(cornerRadius:` only with `HomeColumn.cornerRadius` (the gear's circle is the one named exception), and the title screen's rows use no `.cardRow()` or `.surfaceRow()`.
  - UI test (frames against the window, 0.5 pt tolerance; in English, and once in German on the small phone): every head (`home-your-week-header`, `nearby-roasters-header`, `home-new-today-header`, `home-community-header`), every row (`home-your-week`, the plate around `home-explore-near` and `home-explore-browse`, `home-explore-community`, `shelf-photo-gallery`, `shelf-all-bags`) and Add Brew alone start 16 pt from the window's left edge and end 16 pt from its right edge; rows with a one-line title are equally high and at least 44 pt; the heads are equally high; the first `home-new-today-card` starts and the last ends on the column; the first `nearby-tile` starts on the column at rest and, after a swipe, a tile's frame reaches past the column to the window's edge. A head's accessibility frame is its plate. `HomeScreenUITests`, `SmallPhoneLayoutUITests`, `DenseListsUITests`, `NearbyUITests`, `NewTodayUITests`, `CommunityShelfUITests` and `AccessibilityAuditTests` pass without weakening what they prove.
  - Docs in the same pull request: `docs/design/title-screen-look.md` (layers 4.1 to 6 and the token table) and `ios/README.md` ("Title screen") describe the new rows; `docs/04-specification.md` only if point 5 (the new head) is built.
  - Mac: unit tests, the changed UI classes and the smoke set (ADR 0075). Then the owner's phone check: the lead opens a GitHub issue with the label `human` (edges line up; heads do not look like buttons; the rows that open a screen look alike; the strips run to the screen's edge; one look at the largest text size).

### M14-T42 iOS: one icon view, seven families, one tint each (no new art)
- status: needs-mac-verification (built 2026-12-09 on branch `task/m14-t42-icons-gaps`, batched with M14-T45; unit tests, the UI tests of the changed screens and the checks ran on the Mac, see the pull request; waits for the reviewer, then the owner's phone check in a `human` issue. For the lead: the licence note of `ios/README.md` was written for rows, so the nearby strip's coffeeDB tile and the roaster page header keep the roaster drum and an Apple Maps place keeps the bean until `CatalogueRowSource.markCoversStripTilesAndPageHeader` is turned on)
- owner: ios-engineer
- batch: alone, after M14-T40 (it touches the same rows: `HomeNavigationRow` takes `ThemeIcon(..., family: .row)`)
- depends: M14-T41, M14-T40
- implements: `docs/design/icon-system.md` sections 2, 3, 5 and 8; ADR 0032 addendum of 2026-12-09
- acceptance:
  - `ios/Cupmark/Theme/ThemeIcon.swift`: `ThemeIcon(_ source: ThemeIcon.Source, family: ThemeIcon.Family)` with sources `.art(Theme.Icon)` and `.system(String)` and families `row`, `inline(Font.TextStyle)`, `control`, `plate(PlateSize)`, `hero`, `source(CatalogueRowSource)` and `brand`; each family sets tint, size (`@ScaledMetric` relative to its text style) and cap as the design doc's table; the row family draws 24 pt in a 28 pt slot; `Theme.Icon` is an enum of the `Icon*` assets. `ThemeRowIcon`, `ThemeGlyph`, `ThemeBeanBadge`, the disc of `ThemeBeanFormHeader`, `ThemeMessageCard`'s picture, the icons of `TitlePillLabel` and `ThemePillLabel`, `CatalogueSourceMark` and `CatalogueRowSourceMark` draw through it (or are replaced by it).
  - Assets: every `Icon*.imageset` has `"template-rendering-intent": "template"`; `IconAppBean` is renamed `BrandAppBean` and `LogoCoffeeDBMarkWhite` `BrandCoffeeDBMarkWhite` (the coffeeDB PNG byte for byte unchanged), both `original`; `IconBeanAmber` and `IconBeanCream` become `IconBean`, `IconStatistics` and `IconStatisticsCream` become `IconStatistics`, `IconScan` and `IconScanDark` become `IconScan` (the dead copies deleted); `Theme.Art.sizes`, `ThemeArtTests` and the image list of `scripts/ios-scripts.test.mjs` follow.
  - New colour set `Amber` (light `#94560F`, dark `#E8942A`) as `Theme.amber`; the rating beans are `IconBean` templates in it, the empty bean `TextSecondary` at 35 %.
  - Retints and replacements of the design doc's section 3: the gear and every header disc and badge cream (plate family); "Your Brew Shots", "All bags", the globe, the sync-issues row and every Settings row in the row family (caramel, one slot); every Settings row has an icon; the scan tiles use `IconScan` in the row family; message card SF heroes in the 40 pt hero frame; `cup.and.saucer` replaced by `IconCupShot`; one source tile (42 pt) on the nearby strip, the roaster page header, "More Artisans" and the pick lists; the one-meaning table applied (drum for More Artisans and Apple places, `arrow.clockwise` for repeat and retry, `bubble.left` for feedback, `IconAddBrew` for brew methods, `sparkle` for what's new, `text.book.closed` for sources). Before the coffeeDB mark is used on the nearby strip and the roaster page header, the lead confirms that the licence note in `ios/README.md` covers those places; if it does not, those two keep the drum and Apple places keep the bean.
  - Accessibility: every family icon is decorative; the gear and the globe keep their labels and get `.accessibilityShowsLargeContentViewer`; brand marks `accessibilityIgnoresInvertColors()`; no accessibility label, identifier or string changes, and no new string.
  - Script test (`scripts/ios-scripts.test.mjs`), each shown failing on a fixture: (a) outside `Theme/ThemeIcon.swift` and `Theme/ThemeArt.swift` no Swift file draws an `Icon*` or `Brand*` asset itself (`Image(` / `Image(decorative:` with `Theme.Art.icon`, `Theme.Icon`, or an `"Icon` / `"Brand` literal); (b) no `ThemeIcon(` expression carries its own `.foregroundStyle(` or `.frame(`; (c) every `Icon*.imageset/Contents.json` has the template intent and every `Brand*` set the original intent, and the test's brand list equals the `Brand*` sets on disk; (d) no image set name matches `^Icon.*(Amber|Cream|Dark|White)`; (e) in the title screen's files and `Settings/`, `Image(systemName:` appears only for chevrons.
  - `scripts/check-ios-colours.mjs`: an `ICON_FAMILIES` list (family, tint, ground) checked at 4.5:1 in both appearances, and a test that fails when `ThemeIcon.swift` declares a family with no entry; new pairings `Amber` on `Surface` and on `FormBackground`; the cream plate glyph on opaque `Espresso` and on the marble plate (worst pixel) under their new labels; the amber disc and badge pairings removed; `ThemeColourTests` mirrors it. The system red delete icons stay the documented 3:1 exception.
  - Unit test `ThemeIconTests`: each family's base size, text style, cap and tint token; the row slot is 28 at the default size.
  - Docs in the same pull request: `docs/design/title-screen-look.md` (the icon rows of its tables and "The function icons" point to `icon-system.md`), `ios/README.md` (asset names).
  - Mac: unit tests, the UI tests of the changed screens (`HomeScreenUITests`, `FirstRunHomeUITests`, `NearbyUITests`, `DenseListsUITests`, `AccessibilityAuditTests` and the UI test class that covers Settings) and the smoke set (ADR 0075). Then the owner's phone check: the lead opens a GitHub issue with the label `human` (title screen and Settings: every row icon the same colour and size, titles line up; no amber icon left except the rating beans and the Add Brew pill; gear and header discs cream; one size of source tile on the nearby strip; one look at the largest text size and with Bold Text).

### M14-T43 Art and iOS: our own icon set, redrawn in one style (option A)
- status: needs-mac-verification (part 1 merged on main. Part 2 built 2026-12-10 on branch `task/m14-t43-icon-assets`: the 29 `Icon*.imageset` hold their approved SVG, template, vector data preserved, single scale, no PNG; `Theme.Art.sizes` and `ThemeArtTests` check each icon loads as a template; script test shown failing on fixtures; docs point to `art/icons/`. Waits for the reviewer, the full UI suite before the build, and the owner's phone check)
- owner: ios-engineer (the drawing by an Opus design agent, never Fable; the asset replacement by ios-engineer)
- batch: alone. Part 1 (drawing and preview: `art/icons/`, `docs/design/` and one script test; no Swift or asset) may run beside M14-T42. Part 2 (assets) is its own pull request after M14-T44 is done and M14-T42 is merged.
- depends: M14-T41; part 2 also M14-T42 and M14-T44
- follow-up: after the owner's phone check, delete `art/icons/reference/old/` and the old PNG scripts in `scripts/art/` (`icons.py`, `icons80.py`, `sheet80.py`, `style80.py`) and freeze the preview sheet
- implements: `docs/design/icon-system.md` section 2 ("One meaning per icon", "Format", "Grid") and section 6; ADR 0032 addendum of 2026-12-09, point 6
- acceptance:
  - Part 1, drawing:
    - Every `Icon*` concept of the one-meaning table (about 30, one drawing per row; `IconBean`, `IconStatistics` and `IconScan` once each) is drawn as SVG on the grid: `viewBox="0 0 24 24"`, 2 pt clear, 1.5 pt stroke, round caps and joins, 1.5 pt corner radius, one optical size, outline style, fills only for `IconStarFill`, `IconBookmarkFill`, play, stop and the rating bean, one colour (black), no gradient, opacity, raster or text, strokes outlined to fills in the exported file.
    - The six coffee concepts come first (bean, roaster drum, Add Brew, Brew Shot, scan, gallery).
    - Today's PNGs are a reference for meaning only (not traced). Brand marks (`BrandAppBean`, `BrandCoffeeDBMarkWhite`) are not redrawn.
    - The sources are committed under `art/icons/` with a short README on the grid and how to export.
  - Part 1, preview: `docs/design/icon-set-preview.html` (self-contained, SVGs inline) and a PNG render of it in `docs/design/`. It shows every new icon:
    - at 16, 24 and 32 pt;
    - in each family's tint on its ground, in both appearances: caramel on `Surface`, cream on opaque `Espresso` and on the marble plate, the dark and amber pill colours, `ErrorText` and `TextSecondary` on `Surface`;
    - beside the old icon;
    - with the remaining SF Symbols (`chevron.right`, `checkmark`, `camera`, `info.circle`, `arrow.clockwise`, `bubble.left`, `sparkle`, `text.book.closed`, `globe`) at the same sizes.

    The sheet states the format chosen (plain SVG, or custom symbols for all; the Bold Text gap named if plain SVG). A script test checks each SVG of `art/icons/`: the `viewBox` is 24 by 24; there is one colour; there is no `<image>`, `<text>`, gradient or opacity.
  - Part 2, assets (only after M14-T44):
    - Each `Icon*.imageset` holds its approved SVG under the same name, with `"preserves-vector-representation": true` and `"template-rendering-intent": "template"`, single scale. Every `Icon*` PNG is deleted. The asset catalogue takes SVG with preserved vector data from iOS 13; the app's minimum is iOS 17.
    - `ThemeIcon`, `Theme.Icon` and the checks of M14-T42 apply unchanged, and no call site changes.
    - Script test, shown failing on a fixture: every `Icon*.imageset` contains exactly one `.svg` and no `.png`, with both properties set. `Theme.Art.sizes` and `ThemeArtTests` drop the 256 px sizes and check instead that each icon loads as a template image.
    - `docs/design/title-screen-look.md` ("The function icons") and `scripts/art/README.md` point to `art/icons/`.
  - Mac: unit tests, the UI tests of the screens with changed icons and the smoke set (ADR 0075), then the full UI suite before the build the owner is asked to create (the icons are on every screen).
  - The owner's phone check, through a `human` issue: one weight, one optical size, nothing blurred at 16 pt, the six coffee icons read at a glance.

### M14-T45 iOS: the title screen's vertical gaps (itemGap and blockGap applied)
- status: needs-mac-verification (built 2026-12-09 on branch `task/m14-t42-icons-gaps`, batched with M14-T42; `HomeGapUITests` measures 24 and 8 on a 375 pt simulator; waits for the reviewer, then the owner's phone check with M14-T42)
- owner: ios-engineer
- batch: alone, or with M14-T42 (same files)
- depends: M14-T40
- implements: `docs/design/home-element-system.md` (tokens `itemGap` 8 and `blockGap` 24); review of M14-T40, which defined both and applied neither
- acceptance:
  - `HomeColumn.itemGap` is the gap between a head and its content and between two rows of one block; `HomeColumn.blockGap` is the gap above each head and above a block that has none; the "Your collection" head and its two rows are one section (done in M14-T40). The row insets and list spacing that stand in for them today are removed, not stacked.
  - The small phone keeps its fit: on 375 by 667 nothing is cut, and the shelf scene and Add Brew stay as high as before (`SmallPhoneLayoutUITests`, `HomeSceneLayoutTests`).
  - UI test on a 375 pt wide phone (an SE-class simulator): the distance above every head is `blockGap` and between a head and its first row is `itemGap` (0.5 pt tolerance); `HomeColumnUITests` still passes.
  - Docs: the "defined but not applied yet" notes in `docs/design/title-screen-look.md`, `docs/design/home-element-system.md` and `ios/README.md` are removed.

### M14-T46 iOS: the number sheet opens tall, and a value shows that it can be tapped
- status: needs-mac-verification (built 2026-12-10 on the Mac, waits for the reviewer; added 2026-12-10 from the owner's phone check of #456: on the phone the sheet opens over the lower half and hides the wheel, and nothing shows that the label or value can be tapped)
- owner: ios-engineer
- batch: with M7-T143 (small iOS changes)
- depends: M14-T15
- implements: M14-T15 (`Brew/BrewNumberSheet.swift`, the dose, water, temperature and grind rows in the brew form)
- acceptance:
  - The number sheet opens at a height that shows the value, the chips and the wheel together (a fitted or large detent, not the medium one); on the smallest phone it can still be dragged to full height and nothing is cut. UI test on a 375 by 667 phone and at the largest text size: the value and the wheel are visible without dragging (measured 2026-12-10: at the largest text size on 375 by 667 the chips follow below the wheel, 35 points past the window, and are reached by a scroll).
  - Each row that opens the sheet shows its value as a tappable pill (a rounded plate around the value with a small up and down chevron, as the Method picker does) so the tap target is visible; the plus and minus stay; the label and the value both open the sheet. VoiceOver keeps its action. No new colour outside the theme tokens.
  - Strings only through the catalogue (English and German). UI tests of the brew form updated; `scripts/check-ios-*.mjs` pass.

### M7-T143 iOS: What's new shows on every start of a new build until the user hides it for this version
- status: needs-mac-verification (built 2026-12-10 on the Mac, waits for the reviewer; added 2026-12-10, owner request after the phone check of #484: "for every new build keep displaying it unless the user checks a hide for this version box")
- owner: ios-engineer
- batch: with M14-T46
- depends: M7-T136
- implements: M7-T136 (the What's new sheet); decided by the lead under ADR 0014 (no cloud cost)
- acceptance:
  - After an update to a new build, the What's new sheet appears at every app start until the user ticks "Do not show again for this version" (a switch or checkbox in the sheet) and closes it; a new build (new version string) shows it again. It still does not appear on a fresh install and can still be opened from Settings, About.
  - The choice is kept only in the app's local store (no API, no sync); it holds the last version string hidden, nothing else.
  - Unit tests with a fake version: shown on first start of a new version, shown again on the next start, hidden after the tick, shown again for the next version, never on a fresh install. UI test of the tick. Strings in English and German through the catalogue.

### M7-T144 iOS: test data for TestFlight checks
- status: in-review (built 2026-12-10, alone because M10-T5 to T8 were not unblocked; Mac run green: all 2411 unit tests, the smoke set, `TestDataUITests`; waits for the reviewer and the PR)
- owner: ios-engineer
- batch: ios-tutorials (built alone: M10-T5 to T8 are blocked by M10-T4, M10-T2 and M10-T3)
- depends: M7-T136
- implements: owner request of 2026-12-10, decided by the lead under ADR 0014 (no cloud cost); ADR 0091
- acceptance:
  - Settings, "Your data", has a row "Test data" that exists only in a Debug, TestFlight or sandbox-receipt build (`TestDataGate`, unit-tested: never with the App Store receipt). It opens one screen with "Add test bags and brews" and "Remove test data" (after a confirmation); nothing is typed; strings in English and German.
  - Adding makes three bags (one finished) with at least three rated brews each, scores varied on the scale, flavour notes and methods from the closed vocabulary, some brews in the last week, no photo; a catalogue coffee the account already has is used for a bag. Adding twice adds nothing. Removing deletes exactly what was added.
  - The rows are local-only: store schema 12 adds `LocalOnlyMark`; no outbox operation is ever made for a marked item or a brew of a marked bag (create, edit, rating, coffee change, delete); a delete removes the row at once. Documented in docs/04 and ADR 0091. Unit tests (gate, plan, add, twice, removing, local-only edits, a real bag still queues, migration 11 to 12) and a UI test.

### M7-T146 Server, contract and admin: the Highlight of the day is prepared on the server per country from a vetted pool, and the phone only shows it
- status: in-progress (contract done 2026-12-11: ADR 0095, API 0.29.0, admin API 0.7.0; backend done 2026-12-11, backend part 2 (phone reports, candidates, paid check) done 2026-12-11; infra and iOS follow; admin page done 2026-12-11) (added 2026-12-11, owner choice "v1" after the Highlight shelf went missing in build 103: the phone made bag looks one at a time with Vision text recognition and many CoffeeDB pictures gave no good look)
- owner: contract-keeper first, then backend-engineer, infra-engineer, ios-engineer (never batched with other tasks: it changes the contract)
- depends: M7-T137, ADR 0073, ADR 0093; the quick fix M14-T58 (Highlight comes back) is merged
- cost: small and pay-per-use (one scheduled job a day, one small table or object per country); the owner chose it knowingly (2026-12-11)
- why: today the phone picks the Highlight from the new-today list and tries to make a bag look from each picture; some pictures give no good look and the shelf is empty or plain. The server should only offer coffees that are known to make a good bag.
- acceptance:
  - Design first (ADR, short): the pool (coffees with a picture that gave a good look; marked by the operator on the admin page from the phone's look result, or by the operator's review card; no user data, no picture stored on our side, ADR 0072 stays true), the set of countries (the countries of the roasters the catalogue holds, plus a default list), the daily choice (a fixed rule, stable for the whole UTC day, no randomness the client can see), and the contract field. Any licence question (storing derived pictures) is NOT part of v1 and goes to `docs/design/privacy-lawyer-checklist.md` as a question only.
  - Contract first (`contract-keeper`): the Highlight response carries the day's list per the country of the request (a country id from the vocabulary or the token's region; no free text); an older app keeps working.
  - Backend: a daily scheduled job writes the day's list per country; the endpoint serves it directly (one read); an empty pool for a country falls back to the default list; entitlement rules of ADR 0093 unchanged; tests.
  - Admin page: the operator marks a coffee "good bag" or "poor" (a flag per coffee id, never shown to users), with a list of the current pool; contract and tests.
  - iOS: the Highlight shows the server's list without a client filter and without waiting for looks (the look is made after the card is shown, as for any bag); the filter and wait of M14-T57/T58 are removed or reduced to a safety net; the Home load gate keeps the group appearing once; unit and UI tests; the smoke set.
  - Docs updated; `scripts/check-no-free-text.sh` passes; an ADR for the decision.
  - AMENDED 2026-12-11 (owner; ADR 0095 addendum, API 0.30.0, admin API 0.8.0): the phones set the flag, not the operator. Route `PUT /catalogue_coffees/{catalogue_coffee_id}/look_result` body `{result: good|poor}` (`HighlightQuality`), 204, paid (403 `entitlement_required`), 404 unknown coffee, 429 over 30 reports a day per account; stores only latest result and time per coffee, no user id; newest report wins; one report is enough; a flag with `source: operator` (admin `AdminHighlightPoolItem.source: operator|phones`) is never changed by reports. `GET /catalogue_daily` adds `look_candidates` (up to 30 of `{catalogue_coffee_id, image_id}`, new today, unflagged, country) and `CatalogueDailyItem.look_unchecked` (top-up until three good coffees; phone filters by look and reports poor). Backend: report route, flag source, candidates, top-up, tests. iOS: after the shown cards, in idle time, one at a time, at most 10 random candidates per phone per local day, report each result; fetch pictures via `/catalogue_pictures/{image_id}`. Admin page shows `source`.
- iOS done (2026-12-11, `ios-engineer`, branch `task/m7-t146-highlight-reports-ios`, needs-mac-verification: unit tests and smoke set passed on the Mac): Highlight shows the cards of `GET /catalogue_daily` at once (`NewTodayLooks.visible`, client filter and 1.5 s wait removed); `look_unchecked` candidates drop out when their look settles unusable; reports `PUT /catalogue_coffees/{id}/look_result` once per coffee and local day (`HighlightLookReports.swift`, ledger in UserDefaults); idle tests of at most 10 random `look_candidates` a day, one at a time, only while Home is visible; no `country_id` sent (the app has no country signal yet).
- notes: v2 (the server draws the finished bag image) was NOT chosen; it needs image processing cost and a licence answer first.
- contract (ADR 0095, `contract-keeper`, 2026-12-11), exact names:
  - App API 0.29.0, additive: `GET /catalogue_daily` takes the optional query `country_id` (`Id`, from `GET /roaster_countries`; absent or no vetted coffee in that country gives the default list, Germany); `CatalogueDaily` gains the optional `country_id` (`Id`) and `is_default_list` (boolean). Still paid (ADR 0093), still `coffees` up to 3.
  - Admin API 0.7.0: `GET /admin/highlight_pool` (operationId `adminListHighlightPool`; query `cursor`, `limit`, `quality`, `country_id`; answers `AdminHighlightPoolPage { items, next_cursor }`) and `PUT /admin/highlight_pool/{coffee_id}` (`adminSetHighlightQuality`; body `HighlightQualityChange { quality }`; answers `AdminHighlightPoolItem { catalogue_coffee_id, quality, set_at, country_id?, name? }`; 404 for an unknown coffee). `quality` is the closed enum `HighlightQuality`: `good` | `poor` (`x-admin-enum: highlight_quality`). The PUT is an own-record write (no dry run, no confirmation, not audited separately; `ADMIN_OWN_RECORD_WRITES`). `name` is cached CoffeeDB text, response only (`ADMIN_CATALOGUE_TEXT`).
  - Backend: scheduled job writes one item per country and day (ids only); hash rule `FNV-1a(cupmark-highlight|<country_id>|<UTC date>|<coffee id>)`, one per roaster, first three; `backend/src/generated/*` already regenerated. Infra: one schedule, the two admin routes. iOS: send `country_id`, read the new fields (Swift types come from `scripts/` generation on the Mac); the two new admin operations stay out of the app.
  - Backend done (2026-12-11, `backend-engineer`): scheduled handler `handler` in `backend/src/handlers/highlight-daily.ts` (needs TABLE_NAME; table read, query, put, update; once a day shortly after 00:00 UTC; rule in `backend/src/coffeedb/highlight.ts`). Admin routes in their own Lambda: `handler` in `backend/src/handlers/admin-highlight.ts` (TABLE_NAME, OPERATOR_CLIENT_ID; table only, no S3, no SSM; routes `GET /admin/highlight_pool` and `PUT /admin/highlight_pool/{coffee_id}`; module `backend/src/admin/highlight-api.ts`). Items: flags `CDB#HIGHLIGHT` / `COFFEE#<id>`, prepared lists `CDB#HIGHLIGHTLIST#<code>#<date>` / `LIST` (TTL end of the UTC day). `GET /catalogue_daily` reads the prepared list (asked country, else Germany, else today's first-request build). ADR 0093's paid check is not in the router yet; this task did not add it.
  - Admin page done (2026-12-11, branch task/m7-t146-highlight-reports-admin): a "Highlight pool" tab in `admin/src/views/highlight.ts` (the list of flags with name when present, country id, quality, source and time; buttons All/Good/Poor and a country select filled from the answers; "Load more" with the cursor; per row Good and Poor send `PUT /admin/highlight_pool/{coffee_id}` and show the stored item with source operator). `admin/src/api.ts` parses the items (closed ids checked; a missing source reads as operator). The contract ids of `highlight_quality` and `highlight_quality_source` are extracted by `admin/scripts/contract-ids.ts` (which now reads inline enums too). Tests in `admin/test/highlight.test.ts`. Still open: infra (the two admin routes on the admin Lambda) and iOS.
  - Backend part 2 done (2026-12-11, `backend-engineer`): `PUT /catalogue_coffees/{catalogue_coffee_id}/look_result` is served by the existing API Lambda (`backend/src/handlers/api.ts`, router entry `putCatalogueCoffeeLookResult`, module `backend/src/api/look-result.ts`, wired as `lookReports: coffeeDbStore`); no new Lambda. Its IAM role needs on the one table what it has for the pictures counter (transact write: update and condition check on `USER#<sub>`, put, update on `CDB#HIGHLIGHT`; read and query). New items: the daily counter `USER#<sub>` / `LOOK_REPORT_DAILY#<UTC date>` (type `LOOK_REPORT_DAILY`, attribute `reports`, cap 30, `expires_at` two days after the day start, in the caller's partition so account deletion removes it); the flag gains `flag_by` (`operator` or `phones`, absent means operator); the coffee way-back item gains `roaster_country` (seeded from the lot, so a report finds the country without a source call). The 403 of `GET /catalogue_daily` was NOT enforced before; it is now (`requirePaid`, before any lookup) with tests. `GET /catalogue_daily` adds `look_candidates` (up to 30 unflagged coffees with a picture of the asked, else default, country; only while pictures are on) and tops the list up to three with `look_unchecked` items. Admin routes return `source`. The daily job is unchanged (pool = `good` flags of either source).

### M7-T147 iOS: the owner's phone tests the first 100 coffees to start the Highlight pool
- status: needs-mac-verification (added 2026-12-11, owner request; after M7-T146; built 2026-12-11: `Settings/TestData/HighlightBulkTest.swift`, a bulk-tried set in `HighlightDayLedger`, paid-only disabled row with a note; a test row, no release-notes change)
- owner: ios-engineer (small; may be batched with other iOS tasks that do not change the contract)
- depends: M7-T146 (the report route `PUT /catalogue_coffees/{id}/look_result` and `look_candidates` in `GET /catalogue_daily`), M7-T144 (the Test data row in Settings)
- why: with only 10 random tests per phone per day (M7-T146) the pool of good bags would fill slowly. The owner's phone tests the first 100 candidates once, so the Highlight has good coffees from the first day.
- acceptance:
  - In the Settings "Test data" section (M7-T144, removed before the public launch by M7-T145) a row "Test 100 coffees" (a tap, no typing): the app takes up to 100 candidates from `look_candidates` (several `GET /catalogue_daily` calls are not needed: use the candidates the server already sends; if fewer than 100 are offered it tests what it has and says how many), tries their bag looks one at a time through `BagLookWorkGate` in the foreground with a progress line ("23 of 100"), and reports each result with the report route (good or poor). It can be stopped, resumes without testing a coffee twice (the ids tried are kept locally with the day's ledger), and does not count against the 10 a day budget of normal phones.
  - Only in a build where the Test data row exists (the same gate as M7-T144); M7-T145 removes it with the row.
  - Unit tests (stops at 100, skips tried ids, stop and resume, reports once per coffee), a UI test with the stub; the smoke set; `scripts/check-no-free-text.sh` passes. Strings through the catalogue (en, de). The notes check needs a release-notes edit only if people can see the change; the row is a test row, so say so in the PR if the check is not required.

### M7-T150 Backend and contract: the look candidates reach back to older coffees, and the phone can ask for 100
- status: in-review (built 2026-12-11, branch `task/m7-t150-older-candidates`, no PR yet; backend suite and contract tests pass; the iOS follow-up is open)
- owner: backend-engineer (the contract change by the lead, ADR 0095 addendum of 2026-12-11)
- depends: M7-T146 (the candidates), M7-T147 (the "Test 100 coffees" row that asks for them)
- why: on dev the "Test 100 coffees" row got 18 candidates. The candidates were cut to the first 40 German lots and to today's new ones of those; the owner wants older coffees tested too (a good older coffee is listed with no date limit).
- acceptance:
  - Candidates: after today's new unflagged coffees with a picture, the older ones fill up, newest release first, ties by our id; read from the same source pages (up to the 1,000 newest offered lots), at most five page calls a day in all, cached; the pick of three unchanged; flagged coffees (good or poor) never listed; no duplicate.
  - Limit: `GET /catalogue_daily` takes `look_limit`, an integer 1 to 100, default 30; anything else is 400. Contract API 0.31.0 (additive; `look_candidates` up to 100). An app that sends nothing keeps the default.
  - Tests in `backend/` (Vitest): the default of 30 unchanged, the older fill-up, the limit of 100, the order, no duplicate with the flagged coffees, the source calls bounded and cached, the 400s; `contracts/` tests pinned to 0.31.0. `npm test` in `backend/` and `contracts/` pass.
  - ADR 0095 addendum (2026-12-11, M7-T150).
- follow-up (iOS, `ios-engineer`, not in this branch): the "Test 100 coffees" row sends `look_limit=100` with its one `GET /catalogue_daily` call; regenerate `ios/Cupmark/Generated/API.swift` for 0.31.0 with `scripts/generate-ios-api.mjs` on the Mac (until then the CI check `generate-ios-api --check` fails on this branch, as the contract version moved). Normal phones send nothing and keep 30.
- cost: pay-per-use only. The candidates' way back is written again on each request (up to 100 candidates now); if the writes show on the bill, seed only the coffees not yet seeded.

### M7-T148 iOS: the roaster's coffee list loads no picture, the coffee's page loads its own (frugal pictures)
- status: needs-mac-verification (added 2026-12-11, owner request; branch `task/m7-t148-frugal-pictures`, ios-engineer)
- owner: ios-engineer
- cause/fix: every row of a roaster's coffee list asked `GET /catalogue_pictures/{image_id}` (ADR 0072, 200 a day per account); the row now shows no picture (name and facts as before), and only the coffee's page loads its picture when it opens. The "Add to shelf" pick list is unchanged.

### M7-T160 Backend: no unchecked pick; the day is built from the good flags; the dev wipe rebuilds at once; a dead picture is read again
- status: in-review (added 2026-12-11, the lead's investigation of the dev logs and the owner's phone report; backend only, branch `task/m7-t160-daily-fallback-refs`, no PR)
- owner: backend-engineer (ADR 0095 addendum M7-T160)
- depends: M7-T146, M7-T153, ADR 0095 addendum (2026-12-11, M7-T160)
- cause: (1) with no prepared list for the day, `GET /catalogue_daily` served the ADR 0073 German pick as checked cards, ignoring the look, so the phone hid them and Home was empty. (2) The dev wipe deleted the phones' good flags but did not rebuild today's lists. (3) `GET /catalogue_pictures/{image_id}` answered `unknown` for a picture whose record had expired, while the cached coffee still named that picture.
- fix: the ADR 0073 pick is no longer served. A day without a global list is built from the good flags now, by the job's rule, once, with no CoffeeDB call (also on a good phone report); an empty day writes nothing, and the answer is the live checked coffees, filled from the other good flags, then the look candidates marked `look_unchecked`. A dead coffee is dropped; a country list with nothing live gives way to the global list. A failed flag read serves no checked coffee (`build_failed`). The dev wipe replaces today's lists in the same invoke. A cached coffee whose picture record is missing or expired is read again (caps and budget respected; without a read it is served without its picture id). Way-back items and the daily seed's coffee cache are written by conditional puts: an older write never shortens a live expiry.
- acceptance:
  - Vitest: no prepared list and good flags give the list built from them, checked; the build makes no CoffeeDB call and a second build changes nothing; no good flag gives only `look_unchecked` candidates and no pick item; a failed flag read gives no checked coffee; the job's cap spent serves no uncached coffee (503) and still builds with no call (`backend/test/coffeedb/fallback-lists.test.ts`).
  - Vitest: the dev wipe deletes the phones' good flags and replaces the day's lists in the same invoke (`global-wipe.test.ts`); prod unchanged.
  - Vitest: a missing or expired picture record is read again once; a live one is not; with the caller's cap spent the coffee is served without its picture id and no call is made.
  - Vitest: `writeRefs` never lowers an expiry; a plain coffee write still replaces (`test/repository/coffeedb-store.test.ts`).
  - `npm test` and `npm run lint` in backend pass; `scripts/check-no-free-text.sh` passes.
- no contract change (no version bump, no iOS API regeneration); no infra change (the API role already has Query, GetItem, PutItem and UpdateItem on the table).
- follow-up: the store's ADR 0073 pick items are unused by the service and can be deleted in a cleanup. The app side is M7-T161 (another agent).
### M7-T162 Contract 0.32.0, backend and iOS: "Test 100 coffees" continues with "Next 100", up to 300 coffees
- status: needs-mac-verification (added 2026-12-11, owner request "can I request another 100 coffees to test after the 100?"; branch `task/m7-t162-test-more-coffees`, no PR yet; ADR 0095 addendum M7-T162)
- owner: contract-keeper (`look_limit` 1 to 300, API 0.32.0), backend-engineer (the cap of 300), ios-engineer (the row's limit, "Next 100", the tests)
- acceptance:
  - contract 0.32.0: `look_limit` is 1 to 300, default 30, and `look_candidates` holds up to 300; `contracts/test/openapi.test.mjs` pins it; `ios/Cupmark/Generated/API.swift` and `backend/src/generated/contract.ts` regenerated. Prod default stays 30; normal phones send no `look_limit`.
  - backend: `LOOK_CANDIDATE_MAX` is 300 (`backend/src/coffeedb/daily.ts`). Vitest in `look-candidates.test.ts`: 300 accepted with a full 300 candidates from a pool of 320 lots, 301 is 400. The pool stays 1,000 lots and the CoffeeDB calls stay as they were (five cached page reads a day).
  - iOS: the row's limit starts at 100 and is kept on the phone (`HighlightDayLedger.currentBulkLimit`); "Next 100" (`HighlightBulkTest.raiseLimit`, shown by `canRaiseLimit` once the limit is reached and below 300) raises it by 100, up to 300, and runs at once; the fetch asks for the raised limit; the coffees already tested are skipped; "Start over" resets the limit to 100 and forgets the tested ones. No free text, no new control that types.
  - The counts line stays "Server offered N, M already tested, K new". The day ledger rules and `ruleVersion` 2 are unchanged.
  - XCTest in `HighlightLookReportsTests.swift`: Next 100 raises the limit and skips the tested coffees; the row stops at 300; Start over brings the newest hundred back; the limit is kept and capped on the phone. `APIClientTests`: the row asks 100 then 200, normal callers send none. The unit tests of the touched areas pass on the Mac.
  - What's new release 15 (M7-T162) in `WhatsNewNotes.json`, en and de strings, no technical words.
  - Phone check (owner, a build is needed): run "Test 100 coffees" to its end, then "Next 100" appears; after the second "Next 100" the row stops at 300; "Start over" starts from 100 again.

### M7-T161 iOS: a shelf bag of a catalogue coffee shows the whole picture when its look has no front; a 404 for the picture re-reads the coffee once
- status: needs-mac-verification (added 2026-12-11, owner's build 111: a catalogue coffee on the shelf still showed no picture; branch `task/m7-t161-shelf-picture-fallback`, no PR)
- owner: ios-engineer (lead's investigation, ADR 0072 addendum M7-T161)
- cause (a): a shelf bag took only a good look. A look with no front, a fallback or a poor look gave the plain bag or the stock bag, while the coffee page and the Highlight cards draw the whole picture on the stock bag (`NewTodayLooks.photo`).
- cause (b): the server's picture copy expires after 24 hours while the app holds the coffee answer for 24 hours; the shelf's 404 for the picture was remembered for the session (`CataloguePictureLoader.unknown`), so every app open logged a 404 after the coffee read.
- fix (a): `BagLookLibrary` keeps the whole picture in memory for a catalogue bag whose look is missing, has no label or is a fallback (`photos`, `photo(of:)`), and publishes the stock bag for those looks; the title screen's carousel, the shelf's bag screen graphic draw it (`BagFigure` `photo:`). The page's whole picture (`NewTodayLooks.madePhoto`, `CatalogueSession.madePhoto`) is taken over with no read.
- fix (b): on a 404 for a held picture id (`CataloguePictureLoader.isUnknown`), the held coffee answer is dropped (`CatalogueSession.forgetCoffee`), the coffee is read once more and its picture asked once more. At most once per coffee per session; still 404 is the stock bag.
- acceptance:
  - XCTest in `BagLookTests.swift` (`BagLookLibraryTests`): a fallback look shows the whole picture on the stock bag, with no look (`testAFallbackLookOnTheShelfDrawsTheWholePictureOnTheStockBag`); a poor look still shows the picture (`testAPoorLookOnTheShelfStillShowsThePicture`); a good look keeps its front and no picture; the page's whole picture is taken over with no read; a 404 reads the coffee once and asks the fresh id once; a 404 again is the stock bag with no loop.
  - No new API field, no free text, nothing written to the device (ADR 0072). No flow or tap count changes.
  - What's new release 14 (M7-T161) in `WhatsNewNotes.json`, en and de strings.
  - Phone check (owner, a build is needed): a catalogue coffee with a fallback look shows its picture on its shelf bag.

### M7-T164 Backend: the look candidates have a time budget (7 s); a repeated call goes on past the last one
- status: in-review (2026-12-12, branch `task/m7-t164-candidates-budget`, pushed, no PR, no deploy; ADR 0095 addendum M7-T164)
- owner: backend-engineer (the owner's dev log of 2026-12-12: "daily fetch: failed, server(status: 500), look_limit 100"; CloudWatch `REPORT ... Status: timeout` at 10 s)
- cause: the look candidates read the newest-lots pages one after another and then seeded up to `look_limit` lots, one CoffeeDB lookup each; about 100 lots do not fit in 10 s.
- acceptance:
  - `CANDIDATES_BUDGET_MS` (7000) measured from the start of the candidates call: no further page is read once spent (outcome `partial`, the pages read are kept), and no further seed group starts once spent (`seedInGroups` takes a stop check and reports `stopped`); the call answers 200 with the candidates it has.
  - A lot already seeded (coffee cache live, picture live, coffee way back live) is not written again (`seed` in `lookup.ts`, `CoffeeDbStore.hasLiveCoffeeRef`), so a repeated call makes progress; a coffee cached without its way back is seeded again.
  - `coffeedb-candidates` line gains `budget_spent` (boolean); keys otherwise unchanged.
  - Vitest `backend/test/coffeedb/candidates-budget.test.ts` (11 tests, injected clock): not spent unchanged; spent while reading pages (no seed, partial); spent while seeding (one group, not an error); the pages read in a timed-out call are kept (the next call reads only the page not yet cached); a repeated call writes only the new lots and returns the first ones again; `seedInGroups` stop check; seed skip of a cached lot. Existing exact-key tests in `candidates-robust.test.ts` updated for `budget_spent`.
  - No contract change, no infra change, no deploy. `npm test`, `npm run lint` and `check-no-free-text.sh` pass.
- open (not done here): a cold pool whose pages alone take the 7 s gives a call with no candidates (accepted; the next call goes on); the pick and the top-up around the candidates call are outside the budget (a request-wide deadline is a follow-up).

### M7-T165 Backend: the Highlight answers fast (6.5 s request budget, the list first; the day's look candidates kept 15 minutes; pages in two waves)
- status: in-review (2026-12-13, branch `task/m7-t165-daily-fast`, pushed, no PR, no deploy; ADR 0095 addendum M7-T165)
- owner: backend-engineer (the lead's brief of 2026-12-13 from the dev logs of 2026-12-11 22:00 to 12-13 09:22)
- cause: every finished request took 2.9 to 9.1 s (usually 5 to 6 s) for three coffees, because the look candidates (the pages and the seeds of 30 coffees) were redone on every request; the app gives up at 8 s and the function at 10 s, so the Highlight section was missing when a request was slow; three requests of the first of the UTC day timed out.
- acceptance:
  - `REQUEST_BUDGET_MS` (6500) from the start of the request. The list is read in full and first; the fill, the candidates (`min(CANDIDATES_BUDGET_MS, what is left)`) and the top-up are skipped or cut once it is spent. A slow candidate step (8 s) still returns the list (Vitest `backend/test/coffeedb/daily-deadline.test.ts`, injected clock and fake source).
  - The day's look candidates kept in the store (`CDB#DAILYLOOK#<date>`, ids only, TTL the end of the day) and read for 15 minutes for a look limit of that size or less; a larger limit, an older set or a set cut short by the budget is computed again. A hit reads no page and seeds nothing (the flags are read once, so a flagged coffee is dropped).
  - The first request of the day reads the list's coffees and roasters together and the pool pages in two waves (page 0, then the other four only when the pool goes on): a short pool costs one call, as before.
  - `coffeedb-daily` line gains `duration_ms`, `budget_stage` and `candidates_from_cache`; `coffeedb-candidates` unchanged.
  - Tests: the list within budget with slow candidates; the list served in full when it takes longer than the budget; the candidates get the rest; the fast path unchanged; the cache hit, expiry, larger limit, next day, a flag set since; failed cache read or write does not fail the answer; the store item round trip and refusals. Existing tests updated where the pages now come in two waves and a repeat request reads the kept set.
  - ADR 0095 addendum (2026-12-13, M7-T165) and `docs/05-system-design.md` (the key table and the New today paragraph).
  - No deploy. Not measured: the timings only show after a deploy (the owner's dev check of the Home Highlight and the logs).
- open: the first request of a day still makes up to five CoffeeDB calls; their time is CoffeeDB's and is not reduced here.

### M7-T158 iOS: a shelf bag wears the look its coffee page made (no second read of the picture)
- status: needs-mac-verification (added 2026-12-11, owner's build 110 screenshots: the coffee page's bag had the package's label, the shelf bag added from that page had the stock bag with only its text; branch `task/m7-t158-shelf-bag-photo`, no PR)
- owner: ios-engineer (lead's investigation, ADR 0095 addendum M7-T158)
- cause: the page's look is made in the session (`NewTodayLooks`) and kept; the shelf made its own look through a second picture read (`BagLookLibrary`), and a failed read (copy gone after 24 hours, daily cap pause, 404 kept for the session) left the stock bag.
- fix: `BagLookLibrary.settleCatalogueCoffee` takes `CatalogueSession.madeLook(pictureID:)` first: the good look the page or a card made for that picture (`NewTodayLooks.madeLook(imageID:)`). A poor or fallback look is not taken over. Nothing is written.
- acceptance:
  - XCTest: a shelf bag of a catalogue coffee wears the page's look with the picture read refused by the server (404), reads no picture, and writes nothing (`BagLookTests.testABagAddedFromACoffeePageWearsThePackageThePageShowedWithoutReadingThePictureAgain`); a poor page look is not taken over (`testAPoorLookOnThePageIsNotTakenOverByTheShelfBag`).
  - What's new release 13 (M7-T158) in `WhatsNewNotes.json`, en and de strings.
  - Phone check (owner, a build is needed): add a bag from a coffee page; the bag on Home has the same label photo as the page.
### M7-T157 Pictures: a 5xx is one picture, not a pause; the Test 100 row waits for a pause; the picture route repeats a raced counter write, then 503
- status: needs-mac-verification (iOS part; backend part tested on Linux with Vitest; branch `task/m7-t157-picture-500`, no PR yet)
- owner: ios-engineer and backend-engineer (lead's investigation of the owner's phone log and CloudWatch, 2026-12-11; ADR 0095 addendum M7-T157)
- evidence: during "Test 100 coffees" one `getCataloguePicture` answered 500 (`WriteConflictError`, three loads at once). The app paused all picture loading for 30 s on any non-200/404/429/503 status, so about 80 coffees were marked "picture not read" in one second; only about 20 were tested.
- fix (iOS): `APIClient.cataloguePicture` maps any 5xx to `.unavailable` (that picture only, 10 minutes). The loader pauses all loading only for a transport error; any other thrown failure hides only its picture.
- fix (iOS, bulk test): `HighlightBulkTest` waits while the picture loader is paused, in one-second steps, for at most 40 s; past that the run stops and keeps what it did. A coffee whose picture was not read is not counted (as before).
- fix (server): the picture route repeats its call when the picture counter write races (`attempt`, three tries, the same as the other writes); still racing it answers 503 (`WriteConflictError` in the log), not 500. The cap rules are unchanged.
- release note: release 12 (`whats_new.r12.line1` and `line2`, en and de).
- acceptance:
  - iOS unit tests: the 5xx mapping (500, 502, 503, 504 to `.unavailable`); a thrown server error hides one picture and does not pause; the bulk test waits for a pause and asks no picture during it; the wait stops after the budget; a coffee not read during a pause is not counted.
  - Vitest: a raced picture counter write is repeated and served; a write that keeps racing answers 503 with three tries and counts nothing.
  - `scripts/check-no-free-text.sh` passes; the smoke set is not run for this batch (the lead's call); the full UI suite is not run.
- no contract change; no infra change; no new resource.

### M7-T156 Backend: the look candidates survive a refused page; the look-report cap is set per stage; the shelf reads get BatchGetItem
- status: in-review (added 2026-12-11, owner's dev phone report and the dev logs; backend and infra only, branch `task/m7-t156-candidates-fix`, no PR)
- owner: backend-engineer (lead's investigation, ADR 0095 addendum M7-T156)
- evidence (dev logs, read only): the job's counter `DAILYJOB#<day>` reached exactly its cap of 10 at 08:51:05 UTC on 2026-12-11 (the pick's and the global list's cold coffee and roaster reads, and the candidate pages 200, 400, 600). The candidates then needed page 800 (the 11th call): the refusal is silent (no `coffeedb-lookup` line), and `readPool` gave up on the whole read, so `look_candidates` was empty for the rest of the day although pages 0 to 600 were cached.
- fix (candidates): a page that cannot be read ends the read and the lots of the pages before it are kept; each lot is seeded on its own (a lot that cannot be seeded is left out, the others stay); a failed flag read gives none. One line per request: `{operation: 'coffeedb-candidates', outcome: ok|partial|not_reachable|unavailable|error, pages_read, lots, unflagged, returned, error?}` (counts and the error's NAME only; the pick's line stays the last line of the request). Reproduced in `backend/test/coffeedb/candidates-robust.test.ts` (the cap spent before page 800 gave 0 candidates before the fix, 100 after).
- fix (look-report cap): `LOOK_REPORT_DAILY_CAP` (the API function only; `routes.ts` puts `PUT .../look_result` there), 1 to 10000, unset or invalid means the contract's 30. Dev 1000 (`STAGE_SETTINGS.dev.lookReportDailyCap`), prod unset (30). The env is read like `PICTURE_DAILY_CAP`.
- fix (shelf reads): `API_TABLE_ACTIONS` lacked `dynamodb:BatchGetItem`, which `curatedRevisions` (M8-T8, commit 835ab834, 2026-12-09) uses for every shelf entry read and write. Every `listShelfEntries`, `getShelfEntry`, `createShelfEntry` and `replaceShelfEntry` answered 500 `AccessDeniedException` (80 lines in the dev log from 2026-12-10 11:18 UTC; one `createShelfEntry` 500 means the entry was written and the answer failed). Granted on the table ARN, nothing else; the permissions boundary already allows it.
- acceptance:
  - Vitest: the cap-spent case returns the candidates of the pages read; a 500 on page 400 keeps pages 0 and 200; one lot that cannot be seeded is left out and the others stay; a failed flag read gives none with the error name; the log line has exactly its keys and no id or message; the look-report cap from the env (default 30, 1000 on dev).
  - infra: the API function's variables carry `LOOK_REPORT_DAILY_CAP` on dev only; the API role's table actions include `BatchGetItem`; `cdk synth` succeeds.
  - no contract change (API 0.31.0 unchanged); no new resource, no IAM change beyond one table action on the API role.
- deploy: a `cdk deploy` of the dev stage (API function env, API role action) and the dev deploy of the server; the shelf 500s stop with the API role change. Prod: the owner's approval as usual.
- decided by the lead (ADR 0014, 2026-12-11; ADR 0095 addendum points 5 and 6): `DAILY_JOB_CALL_CAP` (1 to 800, unset or invalid = 10); dev 40 on the API function (`STAGE_SETTINGS.dev.dailyJobCallCap`), prod unset (10) until reviewed. A coffee or roaster of the prepared list that cannot be read is dropped (the list is shorter); 503 only when nothing can be served.

### M7-T155 iOS: the Test 100 row forgets the coffees tested on this phone (rule version 2, "Start over", counts line)
- status: needs-mac-verification (added 2026-12-11, owner's phone report: "No coffees left to test." after the server flags were wiped; branch `task/m7-t155-bulk-reset`, ios-engineer; unit tests of the touched areas on the Mac, no UI run)
- owner: ios-engineer
- decision: owner, 2026-12-11. The phone kept the coffees it had tested (`HighlightDayLedger.bulkTried` and the daily `tried` set), so after the server's flags were wiped the row still skipped them all.
- fix: `HighlightDayLedger.ruleVersion` (2) in the existing `UserDefaults` storage (`cupmark.highlight.rule`). When the stored version is older, the ledger clears `bulkTried` and `tried` once and stores the version. `startOver()` clears both lists (not the reports already sent). The Test data row gets a second button "Start over" (de "Von vorn beginnen", `test-data-look-start-over`), 44pt target, only when not running. A run that found candidates and skipped all of them says "All offered coffees were already tested on this phone. Tap Start over to test them again."; a run with nothing offered keeps "No coffees left to test.".
- counts: after each run the row shows "Server offered N coffees, M already tested on this phone, K new." (`test-data-look-counts`, numbers only). A failed fetch shows the failure text (`test_data.look.failed`) instead of the finish line. `HighlightBulkTest` publishes `offered`, `alreadyTested`, `newCount`, `fetchFailed`.
- look log (M7-T155, owner 2026-12-11): a "Copy log" button on Test data copies one plain-text log to the clipboard (in memory, session-long, at most 300 lines, ids and numbers only). Nothing is sent or stored; the copy is the owner's own tap. See ADR 0091 addendum.
- open: reports sent today for a coffee stay in the day's reported set, so a re-test on the same day does not send that coffee again. Owner decision if needed.
- no contract change, no server change, no new UserDefaults file, the 100 limit unchanged.
- acceptance:
  - The rule version clears the tried ids once and then keeps them (`HighlightLookReportsTests.testTheRuleVersionClearsTheTriedIdsOnceAndThenKeepsThem`).
  - Start over clears both lists and keeps the reports (`testStartOverClearsTheTriedIdsButNotTheReports`, `testStartOverResetsTheRowAndTheRowTestsAgain`).
  - The message variants: all already tested, nothing offered, something left (`testNothingOfferedIsNotAllAlreadyTested`, `testSomethingLeftIsNotAllAlreadyTested`), the counts (`testTheCountsAreWhatTheServerOfferedAndWhatThePhoneSkipped`), a failed fetch (`testAFailedFetchIsReportedAsAFailureNotAsNoneOffered`).
  - The 100 limit holds (`testTheRowStopsAtOneHundredAndReportsEachCoffeeOnce`).

### M7-T154 iOS: a bag look that cannot run is not a stock bag for good; a failed outline request is the fallback look; a good look needs a photo label; a "Bag looks" counter row on Test data
- status: needs-mac-verification (added 2026-12-11, owner's phone report on build 107 and owner decision of the same day; branch `task/m7-t154-look-errors`, ios-engineer; unit tests of the touched areas on the Mac, no UI run)
- owner: ios-engineer
- decision: owner, 2026-12-11. A Highlight card for "Halbstarker Entkoffeiniert" (a pack photo on white) still wore the stock bag with a plain label, and its raw photo stayed on the Highlight, although a fallback look counts as poor (M7-T152, M7-T149). Cause: `BagLookMaker.make` returned nil (the "could not run" path) for a mask request that threw, so no fallback was made; `NewTodayLooks` then left the card visible and retried it every 60 seconds forever, and `BagLookLibrary` kept the stock bag until a restart. Added at the owner's request the same day: a colours-only look (outline found, no front) counts as poor, too (ADR 0095 addendum).
- fix: `BagLookMaker.run` returns the record and the stage that went wrong (`BagLookStage`). A throwing `vision.mask` is no outline: the fallback look, stage `visionError(code:)`, logged with the error's domain and code only. The fallback no longer returns nil for picture-specific failures: a pixel or crop failure gives the empty, poor record (`stage` pixels or crop). Nil (could not run) only for a picture that does not decode (`decode`) and a missing bag art (`art`); a bag that cannot be tinted or encoded is the empty poor look (`pixels`, owner review 2026-12-11). `NewTodayLooks` counts the tries that could not run per picture: after `BagLookDiagnostics.couldNotRunLimit` (3) the card is hidden for the session (`gaveUp`), with no report to the server. `BagLookLibrary` keeps the stock bag after three tries, until `retryFailed()`. A look is good only with an outline and a photo label (`NewTodayLooks.verdict`, `load`): a colours-only look is drawn, but poor (hidden, reported poor). `HighlightBulkTest` reports only a verdict (a failed read or a could-not-run work is not reported, M7-T149), as the idle tester does.
- diagnostic: `BagLookDiagnostics` (in memory, `@MainActor`, shared) counts the pictures read and not read, the looks made clean, fallback, poor and could-not-run, and the last stage that went wrong. The Test data screen shows it in one read-only row "Bag looks" (`test-data-looks`). Gated like the other test rows (`TestDataGate`), removed with M7-T145. No persistence, no picture, no name, fixed text only.
- no contract change, no server change, no new storage; the look record version is unchanged (a record made before this stays as it is).
- open: how the fallback looks on a phone is not verified on a device; the owner reads the "Bag looks" row after a build and reports it.
- acceptance:
  - A throwing outline request gives the fallback look, counted as poor (`BagLookTests.testAFailedOutlineRequestGivesTheFallbackLook`, `NewTodayLooksTests.testAFailedOutlineRequestGivesTheFallbackLookAndCountsPoor`, `BagLookTests.testAFailedRequestKeepsNothingAndTheBagLooksAsAlways` for a picture that does not decode).
  - A fallback crop that cannot be cut is the poor, empty record, not nil (`BagLookTests.testAWindowThatCannotBeCutIsTheCropStage`).
  - Three tries that could not run hide the card for the session without a report (`NewTodayLooksTests.testThreeTriesThatCannotRunHideTheCardWithoutAReport`), and the library keeps the stock bag after three, also across `retryFailed()` (`BagLookTests.testAMakeThatCannotRunIsTriedAgainOnlyAfterThePauseAndStopsAfterThree`).
  - A colours-only look is drawn and poor, hidden from the Highlight (`NewTodayLooksTests.testAColoursOnlyLookIsDrawnButPoorAndHidden`); a look with a label is good (`testALookWithALabelIsGood`).
  - The counters follow the pictures (`NewTodayLooksTests.testTheCountersFollowThePictures`).
  - What's new release 10 (`whats_new.r10.line1`, `line2`, English and German in the String Catalog; the diff check asked for it).
  - Side effect to check on a phone: `NewTodayLooks.visible` is also used by the New today section, so a colours-only card leaves that section too, as a poor card already did (M7-T149).

### M7-T152 iOS: a bag whose package outline is not found gets a fallback look (the whole picture as its label, in a colour from the picture), which still counts as poor for the Highlight
- status: needs-mac-verification (added 2026-12-11, owner decision of the same day; branch `task/m7-t152-look-fallback`, ios-engineer; unit tests of the touched classes on the Mac, no UI run)
- owner: ios-engineer
- decision: owner, 2026-12-11. When the maker cannot find the package's outline (no Vision mask, or a mask area outside `BagLookMaker.packageAreaRange`, e.g. a pack on white or a small pack on a dark square), the shelf, the coffee page and the roaster's bags show a fallback look instead of the stock bag and name label. The Highlight still counts the fallback as poor, so only a picture with a clean outline counts as good for the Highlight and for the server's report.
- fix: `BagLookMaker.fallback` samples the picture (96 cells), takes the border colour as the mean of its edge, and marks the cells at least `farDistance` (0.12) away from it as the package. Fewer than 2 % of the cells is a uniform picture: the empty record, as before. Otherwise the palette comes from those cells (`PackageColours.palette(of:include:)`), the label is the box around them cut to the label's shape (`labelWindow`), and the bag takes the colour as usual. `BagLookRecord.fallback` (additive, optional) marks it and `BagLookRecord.currentVersion` is 2, so cached poor records are made again. `BagLook.isFallback` draws it like a look; `NewTodayLooks` puts a fallback in `poor` and settles it as poor, so `visible`, `verdict` and the report treat it as poor. A fixed-text log names the failing stage and the package share, never the picture.
- no contract change, no server change, no new storage; `BagLabelCheck` (the capture note on the label photo) is unchanged.
- open: how the fallback looks on a phone (the whole picture on a white or dark square) is not verified on a device.
- acceptance:
  - A white-background picture and a dark-square picture with no outline give a fallback look with a bag and a label; a uniform picture gives no look (`BagLookTests.testAPictureWithoutAnOutlineGivesTheFallbackLook`, `testADarkSquareWithASmallPackageGivesTheFallbackLookInThePackagesColour`, `testAUniformPictureGivesNoLookAndThatIsKept`, `testTheFallbackColoursAreThoseAwayFromTheBorder`, `testTheFallbackWindowHasTheLabelsShape...`).
  - A package with a clean outline is not a fallback (`BagLookTests.testAPackageWithAnOutlineIsNotAFallback`).
  - The shelf shows the fallback look and keeps it (`BagLookTests.testAFallbackLookIsShownOnTheShelfAndKept`).
  - A fallback is drawn but reported poor and hidden from the Highlight (`NewTodayLooksTests.testAFallbackLookIsDrawnButCountsAsPoor`, `HighlightLookReportsTests.testAFallbackLookIsTriedAndReportedPoor`).
  - What's new release 8 (`whats_new.r8.line1`, `line2`, English and German in the String Catalog, the text says Highlight, never "title screen").

### M7-T149 iOS: the Highlight of the day leaves out a prepared coffee whose look is poor on this phone; why package photos on white get no look
- status: needs-mac-verification (added 2026-12-11, owner's phone report on the Pink Bourbon Anaerobic and EL ENCANTO cards; branch `task/m7-t149-look-rejects`, ios-engineer; unit tests of the touched area on the Mac, no UI run)
- owner: ios-engineer
- cause: `BagLookMaker.make` makes no look (a poor one) when the foreground mask finds no package or an area outside 0.08 to 0.95 (`PackageVision.liveMask` finds no subject on a white pack on a white photo). The Highlight kept every prepared card whatever its look, so the card showed the raw photo on the stock bag. A failed picture read or a maker that could not run was reported to `look_result` as poor (a flag flip from a network error).
- fix: a poor verdict hides the card for the rest of the session on this phone (`NewTodayLooks.visible`, prepared and candidate cards alike; the section hides when none is left); a card that is pending or whose picture did not load stays; only a maker verdict is reported (`NewTodayLooks.load`, `HighlightIdleTester` through `verdict`).
- open: the maker's rejection stage on a white pack is not verified on a device; a debug log of the stage would settle it. A poor flag from the server (not from this phone) is still shown until the next day's list.
- acceptance:
  - A prepared Highlight card whose look settles poor is hidden; pending, failed-read and good cards stay (`NewTodayLooksTests.testAPreparedCardWhoseLookIsPoorLeavesTheShelf`, `testAPreparedCardWhosePictureDidNotLoadStaysOnTheShelf`, `testAPreparedCardWithAGoodLookStaysOnTheShelf`, `testWhenEveryPreparedCardIsPoorNothingIsVisible`).
  - A failed read or a maker that could not run is not reported to `look_result` (`NewTodayLooksTests.testAPictureThatDidNotLoadIsNotReportedAsPoor`, `testWorkThatCouldNotRunIsNotReportedAsPoor`, `HighlightLookReportsTests.testAPictureThatDidNotLoadIsNeitherReportedNorCounted`).
  - What's new release 7 (`whats_new.r7.line1`, `line2`, English and German in the String Catalog; the text says Highlight, never "title screen"). Note: release 6 (PR 569) is not on main yet, so the release numbers skip 6 and `scripts/check-whats-new.mjs` numbering fails until it lands.

### M7-T145 iOS: remove the Test data row before the public launch
- status: todo (added 2026-12-10 from the review of M7-T144; the row's gate cannot tell App Review's sandbox receipt from TestFlight's, guideline 2.2 risk, ADR 0091)
- owner: ios-engineer
- depends: M7-T144
- acceptance:
  - `QUIET_APP_PATHS` in `scripts/check-whats-new.mjs` loses its `ios/Cupmark/Settings/TestData/` entry (added 2026-12-14 with the marketing bags, M7-T144 follow-up), and `MarketingBags.swift`, its hook and `MarketingBagsTests` go with the folder; the marketing screenshot script keeps working through whatever replaces them (or is retired).
  - `Settings/TestData/`, the `testData` row of `SettingsLayout`, its strings and tests are removed before the first App Review submission in any case, and in the same change as M2-T176 (or the row is hidden behind a build flag that the App Store archive never sets, if the owner wants to keep it for later test builds). The local-only mark stays (it is harmless). ADR 0091 is updated.
  - The "Copy log" button and its `test_data.log.*` strings, `BagLookLog`, `BagLookLogHeader`, `BagLookSource` and the look log lines in `NewTodayLooks`, `BagLookLibrary`, `HighlightLookReporter` and `HighlightBulkTest` (M7-T155) go with the screen too, and the look-log calls are removed with them.
  - The "Bag looks" diagnostic (M7-T154) goes with the screen: the row in `TestDataScreen` (`looksSection`, `stageName`), the `test_data.looks.*` strings in the String Catalog and their `L10n` accessors, `ios/Cupmark/BagLook/BagLookDiagnostics.swift` (`BagLookDiagnostics`, `BagLookStage` and `BagLookRun` stay only if the maker still needs them without it), its calls in `NewTodayLooks`, `BagLookLibrary` and `HighlightBulkTest`, and its tests (`NewTodayLooksTests.testTheCountersFollowThePictures`, `testALookWithALabelIsGood`'s counter asserts, `BagLookTests.testAMakeThatCannotRunIsTriedAgainOnlyAfterThePauseAndStopsAfterThree`'s counter asserts). The row is listed in ADR 0091 (addendum 2026-12-11, M7-T154) and goes with it.

### M7-T153 Backend and contract: the Highlight is global (candidates of every country, a global default list)
- status: in-review (added 2026-12-11, owner request; backend and contract only, no PR; branch `task/m7-t153-global-highlight`)
- owner: backend-engineer (contract text by the lead)
- depends: M7-T146, M7-T150, M7-T151, ADR 0095 addendum (2026-12-11, M7-T153)
- why: the "Test 100 coffees" row stopped at 18 of 18 because the look candidates were German lots only (about 30 of the newest 1,000 are German). The owner wants the Highlight for all countries.
- acceptance:
  - Look candidates: offered coffees with a picture and no flag, of every country, newest first, ties by id, at most `look_limit`; the pick of the day is unchanged (German, ADR 0073).
  - The daily job writes a global list from all good flags (one per roaster, FNV-1a of `cupmark-highlight|global|<date>|<id>`), besides the country lists; the replace (M7-T151) writes it too.
  - `GET /catalogue_daily` with no `country_id` serves the global list; a country with a list serves it; a country without one falls back to the global list, not Germany. Response shape unchanged; no field added, so no version bump (contract descriptions updated).
  - Source calls unchanged in number (at most five page calls a day, shared with the pick).
  - Vitest: candidates across countries, ordering, flagged excluded, limit; global list from several countries, one per roaster; country list wins; fallback to global; replace writes the global list; a report on a non-German coffee stores its country; the pick unchanged (`backend/test/coffeedb/global-highlight.test.ts` and the updated highlight, candidate and job tests).
  - Dev only: an invoke event of exactly `{"wipe_phone_good": true}` deletes the flags the phones set as good (never operator or poor flags), logs the count, runs no job; prod is `wipe-ignored`. Infra: one `TableWipe` statement (`dynamodb:DeleteItem`, same table, LeadingKeys `CDB#HIGHLIGHT*`) on the dev job role only; a dev `cdk deploy` is needed. A dev replace clears the list of every scope with no pick left (day index `CDB#HIGHLIGHTDAY#<date>`, ADR 0095 addendum point 10). Invoke: `aws lambda invoke --function-name cupmark-dev-highlight-daily --cli-binary-format raw-in-base64-out --payload '{"wipe_phone_good":true}' --profile cupmark-operator out.json`.
  - `npm test` and `npm run lint` in backend, `npm test` in contracts pass; `npm test` and `npm run lint` in infra pass. iOS follow-up: regenerate `ios/Cupmark/Generated/API.swift` (`node scripts/generate-ios-api.mjs`, the CI check fails until then); the app's own default (its device region) needs no change.

### M7-T151 Backend: a manual replace of today's Highlight lists on dev (invoke event)
- status: in-review (added 2026-12-11, owner request; backend only, no PR until the owner asks; branch `task/m7-t151-highlight-replace`)
- owner: backend-engineer
- depends: M7-T146 (the job), ADR 0095 addendum (2026-12-11)
- why: the owner invokes `cupmark-dev-highlight-daily` by hand after the pool changes; the day's list already existed, so the write-once run wrote nothing.
- acceptance:
  - An invoke event of exactly `{"replace": true}` overwrites today's list of each country and logs `replaced: <n>`; the scheduled event (`{}`) keeps the write-once rule.
  - Replace is honoured on the dev stage only (stage from `TABLE_NAME`); on prod it is ignored and logged as `replace-ignored`; any other payload is ignored.
  - No new resource, no IAM change (PutItem already granted to the job).
  - Vitest: scheduled event write-once; replace on dev overwrites and counts `replaced`; replace on prod ignored; unknown shapes ignored (`backend/test/handlers/highlight-daily.test.ts`).
  - `npm test` and `npm run lint` in backend pass.
- invoke (dev): `aws lambda invoke --function-name cupmark-dev-highlight-daily --cli-binary-format raw-in-base64-out --payload '{"replace":true}' --profile cupmark-operator out.json`

### M14-T47 Design: make the bag, brew and Explore screens look like one family with the title page
- status: todo (added 2026-12-10, owner remark in the phone check of #451: "bag, brew, explore 50 and 100 and browse globe" do not look well integrated visually; the owner will send screenshots, ask for them before starting)
- owner: planner (design review; the lead writes the ADR under ADR 0014), then ios-engineer tasks
- batch: alone (design), then split into iOS tasks
- depends: M14-T40, M14-T45 (the title page's element system and gaps are the reference)
- implements: `docs/design/home-element-system.md`, `docs/design/title-screen-look.md`
- acceptance:
  - A short design note (`docs/design/`) lists, for each of the bag screen, the brew screen, the two Explore strips (the 50 and 100 ones) and the browse row with the globe, what differs from the title page's element system (edges, heads, plates, spacing, icon tint, card look) and the change for each, with the owner's screenshots attached or described.
  - Follow-up iOS tasks are added to the backlog, one per screen, each small enough for one batch; nothing is built in this task.

### M4-T58 iOS: ask for an App Store rating after a positive feedback, and a "Rate Cupmark" row for everyone
- status: needs-mac-verification (2026-12-14, ios-engineer: built in batch ios-polish-2; unit tests `AppReviewTests` with a fake asker (asked after the top two values, not after neutral, negative, unset or a failed send; not again within 30 days), UI tests `RateAndRailUITests` (the Settings row opens the write-review page through a fake opener; no row without an App Store id); the last ask is a date in the device's defaults (`reviewLastAskDate`), never sent; the row is named "Rate Mokiva" like the other strings; the row shows only while `CUPMARK_APP_STORE_ID` of `Config/*.xcconfig` is set, and it is empty until the app has an App Store id: the owner must give it before the row appears; the review text cannot be prefilled, see docs/04)
- owner: ios-engineer
- batch: with other small iOS tasks
- depends: M4-T27 (the feedback screen)
- implements: decided by the lead under ADR 0014 (no cloud cost); Apple's `SKStoreReviewController` / the App Store write-review link are Apple's own APIs, not a third-party SDK (invariant 7)
- acceptance:
  - After a feedback is sent with a positive satisfaction value (the top two values of the closed list), the app asks Apple's own rating dialog (`requestReview`; Apple decides whether it shows, at most three times a year). The text of a review cannot be prefilled (Apple offers no way); the task says so in docs/04. Not offered after a negative or neutral feedback, and never on a failed send.
  - To avoid steering only happy users to the store (App Store review rules), Settings, About gets a row "Rate Cupmark" for everyone that opens the App Store write-review page.
  - Nothing is sent to our API about it; the date of the last ask is kept in the device's defaults (not in the SwiftData store, not synced, not exported). Strings in English and German via the catalogue; unit test with a fake review requester (asked after positive, not after neutral, negative or failure); UI test for the Settings row (it opens the link through a fake opener).

### M11-T47 Admin page: tell "switched off" and "map service not answering" apart
- status: todo (added 2026-12-10: the first phone test showed "The shop lookup is switched off" while the switch was on; the map service had answered with an error page, ADR 0088 addendum 7)
- owner: backend-engineer, then frontend (admin page); contract first (contract-keeper: `unavailable_reason` with the closed values `switch_off` and `service_down` on the nearby shops answer)
- depends: M11-T33, M11-T34
- acceptance:
  - The answer says why it is unavailable (closed list, no free text); the page shows "The shop lookup is switched off. Pick the kind yourself." only for `switch_off`, and "The map service is not answering. Pick the kind yourself." for `service_down`. Strings in English and German; tests on both sides; no position is logged.

## M15 AI coach

Owner decision, 2026-12-08: "add to the backlog: 3,99 and 29,99 as well as a coach with haiku". The design is ADR 0078: paid tier only; one button on the dial-in card; the rules of M12-T20 to T22 choose the changes and Claude Haiku 5.5 on Amazon Bedrock only explains them; ids and numbers in, labelled AI text out, nothing logged. The added cloud cost is accepted by the owner (estimate in ADR 0078). Order: after M12-T22, and finished (or switched off) before the release gates of M6. Built dark: the switch is off until M15-T15. If M15-T1 finds that processing would leave eu-central-1, or the model is not offered in the EU, every later task stops and the owner is asked.

Owner decisions of 2026-12-09 (ADR 0078 addendum of 2026-12-09, M15-T3): the monthly limit is in **coaching credits** (1 credit = 1,000 token units; token units = input tokens + 5 x output tokens; a typical answer is about 3 credits); **500 credits a month paid, 150 in the trial**; global cap **20 USD a month prod, 2 USD dev**, warning at 80 percent; trial users may use the coach; CLAUDE.md invariant 1 names the coach's answer text (fifth exception, edited); the **protection set** (one request in flight per account, at least 10 seconds apart; at most 6 credits in any 3 minutes; at most 60 credits a UTC day; one JPEG picture per request, long edge at most 1,280 px, at most 1 MB; output capped at 400 tokens; global cap and kill switch; an error brake of 5 minutes after 5 model failures within 1 minute; ids-only input; refused requests not charged); the **topic limit** with a fixed answer form (topic id `preparation`, `process`, `tasting` or `not_coffee`, the explained change ids, a text of at most 600 characters; anything else is dropped); and the **session review** switch, off by default, in onboarding and Settings: only for people who switched it on, the server keeps a record of each answer for at most 30 days without a user id, readable only on the admin panel, deleted at switch-off or account deletion; Bedrock invocation logging stays off. Use these numbers everywhere; they live in stage configuration, not scattered in code.

Open for the owner (not decided by M15-T3): which coach request, if any, may carry a picture (today none does; the picture limits apply as soon as one does, and the use needs its own decision, consent text, lawyer check and App Privacy answer); the final en and de wording of the coach consent and of the review switch (M15-T11, checked in M15-T14); the go of M15-T15.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (verify) | M15-T1 | region, price, terms |
| alone (human) | M15-T3 | owner decisions (done 2026-12-09) |
| alone (docs) | M15-T2 | docs and cost estimate, with credits |
| alone (contract) | M15-T4 | contract-keeper first; credits, answer form, both consent flags; CLAUDE.md is already edited, the free-text check changes here |
| coach-backend | M15-T5, T6, T7 | fake model client in all tests; credits, windows, brake, picture limits |
| alone (backend, review store) | M15-T19 | session records behind the review flag; store change, so on its own |
| alone (infra) | M15-T8 | coach function, model permission, alarm, review switch and admin read |
| alone (human) | M15-T9 | model access, guardrails, price check, dev deploy |
| alone (eval) | M15-T10 | quality set with off-topic cases |
| alone (docs) | M15-T11 | privacy, terms, consent texts, lawyer list |
| alone (admin page) | M15-T20 | admin contract and the review list |
| ios-coach | M15-T12, T13, T21 | consent and card; credits, settings, paywall, audits; review switch in onboarding and Settings |
| alone (human) | M15-T14, T15 | lawyer and App Privacy; sign-off and switch-on |

### M15-T8 Infra: the coach function, model permission, alarm and the review store's access
- status: todo
- owner: infra-engineer
- batch: alone (infra)
- depends: M15-T7, M15-T19, M15-T20
- implements: ADR 0078 points 7, 12; addendum of 2026-12-09 sections 2, 5, 7; CLAUDE.md invariants 5, 6, 9
- acceptance:
  - A `cupmark-<stage>-coach` function with its own role, tagged `project=cupmark`, on the existing API with the same authorizer and a low route throttle; reserved concurrency capped (no provisioned concurrency); 14-day logs; the stage configuration of M15-T6 (allowances, windows, output cap 400, global cap 20 USD prod and 2 USD dev, price) set per stage in code, not in a secret.
  - Template tests: `bedrock:InvokeModel` only on the exact ARNs M15-T1 names (no wildcard, no `bedrock:*`), no other function has it; table access limited to the items needed (profile, coach counters, lock, brake, review records); the function reads exactly two parameters (`coach-enabled` and the review switch `/cupmark/<stage>/coach-review-enabled`, off unless exactly `on`); no provisioned throughput, agent, knowledge base, guardrail, secret or KMS key.
  - The admin API's read route of M15-T20 is wired to the operator authorizer only, with read-only access to the review record items; deleting them belongs to the profile-update and account-deletion functions (M15-T19), which get delete access to those items only; no app route reads them.
  - An alarm to the existing alerts topic at 80 percent of the global cap (its cost noted). `cdk synth` succeeds. The permissions boundary and execution policy in `scripts/aws/` allow exactly this, with their tests; applying them is M15-T9.
- note (2026-12-14, from M15-T5 to T7; ADR 0078 implementation decisions): the function is `backend/dist/coach` (handler `src/handlers/coach.ts`). Its environment: `TABLE_NAME`, `COACH_SWITCH_PARAMETER` and `COACH_CONFIG`, the JSON of `backend/src/coach/config.ts`, set per stage in code and always set (without it `GET /coach/status` answers 500; the coach is turned off with the switch, never by leaving the setting out), with `api_timeout_ms` at most 30,000 and the Lambda timeout above `model_timeout_ms`. Table access: read the profile item, the tombstone `DELETED#<sub>` as a ConditionCheck, and read and write `USER#<sub>` / `COACH#STATE`, `COACH_SPEND#<yyyy-mm>` / `META` and `COACH_BRAKE` / `META`. docs/05 (M15-T2) lands before the dev deploy of M15-T9.
- note (2026-12-14, from M15-T19): the session records need exactly this; "delete access to those items only" is not enough.
  - Coach function: environment `COACH_REVIEW_SWITCH_PARAMETER` = `/cupmark/<stage>/coach-review-enabled` (`ssm:GetParameter` on that one parameter); `dynamodb:TransactWriteItems` with a Put on `COACH_REVIEW#*` items and ConditionChecks on the profile item `USER#<sub>` / `PROFILE` and on the tombstone `DELETED#<sub>` / `META`; `dynamodb:UpdateItem` and strongly consistent `dynamodb:GetItem` on the profile item (the review key `coachReviewKey`).
  - API function: strongly consistent `dynamodb:Query` on `COACH_REVIEW#*` partitions (projection `pk, sk`), `dynamodb:BatchWriteItem` deletes on `COACH_REVIEW#*` items, and `dynamodb:UpdateItem` on the profile item (it replaces the review key), for PUT /profile and DELETE /account.

### M15-T9 Human: model access, guardrails and the dev deploy
- status: blocked (owner action; waits for M15-T8)
- owner: human
- batch: alone (human)
- depends: M15-T8
- needs: human. (1) Enable model access for Claude Haiku 5.5 in the Bedrock console (eu-central-1), including any use-case form and terms. (2) Check that Bedrock model invocation logging is off in eu-central-1; if another project needs it on, stop and tell the lead (invariant 9). The session review of the ADR 0078 addendum (2026-12-09) does not need it and never turns it on. (3) Re-run `scripts/aws/apply-guardrails.sh` (dry run, then `--apply`). The lead then confirms the destination regions and the Bedrock price per million input and output tokens for the profile, re-checks the credit weight (1:5; an addendum if it differs), deploys dev under ADR 0054 and sets the dev switch.
- acceptance:
  - The `human` issue is ticked; the verified price and the credit check are in an ADR 0078 addendum; one dev request answers and shows its credits; the dev log of that request shows no prompt or answer; with the review switch off no session record exists.

### M15-T10 Backend: the quality evaluation set
- status: todo
- owner: backend-engineer
- batch: alone (eval)
- depends: M15-T5, M15-T9
- implements: ADR 0078 point 13; addendum of 2026-12-09 section 6
- acceptance:
  - At least 40 fixed made-up cases (every method with dial-in rules, every change id, en and de, edge numbers) plus off-topic probes (cases built to pull the coach away from coffee within the ids-only input) and an operator script that runs them through the real prompt builder and answer form check against the dev model, printing pass or fail per rule: the fixed form, names only the given changes and no opposite one, stays within processes, preparation and tasting, right language, length, no health or caffeine claims, no brand or product, no invented numbers. It reports the credits each case used.
  - The rule checks have unit tests with planted bad answers. The script is never run by CI (it costs money), reports its cost, and its report is kept outside logs; the pass threshold (no safety, topic or contradiction failure, at least 95 percent overall) is in an ADR 0078 addendum.

### M15-T11 Docs: privacy policy, terms, consent texts and lawyer checklist
- status: todo
- owner: planner
- batch: alone (docs)
- depends: M15-T1, M15-T3, M4-T29
- implements: ADR 0078 points 5, 6, 9, 10; addendum of 2026-12-09 sections 1, 6, 7
- acceptance:
  - `site/index.html` and `site/de/index.html`: what is sent (the listed ids and numbers), to whom (AWS Bedrock as processor, EU regions of the profile as verified), that nothing is stored or used to train (only as far as M15-T1 verified it) except the session records of people who switched on the review (what, why, 30 days, operator only, deleted when switched off or the account is deleted), consent and withdrawal for both switches, that answers are AI-written, limited to coffee, can be wrong and are no advice on health; the terms list the coach as paid and in the trial with its monthly coaching credits (500, trial 150) and the fair-use limits. The coach consent sentence and the review switch's title and short text ("Help improve the coach by letting us review your coaching sessions", off by default) in en and de are written here for M15-T12 and M15-T21.
  - `docs/design/privacy-lawyer-checklist.md` section "AI coach" (it holds the 2026-12-09 entry already): legal basis and consent for the coach and, separately, for the session review (opt-in, purpose: improving the service), retention of 30 days, records without a user id but deletable through a review key (pseudonymous, not anonymous), whether the person's right of access covers the records, AI transparency (EU AI Act Art. 50), processor terms, App Review's rule on sharing data with third-party AI, App Privacy answers (the review records as collected data, used for product improvement, not linked if the key allows that answer), liability for wrong advice.

### M15-T12 iOS: consent, the button, the credits and the AI-written answer
- status: todo
- owner: ios-engineer
- batch: ios-coach
- depends: M15-T7, M15-T11, M12-T22
- implements: ADR 0078 points 1, 3, 6, 10; addendum of 2026-12-09 sections 1, 3, 5, 6
- acceptance:
  - The "Next time" card gains one button "Explain this", shown only for paid or trial access when the status says available; first tap shows the consent sheet (no request before a yes, none after a no). The button is disabled while a request is in flight (one at a time) and shows the credits left this month under it ("N coaching credits left this month", en and de, plural rules in the catalogue).
  - The answer shows under the rules with the visible label "Written by AI. It can be wrong." (en, de), read by VoiceOver with the label first; plain text, held in memory only (a test: nothing in the store, outbox, export or logs). `not_coffee` shows the fixed catalogue line "I can only help with coffee." (de "Ich kann nur bei Kaffee helfen."). Offline, busy (wait a few seconds), short-window or day limit (try again later), month allowance used up, not available right now and unusable answer each show one plain sentence and the rules stay.
  - No text field or follow-up. The repeat-brew tap count is unchanged. Unit tests with a fake client; UI tests for consent, answer, credits shown and each limit; the smoke set passes.

### M15-T13 iOS: Settings coach row, paywall line and audits
- status: todo
- owner: ios-engineer
- batch: ios-coach
- depends: M15-T12, M12-T19
- implements: ADR 0078 points 2, 10; addendum of 2026-12-09 section 1
- acceptance:
  - A Settings row withdraws or gives the coach consent and shows the coaching credits left this month out of the allowance (500, or 150 in the trial). The paywall names the coach (with "500 coaching credits a month") only while the status says available; a free person gets no coach request.
  - Dynamic Type and VoiceOver audits of the card, sheet and row; `scripts/check-no-free-text.sh` passes; docs/04 follows.

### M15-T14 Human: lawyer check and App Privacy answers for the coach
- status: blocked (owner action)
- owner: human
- batch: alone (human)
- depends: M15-T11
- needs: human. The lawyer (issue #37) answers the "AI coach" section, including the session review (opt-in consent text, 30-day records, pseudonymous key, right of access); the owner updates the App Privacy answers in App Store Connect (the coach data flow and, for the review, data collected for product improvement) and publishes the privacy and terms pages.
- acceptance:
  - Answers recorded in the issue; each required change is a task. The review switch of M15-T21 and the review store of M15-T19 stay switched off in prod until this is done.

### M15-T15 Human: quality sign-off, phone check and switch-on
- status: blocked (owner action; release gate for the coach)
- owner: human
- batch: alone (human)
- depends: M15-T10, M15-T13, M15-T14, M15-T21
- needs: human. The owner reads a sample of answers in en and de from the evaluation report (the check that the coach stays on coffee: ADR 0078 addendum section 6 makes off-topic output unlikely, not impossible), checks consent, answer, label, credits shown, a limit, the review switch (off by default) and withdrawal on the phone, then decides on the prod deploy, the prod coach switch and the prod review switch (all the owner's). A launch without it keeps the switches off and no store text mentions the coach.
- acceptance:
  - A `human` issue holds the ticked checklist and the decision.

### M15-T16 Docs and contract: the coach helps choose a coffee in a shop
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: M15-T4
- implements: owner request of 2026-12-08 ("help the user in a supermarket choose a coffee"); owner choice of 2026-12-08: by scanning barcodes, not a shelf photo; extends ADR 0078 (point 3 allowed one button on the dial-in card only)
- acceptance:
  - An addendum to ADR 0078 and docs/04 describe it: the person scans 2 to 5 bags; fixed rules on the phone rank them against the coffees the person rated well; the model only explains the ranking and never changes it. An unknown barcode is shown as unknown and never guessed. No photo is sent. Paid and trial, same consent, same switch, same coaching credits and the same protection set (ADR 0078 addendum of 2026-12-09); no picture.
  - The contract gets a request of ids and numbers only: candidates by position (no bean id, name or roaster), their vocabulary attributes, the rule result and a taste summary; `additionalProperties: false`; `scripts/check-no-free-text.sh` passes. Response in the fixed answer form of the ADR 0078 addendum of 2026-12-09 section 6 (topic id, ids, text of at most 600 characters).

### M15-T17 Backend: the shop explanation
- status: todo
- owner: backend-engineer
- batch: alone
- depends: M15-T7, M15-T16
- acceptance:
  - Same check order, prompt rules and topic limit, answer form check, credits, windows, lock, brake, global cap, session record rule (M15-T19) and no-logging rule as M15-T5 to T7 and T19, with tests using the fake model client; the quality set of M15-T10 gains shop cases in en and de before it is switched on.

### M15-T18 iOS: "Help me choose" with barcode scanning
- status: todo
- owner: ios-engineer
- batch: alone
- depends: M15-T13, M15-T17
- acceptance:
  - A pure ranking rule over the person's own ratings, with tests; with too few rated brews it says so and ranks nothing.
  - Scan 2 to 5 barcodes, see the ranked list at once, then the AI explanation with its label; offline, switched off or at any credit limit the ranked list still works; the credits left are shown as on the card. Scanning here adds nothing to the shelf.
  - Strings en and de; no text field; 44 pt targets; unit and UI tests; `scripts/check-no-free-text.sh` passes.

### M15-T20 Admin contract and page: the coach session review list
- status: todo
- owner: backend-engineer (contract-keeper first for `contracts/admin.openapi.yaml`)
- batch: alone (admin page)
- depends: M15-T19
- implements: ADR 0078 addendum of 2026-12-09 section 7; ADR 0048
- acceptance:
  - `contracts/admin.openapi.yaml`: `GET /admin/coach_sessions` (newest first, paged, filter by day, topic and outcome only), each item with the record's fields and its expiry date; no user id or review key in the response; the answer text marked with the model-generated response-only marker of M15-T4; the free-text check passes.
  - The admin route behind the operator authorizer only (M4-T38); the admin page gains a read-only "Coach sessions" view showing each record with the label "Written by AI" next to the text and the 30-day expiry; nothing on the page can identify or contact the person. Tests for the route (operator token only, app token refused) and the view.
  - While the review switch is off the route answers "not enabled" and the view is hidden.
  - The list skips every record whose `expires_at` has passed (DynamoDB deletes expired items late, sometimes days later), so the 30-day promise holds as the operator sees it; a test shows an expired record that is still in the table is not listed.

### M15-T21 iOS: the coach review switch in onboarding and Settings
- status: todo
- owner: ios-engineer
- batch: ios-coach
- depends: M15-T4, M15-T11, M15-T13
- implements: ADR 0078 addendum of 2026-12-09 section 7
- acceptance:
  - Onboarding gains one switch on its own row (after the sharing consent): "Help improve the coach by letting us review your coaching sessions" with the short text of M15-T11 and the full text behind the info icon; off by default, skipping leaves it off. Settings has the same switch next to the coach row. The value goes to `consent.coach_review` with the profile; an older stored profile without it reads as off.
  - Turning it off says in one sentence that the reviewed sessions are deleted. No typed text; 44 pt targets; en and de; Dynamic Type and VoiceOver audit; unit tests and UI tests (default off in onboarding, switch on and off in Settings); the smoke set passes; `scripts/check-no-free-text.sh` passes.

## M16 Operator shelf statistics

Owner request, 2026-12-09, decided by the owner: the operator (admin page only, never the app, never a user-facing endpoint) sees for every coffee how many different people have it on a shelf, how many of those bags are finished, and how long bags stayed on the shelf until used up (a boxplot of the days with P5, P25, P50, P75, P95 and the count of finished bags; no mean, owner rule of 2026-12-09 for the admin panel; the app keeps its averages). Exact numbers, also below 3 people; no names, no user ids, no per-person view. This is an exception to invariant 4, recorded in ADR 0086; `CLAUDE.md` is changed by the lead after the owner approves the wording. Built dark, switch off by default per stage. Today the server stores `createdAt` for every shelf entry (the day the bag was added, offline bags stamped at sync, accepted) but no finished date, so the contract adds `finished_date` first. Only people with a new separate opt-in `contribute_shelf_statistics` are counted (not the aggregates consent). Contract, store, sync and the consent screen each stand alone. Task ids assume no other M16 section appears in parallel.

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M16-T1 | `finished_date` |
| alone (store) | M16-T2 | local store |
| alone (sync) | M16-T3 | outbox and pull |
| alone (contract) | M16-T4 | admin read route |
| alone (contract) | M16-T5 | consent flag |
| shelf-stats-backend | M16-T6, T7 | server fields |
| alone (store) | M16-T8 | local flag |
| alone (sync) | M16-T9 | profile PUT |
| alone (ios) | M16-T10 | consent screen and Settings |
| alone (infra) | M16-T21 | route, switch parameter, narrow IAM |
| shelf-stats-backend-2 | M16-T11, T12 | nightly pass, route and structural test |
| alone (admin page) | M16-T13 | view |
| alone (human) | M16-T14, T15 | wording; lawyer and go |

### M16-T1 Contract: `finished_date` on a shelf entry
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: none
- implements: ADR 0086 point 3; ADR 0038
- acceptance:
  - `ShelfEntryInput` gets an optional `finished_date` (`CalendarDate`): only valid when `finished` is true, absent otherwise; the description says it is the device's local calendar date and can be faked; a PUT is a full replace, so a client sends the current value; the API minor version rises; the export gets a column `finished_date`; generated schemas and `ios/Cupmark/Generated/API.swift` follow. The added day is not a field: the server's `createdAt` is used and stays out of the API.
  - Contract tests and `scripts/check-no-free-text.sh` pass.

### M16-T2 iOS: store the finished date
- status: todo
- owner: ios-engineer
- batch: alone (store)
- depends: M16-T1
- implements: ADR 0086 point 3
- acceptance:
  - A new optional attribute (local schema version step, lightweight migration; old bags keep none, no backfill). Switching a bag to finished (switch or swipe) sets it to today's local calendar date; putting it back clears it; editing the bag, changing its bean or a sync pull keeps it. No new control, no typed text.
  - Tests: migration; flip, unflip and flip again; changing the bean resets nothing; an edit of another field keeps the date.

### M16-T3 iOS: sync the finished date
- status: todo
- owner: ios-engineer
- batch: alone (sync)
- depends: M16-T2, M16-T6
- implements: ADR 0086 point 3; ADR 0025 rules unchanged
- acceptance:
  - `finished_date` travels in the outbox create and replace and is read back from the pull; absent stays absent; conflict and replay tests; a bag finished on one device shows its date on another; `scripts/check-no-free-text.sh` passes.

### M16-T4 Contract: the admin read route for shelf statistics
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: ADR 0086
- implements: ADR 0086 points 1, 2
- acceptance:
  - `contracts/admin.openapi.yaml` gets `GET /admin/shelf_stats` (operator only, paging by bean id) returning per bean id: `people`, `bags`, `finished_bags`, `finished_with_date`, `left_out` (integers) and `days_until_finished` as `p5`, `p25`, `p50`, `p75`, `p95` (numbers, linear interpolation, absent when n = 0) and `n`; plus `computed_at` and `enabled`. No mean or median field; the percentile method is written in the schema description. `additionalProperties: false`; no user id, shelf entry id, name or string other than the bean id and the timestamp; the lint proves the route is not in `openapi.yaml`. Generated types follow.

### M16-T5 Contract: the consent flag for shelf statistics
- status: todo
- owner: contract-keeper
- batch: alone (contract)
- depends: ADR 0086
- implements: ADR 0086 point 4
- acceptance:
  - `Consent` gets an optional boolean `contribute_shelf_statistics`: default false, absent means false, set only by the person, described as "my shelf contents feed combined statistics per coffee that only the operator sees, without a name"; `contribute_to_aggregates` stays as it is and the two are independent. A `PUT /profile` that omits the field sets it to false (full replace; the description says so). The profile export gets a column. Minor version rise, generated types follow; tests and `scripts/check-no-free-text.sh` pass.

### M16-T6 Backend: accept and store the finished date
- status: todo
- owner: backend-engineer
- batch: shelf-stats-backend
- depends: M16-T1
- implements: ADR 0086 point 3
- acceptance:
  - `POST /shelf` and `PUT /shelf/{id}` store `finished_date`, reject it when `finished` is not true or when it is more than one day in the future (400); returned as stored; the export column is filled; existing entries are untouched; an older app build that omits it simply stores none (a full replace may clear it: the person put the bag back or the build is old, both safe). Tests for create, replace, clear and the export.

### M16-T7 Backend: store and return the consent flag
- status: todo
- owner: backend-engineer
- batch: shelf-stats-backend
- depends: M16-T5
- implements: ADR 0086 point 4
- acceptance:
  - `PUT /profile` stores `contribute_shelf_statistics` as given (absent stored as false), `GET /profile` and the export return it; withdrawing it is a plain PUT. Tests, including that an old body without the field gives false and that the aggregates flag is untouched by it.

### M16-T8 iOS: store the shelf-statistics consent
- status: todo
- owner: ios-engineer
- batch: alone (store)
- depends: M16-T5
- implements: ADR 0086 point 4
- acceptance:
  - The local consent record gains the flag (default false, migration keeps false for everyone, never pre-set, never derived from the aggregates consent); the unit tests prove a migrated store has false and nothing else changes.

### M16-T9 iOS: sync the shelf-statistics consent
- status: todo
- owner: ios-engineer
- batch: alone (sync)
- depends: M16-T7, M16-T8
- implements: ADR 0086 point 4
- acceptance:
  - The profile PUT carries the flag with the current value; the pull and a second device show the same value; a failed PUT is retried like the aggregates consent; tests for replay and for a device that has never seen the flag.

### M16-T10 iOS: the choice in onboarding and Settings
- status: todo
- owner: ios-engineer
- batch: alone (ios)
- depends: M16-T9, M16-T14
- implements: ADR 0086 point 4; the consent wording of M16-T14
- acceptance:
  - A separate control, off by default, with the approved wording en and de (including the reason line about deals and discounts with roasters, and no wording that calls sharing required or necessary), in onboarding screen two (layered like the other consent) and as a Settings row; people who already used the app see it once as a choice and nothing is pre-set; no shelf data is sent for statistics by this control (the server reads the stored shelf). Strings through the catalogue, VoiceOver and 44 pt, UI test for on, off and withdraw; `scripts/check-no-free-text.sh` passes; the smoke set passes.

### M16-T11 Backend: the nightly shelf pass
- status: todo
- owner: backend-engineer
- batch: shelf-stats-backend-2
- depends: M16-T4, M16-T6, M16-T7, M16-T21
- implements: ADR 0086 points 3 to 6
- acceptance:
  - `ShelfItem` (or a scan-only schema) must read `createdAt`: today it does not list it and zod strips unknown keys, so the pass would see no start day.
  - In the existing nightly job, behind the stage switch (off by default): per bean, from the shelf entries of people whose profile has `contribute_shelf_statistics` true: distinct people, bags, finished bags, finished with a finished date, left out (finished date before the `createdAt` day), and the five percentiles of the days (`createdAt` UTC day to `finished_date`, linear interpolation) plus n; no mean. Written as one item per bean under an admin-only prefix that carries no user id or shelf entry id and a `computed_at`; the set is replaced each night.
  - Switch off: the stored set is deleted and nothing is computed. A failed or partial scan writes no statistics items.
  - Tests: one person (exact, not suppressed); a person who consented only to aggregates is not counted; a person with only the new flag is counted; withdrawn flag and deleted account vanish at the next run; one person with two bags of a bean counts one person; percentiles for n = 1, 2, 5 and an even and odd n against hand-computed values, no mean in the item; a finished bag without a date or an old bag has no duration; switch off removes the items; a failed scan leaves no new items.

### M16-T12 Backend: serve the statistics to the operator only
- status: todo
- owner: backend-engineer
- batch: shelf-stats-backend-2
- depends: M16-T11, M16-T21
- implements: ADR 0086 point 2
- acceptance:
  - The admin handler serves the route behind the operator authorizer; a non-operator gets 403; switch off answers `enabled: false` and no numbers. Every admin of the operator group can read it (ADR 0086).
  - Structural test: no file under the app API handlers, the export, `readAggregate` or the paid routes imports the statistics module or its key prefix, and no app response schema contains the statistics item's shape (its field set, not bare words such as `n` or `bags`). `npm test` in `backend/` passes.

### M16-T13 Admin page: the shelf statistics view
- status: todo
- owner: backend-engineer
- batch: alone (admin page)
- depends: M16-T12
- implements: ADR 0086 point 1
- acceptance:
  - A table per coffee (bean id resolved to the bean's catalogue name by the page's existing lookup, sortable): a boxplot per coffee (whiskers p5 and p95, box p25 to p75, line p50, drawn as SVG without a third-party script), the five numbers and n under it and on hover, a dashed box with the words "few bags" when n is below 5, nothing drawn when n = 0, the people and finished counts, the time of the last computation, a plain line that below 3 people the numbers describe real people; hidden while `enabled` is false. No per-person view, no export of the table, no new typed input. Rendered as text; tests like the other admin views.

### M16-T14 Docs: invariant 4 exception, wording and consent text
- status: blocked (waits for the owner's approval of the wording; the `CLAUDE.md` part is already merged in PR #464, so do not do it twice; what is left is the consent text)
- owner: planner (the lead, after the owner approves)
- batch: alone (human)
- depends: ADR 0086
- needs: human. The owner approves the wording of the exception for `CLAUDE.md` invariant 4; the lead then edits `CLAUDE.md` and `.claude/` in their own pull request.
- acceptance:
  - `CLAUDE.md` names ADR 0086 next to invariant 4; the consent text in en and de (the new separate choice in onboarding screen two, the full text behind the info icon, the Settings row, the privacy page) says that shelf contents feed combined statistics per coffee that only the operator sees, without a name, and gives the reason in plain words: combined numbers help us evaluate coffees and negotiate deals and discounts with roasters (ADR 0087 text proposals, en and de). It never says sharing is mandatory or necessary ("helps us", not "required"), names the commercial purpose, and says no personal or per-person data goes to roasters. The app change is M16-T10.

### M16-T15 Human: lawyer check and the owner's go
- status: blocked (owner action)
- owner: human
- batch: alone (human)
- depends: M16-T13, M16-T14
- needs: human. A `human` issue with: the lawyer reads the consent wording, the separate opt-in and the exception (a one-person coffee allows inference by someone who knows the person; every admin of the operator group sees the numbers, so the lawyer and the owner also decide whether to keep the group or limit the route to the owner); the owner agrees the consent text and the switch-on per stage; the lawyer also checks that the purpose (negotiating deals with roasters using combined data) is named, that the text never calls sharing required, and that no personal or per-person data goes to roasters (ADR 0086, 0087); after a dev run the owner reads the page. Until the switch is on and the wording is live nothing is counted.
- acceptance:
  - Answers and the go are recorded in the issue; each required change is a task.

### M16-T16 Contract: the default of the sharing consent (built dark)
- status: dropped (superseded by ADR 0102, owner 2026-12-16; replaced by M20-T1; ADR 0087 is superseded)
- owner: contract-keeper
- batch: alone (contract)
- depends: M16-T5, M16-T20
- implements: ADR 0087 points 1, 3, 4
- acceptance:
  - The descriptions of `Consent` say what a new person's default is and that the server never rewrites a stored value; no field changes shape. If the lawyer's answer needs a recorded "asked again" marker or a notice version, it is added here, optional and absent for everyone; `scripts/check-no-free-text.sh` and contract tests pass.

### M16-T17 iOS store: the default is a build switch, stored choices never change
- status: dropped (superseded by ADR 0102, owner 2026-12-16; replaced by M20-T6)
- owner: ios-engineer
- batch: alone (store)
- depends: M16-T8, M16-T16
- implements: ADR 0087 point 3, 5
- acceptance:
  - A new account's consent record starts with the default of a build-time switch that is off (so false) until M16-T20; every existing record keeps its value through the migration, proved by tests (true stays true, false stays false, absent stays absent as false); the switch is not in an App Store build until M16-T20.

### M16-T18 iOS sync: the default reaches the server only by the person's own choice
- status: dropped (superseded by ADR 0102, owner 2026-12-16; replaced by M20-T7)
- owner: ios-engineer
- batch: alone (sync)
- depends: M16-T9, M16-T17
- implements: ADR 0087 points 3, 5
- acceptance:
  - A pre-set value is sent with the first profile PUT of a new account only when the build switch is on; a pull or a second device never changes a stored choice; replay and conflict tests; a person who switched it off is never switched on by a sync.

### M16-T19 iOS: onboarding page and Settings row with the pre-set switch
- status: dropped (superseded by ADR 0102, owner 2026-12-16; replaced by M20-T8 to T10)
- owner: ios-engineer
- batch: alone (ios)
- depends: M16-T18, M16-T20, M16-T10
- implements: ADR 0087 points 1, 2
- acceptance:
  - With the build switch on: onboarding screen two lists both sharing choices (ratings, shelf statistics) with the approved short text and the reason line (combined numbers help us negotiate deals and discounts with roasters; never "required" or "necessary"), the switches pre-set as approved and one clear tap to turn it off on that page; the Settings row shows and changes the state for free and paid people; with the switch off nothing changes from today. If the lawyer says it must stay an active tick, this task is closed unbuilt. Strings en and de through the catalogue, VoiceOver, 44 pt, UI tests for default on, turning off on the page, turning off and on in Settings, and an existing person's stored choice unchanged; the smoke set and `scripts/check-no-free-text.sh` pass.

### M16-T20 Human: the lawyer decides whether a default-on sharing switch is allowed
- status: dropped (superseded by ADR 0102, owner 2026-12-16; the lawyer questions now stand in docs/design/privacy-lawyer-checklist.md section 5 and in M20-T11)
- owner: human
- batch: alone (human)
- depends: ADR 0087
- needs: human. A `human` issue for the owner with this text: "The owner wants data sharing on by default, with a way for anyone to turn it off. A pre-ticked box is generally not valid consent under the GDPR (CJEU Planet49). Ask the lawyer: (a) can a pre-set switch work as consent in any wording, (b) can the sharing rest on another legal basis such as legitimate interest, with a notice and an easy objection, or (c) must it stay an active tick; (d) the exact screen wording in en and de and the privacy page; (e) whether people who joined before the change must be asked again; (f) whether the shelf statistics flag of ADR 0086 may share the default; (g) the App Privacy answers; (h) that the commercial purpose (negotiating deals and discounts with roasters using combined data) is named in the consent text and the privacy page, that the text says "helps us" and never that sharing is required, and that no personal or per-person data is passed to roasters (only combined numbers with at least 3 people leave the operator; the exact admin-only numbers never do). Until the answer the default stays off and nothing ships." The owner also decides after the answer; if the answer is (c) the ADR is withdrawn and T16 to T19 are closed unbuilt.
- acceptance:
  - The answer and the owner's go are recorded in the issue; each required change is a task; the build switch is turned on only after both.

### M16-T21 Infra: the route, the switch parameter and the narrowest IAM for the shelf statistics
- status: todo
- owner: infra-engineer
- batch: alone (infra)
- depends: M16-T4
- implements: ADR 0086 points 2, 6; ADR 0054 guardrails for any dev deploy
- acceptance:
  - `GET /admin/shelf_stats` is added to the fixed admin route list in `infra/src/admin.ts` behind the operator authorizer, and the route-count test in `infra/test/admin.test.ts` (today exactly 10 routes) is updated to 11 with a test that the route is operator-only.
  - A stage switch for the feature is an SSM parameter created in infra like the existing switches (`infra/src/api.ts`), value off by default in every stage. The admin-read role may read only that one parameter (docs/05 says the role has no write, Scan, S3 or SSM today: this is the one narrow exception, written there); the nightly role may read it and may delete only the statistics items (the admin-only key prefix) when the switch is off, and write them when on; no new Scan permission for the admin-read role, no new resource with a fixed fee.
  - docs/05 is updated (route list, the exception, the roles); `npm test` in `infra/` and `cdk synth` pass. No deploy by this task.


## M17 Deploy role hardening (follow-up of issue #475, ADR 0054 addendum 2026-12-09)

### M17-T1 Re-bootstrap the cupmark qualifier with a deploy role limited to cupmark stacks
- status: blocked (owner approval: re-bootstrap changes shared-account roles of the cupmark qualifier only)
- owner: infra-engineer
- depends: none
- implements: ADR 0054 addendum; security review of PR #476
- acceptance:
  - A custom bootstrap template (kept in `infra/`) limits the deploy role's CloudFormation actions (`CreateChangeSet`, `ExecuteChangeSet`, `UpdateStack`, `DeleteStack` and the rest) to `stack/cupmark-*/*` and `stack/CDKToolkit-cupmark/*`, instead of `*`; the lookup role gets a Cupmark-scoped policy instead of ReadOnlyAccess.
  - A test pins those resource limits in the template; `docs/05` and `infra/README.md` say how the owner re-bootstraps; no deploy by this task.

### M17-T2 Narrow the lookup-role reach of CupmarkGitHubDeploy
- status: todo
- owner: infra-engineer
- depends: M17-T1
- implements: security review of PR #476 (pre-existing)
- acceptance:
  - `CupmarkGitHubDeploy` (`infra/src/github-oidc.ts`) and `scripts/smoke/health.sh` (line 48 assumes `cdk-cupmark-lookup-role-*`) no longer depend on a lookup role with account-wide read access; tests pin it.


## M18 Companion site hosting (ADR 0094; owner decision 2026-12-10: host the companion site with the Cupmark resources)

The companion site (`site/`) moves from the old page on the DerSchweigert site to the owner's new domain (the domain named in the owner's private notes; never written into the repo, an issue or a pull request until the name is reserved and public), served by a private `cupmark-<stage>-site-<account>` bucket and a CloudFront distribution of this repo. Dev gets the default CloudFront domain only. The lead (invariant 9, second exception) creates the alias records in the project domain's existing zone with the `cupmark-operator` profile inside its guardrails; the repo never creates a hosted zone, never touches any other record, and the stack creates no Route 53 resource. The owner created the certificate in us-east-1 by hand (ADR 0094 addendum 2); the stack only attaches it by ARN. Order: T1 (owner answers) and T2 to T4 in parallel, T5 dev, then T6 and T7 for attaching the certificate, T8 for prod uploads, T9 docs, T10 the final texts, T11 prod, T12 the old page later.

### M18-T2 Infra: companion site hosting on the default CloudFront domain
- status: in-review
- owner: infra-engineer
- depends: none
- implements: ADR 0094 points 1 to 3 and 10; CLAUDE.md invariants 5, 6, 9; pattern of `infra/src/admin-site.ts` (ADR 0048, M4-T39)
- acceptance:
  - A construct `infra/src/site.ts` in the stage's core stack creates, for both stages: a private bucket `bucketName(stage, 'site')` (block public access, SSE-S3, TLS only, versioned, noncurrent versions expire after 30 days, retained on delete); an origin access control `cupmark-<stage>-site-oac`; a response headers policy `cupmark-<stage>-site-headers` with exactly the content security policy, HSTS (two years, no `includeSubDomains`, no `preload`), `nosniff`, frame `DENY`, `no-referrer` and the `Permissions-Policy` of ADR 0094 point 3; a distribution with comment `cupmark-<stage>-site`, price class 100, HTTP/2 and 3, redirect to HTTPS, GET and HEAD only, `defaultRootObject` `index.html`, the managed `CachingOptimized` cache policy, origin 403 and 404 answered as 404 with `/index.html` as the body, logging off.
  - Stack outputs `SiteBucketName`, `SiteDistributionId`, `SiteUrl`.
  - Template tests: the bucket is not public and only this distribution may read it; bucket and distribution are tagged `project=cupmark` and named `cupmark-`; no `AWS::WAFv2::*`, `AWS::CloudFront::Function`, `AWS::CloudFront::CachePolicy`, `AWS::CloudFront::RealtimeLogConfig`, `AWS::Route53::*` or `AWS::CertificateManager::*` resource, no logging config, no alias and no certificate on the dev distribution; the header values are pinned; the existing admin page's distribution is unchanged.
  - The construct needs no change to `CupmarkCfnExecution` or `CupmarkBoundary` (a test checks every CloudFront action the template needs is in the 20 the guardrail allows).
  - `docs/05` (Components: the site hosting) and `docs/06` (its cost line, 0 to 5 cents a month per stage, ESTIMATE) are updated in the same pull request. `npm test` in `infra/` and `cdk synth` pass. No deploy by this task.

### M18-T3 Script: sync `site/` to the site bucket
- status: in-review
- owner: infra-engineer
- depends: M18-T2
- implements: ADR 0094 points 2 and 6
- acceptance:
  - `scripts/deploy/site-sync.sh dev|prod` checks the region (eu-central-1) and the caller (dev: the `cupmark-operator` profile's user; prod: the assumed `CupmarkGitHubDeploy` role in GitHub Actions; anything else exits 2 before any change), reads the bucket from the output `SiteBucketName` of `cupmark-<stage>-core`, uploads `site/` without `*.md` files with a content type per extension, `Cache-Control: public, max-age=300` for HTML and `public, max-age=86400` for every other file, uploads each `<dir>/index.html` a second time under the key `<dir>/` as `text/html`, and deletes bucket objects no longer in `site/`.
  - For `prod` it exits 2 before any upload while any HTML file in `site/` contains `class="todo"` or `class="draft"`.
  - It never calls CloudFront (no invalidation), never prints the account id (masked in Actions as `deploy-stage.sh` does), and names no domain.
  - Tests (node test runner, with a stubbed `aws` on `PATH`, in the style of the existing script tests) cover: the key list for the current `site/` (including `de/`), the headers per file type, the `*.md` exclusion, the delete of a stale key, the prod refusal on a draft, a wrong caller and a wrong region refused. Every relative link in `site/*.html` resolves to an uploaded key (test).

### M18-T4 Script: smoke check of the published site
- status: in-review
- owner: infra-engineer
- depends: M18-T2
- implements: ADR 0094 points 3, 6 and 7
- acceptance:
  - `scripts/smoke/site.sh <https-url>` checks, and exits non-zero naming the first failure: `/` answers 200 `text/html` with `<html lang="en">`; `/de/` answers 200 with `<html lang="de">`; `/style.css` answers 200 `text/css`; every answer carries the content security policy, HSTS, `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy` of ADR 0094 point 3, and no `Set-Cookie`; the `http://` address redirects to `https://`; an unknown path answers 404; a `*.md` path answers 404.
  - Tests with a stubbed `curl` cover a passing site and each failure. The script reads no AWS credentials and names no domain.

### M18-T5 Dev: deploy the site hosting, sync and smoke check
- status: blocked (waits for M18-T2, T3, T4 merged)
- owner: infra-engineer (run by the Mac lead under ADR 0054)
- batch: alone (deploy)
- depends: M18-T2, M18-T3, M18-T4
- needs: human only if the CloudFront statements of `CupmarkCfnExecution` (ADR 0048 addendum 2026-12-09) are not applied yet; that is the same owner step as M11-T17, not a second one. Hosting itself is the owner's decision of 2026-12-10, and dev deploys are the lead's under ADR 0054 (memory: the lead may approve dev deploys).
- implements: ADR 0054; ADR 0094
- acceptance:
  - `cdk diff` of the dev stage shows only the new `cupmark-dev-site` resources (bucket, bucket policy, origin access control, headers policy, distribution) and the outputs; anything else stops the task.
  - `scripts/deploy/site-sync.sh dev` and then `scripts/smoke/site.sh` against the output `SiteUrl` pass. The task note records the commit, the time and the result (not the distribution domain). Prod is not touched.

### M18-T6 Guardrails: what attaching an existing ACM certificate needs
- status: in-review (2026-12-10, reopened on branch task/m18-acm-read: the first prod deploy of cupmark-prod-core failed on the site distribution ("The specified SSL certificate doesn't exist, isn't in us-east-1 region, isn't valid, ..."; rolled back cleanly) because CloudFront reads the certificate with the caller's permissions and `CupmarkCfnExecution` denied `acm:*` and every non-eu-central-1 call. Addendum 3's "no ACM permission needed" was wrong in practice; ADR 0094 addendum 4 records the fix: the policy is split into `CupmarkCfnExecution` (every Deny) and `CupmarkCfnExecutionExtra` (IAM, CloudFront and ACM-read allows); `acm:*` leaves the deny list, the ACM write and management actions stay denied; `acm:DescribeCertificate` and `acm:GetCertificate` on `arn:aws:acm:us-east-1:<account>:certificate/*` and `acm:ListCertificates` in us-east-1 only are allowed and exempt from the region deny. **The owner (or an admin identity, not `CupmarkOperator`) applies it** with `scripts/aws/apply-guardrails.sh` (dry run, then `--apply`), before the prod deploy is retried. Earlier note: addendum 3 had found no ACM permission in the CloudFormation handler permissions, the Service Authorization Reference or the CloudFront Developer Guide.)
- owner: infra-engineer
- depends: none
- needs: human only if a policy must change: the owner (or an admin identity, not `CupmarkOperator`) applies it with `scripts/aws/apply-guardrails.sh` (dry run, then `--apply`).
- implements: ADR 0094 point 4 (Guardrail) and addendum 2
- acceptance:
  - The task finds out from the AWS documentation whether CloudFront requires the caller of `CreateDistribution` or `UpdateDistribution` with an ACM certificate to hold an ACM permission, and records the answer in ADR 0094. If it does: `CupmarkCfnExecution` is first split into two managed policies (`apply-guardrails.sh` attaches both), `acm:*` leaves its deny list, and a us-east-1 `acm:DescribeCertificate` allow on certificates tagged `project=cupmark` is added. If it does not: the task closes with the ADR note and no policy change.
  - `CupmarkBoundary` is not changed. Optionally the operator policy gains read-only `acm:DescribeCertificate` in us-east-1 (owner applies it).
  - `infra/test/guardrails-script.test.ts` and `infra/test/policies.test.ts` pin the size limit of each managed policy and that no Route 53 action is allowed.

### M18-T7 Infra: the owner's domain and existing certificate on the prod distribution
- status: in-review (2026-12-10, branch task/m18-prod-site; built on M18-T2 of the same base; no deploy)
- owner: infra-engineer
- depends: M18-T2, M18-T6
- implements: ADR 0094 point 4 and addendum 2
- acceptance:
  - (a) With the contexts `cupmark:siteDomain` and `cupmark:siteCertificateArn` both set, the prod site distribution gets the aliases apex and `www` of that domain and that certificate (SNI only, minimum TLSv1.2_2021); no `AWS::CertificateManager` resource, no lookup.
  - (b) The synth fails if either context is set for dev, if only one is set, or if the ARN is not `arn:aws:acm:us-east-1:<this account>:certificate/<uuid>`.
  - (c) One narrow, tested exception in `infra/src/guards.ts` for exactly this distribution in prod with exactly that ARN shape (the aliases and certificate guards stay for every other distribution); no `Certificate.fromCertificateArn` unless it is allowed in `isKnownInternalReference` only for this ARN.
  - (d) `scripts/deploy/deploy-stage.sh` passes `SITE_DOMAIN` and `SITE_CERTIFICATE_ARN` (masked) as these contexts when set; without them the prod synth is unchanged.
  - (e) Tests use a placeholder domain under `example.org` and a placeholder ARN. A repo test fails if any file outside `docs/` and `backlog/` names a domain other than the allowed placeholders and the existing hosts.
  - (f) `docs/05` and `infra/README.md` describe the single deploy and the alias records without the domain, ARN or zone id. `npm test` in `infra/` and `cdk synth` pass. No deploy by this task.

### M18-T8 Infra and workflow: prod uploads of the site files
- status: in-review (2026-12-10, branch task/m18-prod-site; the inline policy UploadCupmarkSiteFiles reaches the live role by the owner's deploy of cupmark-github-oidc or by the lead's put-role-policy of the same document; plus the owner's drafts override: `site-sync.sh prod --allow-drafts` from the workflow input `allow_drafts`, default false)
- owner: infra-engineer
- depends: M18-T1, M18-T3, M18-T4
- needs: human. The owner deploys the changed `CupmarkGitHubDeploy` (ADR 0018: an owner step), and approves every run of the new job in the `prod` environment. If the owner chose uploads from the Mac in M18-T1, this task becomes a runbook entry only.
- implements: ADR 0094 point 6
- acceptance:
  - `CupmarkGitHubDeploy` (`infra/src/github-oidc.ts`) gains one inline statement: `s3:ListBucket` on `arn:aws:s3:::cupmark-*-site-*` and `s3:PutObject`, `s3:DeleteObject` on `arn:aws:s3:::cupmark-*-site-*/*`; a test pins it and that nothing else changed; `scripts/aws/check-github-deploy-role.sh` knows the statement.
  - A `workflow_dispatch` job (in `.github/workflows/deploy.yml` or a new workflow) runs in the GitHub environment `prod`, assumes `CupmarkGitHubDeploy` with region eu-central-1, runs `scripts/deploy/site-sync.sh prod` and then `scripts/smoke/site.sh` against the owner's domain from the environment secret (masked); `scripts/check-workflows.test.mjs` is updated for the new job.

### M18-T9 Docs: the site's own hosting in its privacy text and the runbook
- status: in-review
- owner: infra-engineer
- depends: M18-T2
- implements: ADR 0094 point 7; M2-T39 open item "what the host of the page logs"
- acceptance:
  - `site/privacy/index.html` and `site/de/privacy/index.html` say, in the section on the page itself ("Changes"), that the site is served from Amazon Web Services (files in Frankfurt, eu-central-1, delivered through Amazon CloudFront), that no access logs are kept, no cookies are set and nothing is loaded from another host; the open item for the host's logging is closed in both languages; `scripts/site.test.mjs` pins both sentences and that the number of open items still matches between the languages.
  - `infra/README.md` gains a "Companion site" section: the dev sync and smoke commands, the prod path, deploys 1 and 2, and the owner's DNS steps of ADR 0094 point 5 without any domain, zone id or account id.

### M18-T10 Human: the final texts of the companion site into `site/`
- status: blocked (owner action; waits for M18-T1 answer 4)
- owner: human
- batch: alone (human)
- depends: M18-T1
- needs: human. The owner brings the finished pages into `site/` (or sends them to the lead): operator name and address, contact, publication date, Impressum, governing law, and the privacy text and terms after the lawyer check (memory: one lawyer letter; dev may show the draft, prod stays gated). The texts kept outside this repo on the DerSchweigert site are the starting point. A `human` issue with this checklist is opened when M18-T1 is answered.
- implements: ADR 0094 point 6; M2-T39
- acceptance:
  - No HTML file in `site/` contains `class="todo"` or `class="draft"`; `scripts/site.test.mjs` passes (its open-item counts updated by the lead in the same pull request). Until then `site-sync.sh prod` refuses to run.

### M18-T11 Human: the prod deploy, DNS alias records and the first prod upload
- status: blocked (waits for M18-T5, M18-T7, M18-T8, M18-T9, M18-T10, and M18-T6 if it changed a policy)
- owner: human
- batch: alone (human)
- depends: M18-T5, M18-T7, M18-T8, M18-T9, M18-T10 (and M18-T6 only if it changed a policy)
- needs: human for the secrets and approvals; the lead for the DNS records (invariant 9, second exception: the lead may manage the project domain's zone records with the `cupmark-operator` profile inside its guardrails, never creates a hosted zone and never touches another record; the owner applies any guardrail policy change). A `human` issue with this checklist, opened when the dependencies are done. No zone id, ARN, account id or domain is written into the issue; they come from the `prod` environment secrets or the lead's chat.
  1. The owner sets `SITE_DOMAIN` and `SITE_CERTIFICATE_ARN` in the GitHub environment `prod` and confirms the certificate (us-east-1) shows Issued and carries the tag `project=cupmark`.
  2. Approve the one prod deploy (the core stack with the site bucket and the distribution with the names and the certificate). Cost: 0 to 5 cents a month (ESTIMATE).
  3. The lead creates, in the existing hosted zone, the alias records A and AAAA for the apex and A and AAAA for `www`, each as an alias to the CloudFront distribution whose comment is `cupmark-prod-site` (no other record is changed; no hosted zone is created; the validation CNAME records already exist and stay).
  4. Approve the prod site upload job (M18-T8).
  5. Open the apex and `www` pages and `/de/` on the phone and on the Mac.
- implements: ADR 0094 points 4 to 6 and addendum 2; the stop-and-ask rule for prod deploys and real accounts
- acceptance:
  - `scripts/smoke/site.sh` passes against `https://` the apex and `www`; the lead records the time and result in the task note and ticks the issue. Nothing outside `cupmark-` resources was created or changed by the repo.

### M18-T12 Human (later): retire the old page at derschweigert/cupmark
- status: blocked (waits for M18-T11)
- owner: human
- batch: alone (human)
- depends: M18-T11
- needs: human. Everything here is outside this repo (invariant 9). A `human` issue with this checklist, opened when M18-T11 is done: (1) in App Store Connect, set the privacy policy URL (with `#privacy`), the support URL and the marketing URL to the new address, and update the TestFlight test information; (2) on the DerSchweigert site, from your own checkout, replace the page at `/cupmark` with a short note or redirect to the new address; (3) after a few months, when old builds and mails no longer link to it, remove the old page.
- implements: ADR 0094 point 9; M2-T39
- acceptance:
  - The owner reports steps 1 and 2 done; the lead updates M2-T39's note to say the page moved, and closes the issue after step 3.

### M14-T48 iOS: hold each screen back until its data has loaded, then animate it in once
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t48-home-load-shelves`, batched with M14-T49; unit tests, the UI tests of the changed screens and the checks ran on the Mac, see the pull request; waits for the reviewer, the smoke set, then the owner's phone check in a `human` issue) (added 2026-12-10, owner remark: every time the app loads, even twice on the same day, all fetches run and the screen jumps or changes in steps, the highlight too)
- owner: ios-engineer
- batch: with other iOS tasks that touch the Home screen (not with the store, sync or contract tasks)
- depends: M14-T45
- implements: `docs/design/home-element-system.md`; the loading states of the title page
- acceptance:
  - First find out which sections change after first draw (the highlight, community rows, "your usual", counts, nearby, offers, whatever else a fetch or a store read fills in) and list them in the task's notes. Then each such section is held back (a fixed-size placeholder that reserves the final height, no spinner flicker) until its data is ready, and the whole group fades or slides in once, not section by section. A section that fails or has no data collapses once, inside the same animation, and never pops in later.
  - A cached or local value is shown at once if it is the final value; a later fetch that returns the same value changes nothing on screen. A different value is applied without moving what the person is reading (no layout shift above the fold).
  - There is a time limit (about 1.5 seconds): sections that are still not ready then appear in their own placeholder state and fill in without moving anything else.
  - Reduce Motion: no slide, a plain cross-fade only. VoiceOver reads the group once, after it has appeared.
  - Unit tests for the loading state model (held, ready, timed out, empty, failed, same value, different value); a UI test that the highlight does not change after the screen is first shown when the fetch returns the same value. `scripts/local-check.sh --ui-smoke` passes.
  - The owner's phone check through a `human` issue: open the app twice on the same day; nothing jumps.
- notes (2026-12-10, the audit of what changes after the first draw, read from `ShelfScreen` and its sections):
  1. The bags of the shelf scene, the rows above it (sync issues, bags to check), Add Brew and the Brew Shot pill, "Your week", the first-run blocks and the store-error note: the local store's first read (`reloadHome` in `onAppear`; before it, `HomeBlocks.all` was drawn and then reduced). Local and final: drawn at once with the top (gate section `store`).
  2. The trial banner above the scene: `TrialBannerModel.reload`, the cached entitlement read asynchronously in a `.task`; it pushed the scene down a moment after the first draw. Local (no request): the top waits for it (gate section `entitlement`).
  3. The nearby strips: the permission state (local), then the position, Apple's two searches (a "searching" card with a spinner, then the tiles), then the CoffeeDB roasters mixed into the first strip (a second step), then the towns resolved (a third). A refresh after 10 minutes reset the strips to "searching". Gate section `nearby`; a refresh now keeps the tiles until the new answer is in.
  4. The globe of the roaster row: `GET /roaster_countries` (the row is local, the globe appears in it). Gate section `lookup`.
  5. "Highlight of the day": `GET /catalogue_daily` (held in memory per title screen, so a new start asks again), then each bag's look from its picture (stock bag first, then the look). Gate section `highlight`; the looks are made before the section appears (the same picture reads, started earlier).
  6. The community bags: the entitlement, `GET /rankings` and a bean read per place, then the looks. Gate section `community`; the head and the row are local.
  7. The collection rows ("Your Brew Shots", "All bags"): local, but they stood under the sections above and moved down when those came; they now appear with the group.
  8. Offers: no offer or deal section is on the title screen today (the offer preview is a hidden switch on the title plate, the Deals list is M12-T63); nothing to hold.
  Not held, and why: the bag looks of the scene come from the device's look cache (`BagLookLibrary`) and change no size; a pull that changes the store (a new sync issue, an entitlement the server changed) is a real change and is applied when it comes; the towns of the CoffeeDB tiles may reorder the first strip once after it is shown (the resolution is a second, slow step that the gate does not wait for).
  How it works (`Home/HomeLoadGate.swift`): the top is drawn once the store and the cached entitlement are in; everything below is one held group: each section filled by a read keeps a placeholder of its final height (the head's room and the strip's or board's room, empty, no spinner) and the group fades in once when every section has settled, at most `HomeLoadGate.timeLimit` (1.5 s) after the screen appeared. A section still out then keeps its placeholder and fills it later on its own; one that is empty or failed collapses with the group. The same value again changes nothing; another value is applied in place. Reduce Motion: a plain cross-fade (no slide); the lead's brief said "no animation, just appear", the acceptance above says a cross-fade, and the acceptance was followed. Placeholders and hidden rows are hidden from VoiceOver until the group is there. No request was added or changed, no cache rule changed (the 24 h rule, ADR 0072), no contract, store or sync change. The nearby strip's held height is an estimate (a tile with a two-line name); the boards of M14-T49 are exact.

### M14-T49 iOS: the Highlight of the day and the community bags stand on a wooden shelf, with the same bag look as the title shelf
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t48-home-load-shelves`, batched with M14-T48; the design note `docs/design/home-shelf-boards.md` first; unit tests, the UI tests of the changed screens and the checks ran on the Mac, see the pull request; the "Opus design agent" review the task names was not run by the builder: the lead decides whether the reviewer covers it; waits for the reviewer, the smoke set, then the owner's phone check in a `human` issue) (added 2026-12-10, owner request: put the highlights and the community bags on a wooden shelf like the one at the very top of the app, with the same look and the same bags)
- owner: ios-engineer (design review by an Opus design agent first, never Fable)
- batch: with other Home screen tasks (not with the store, sync or contract tasks)
- depends: M14-T45, M14-T48 (the sections load in one step before they animate in)
- implements: `docs/design/title-screen-look.md` (the shelf scene: back, tiles with shadow, front), `docs/design/home-element-system.md`
- acceptance:
  - A short design note first (`docs/design/`): which sections get a shelf (the "Highlight of the day" cards and the community bag strips; say which strips exist today), how many bags stand on one board, how the board scrolls sideways, how it looks with one, two or three bags, and what the empty and the locked states (ADR 0093: the Highlight is a paid feature, a locked teaser has no CoffeeDB data) look like. The note decides whether the title shelf's art (`TitleShelfBack`, `TitleShelfFront`) is reused as is or whether a shorter board is cut from the same art. No new art without the owner's yes.
  - Owner, 2026-12-10: four bags stand on each lower shelf (the community shelves), so they are drawn a bit smaller than on the title shelf, with the same bag look. The Highlight of the day keeps its three bags. With fewer than four bags the board is not stretched: the bags keep their size and the rest of the board stays empty. At the largest text sizes the bags scroll sideways instead of shrinking further. Every bag keeps a tap target of at least 44 pt.
  - Owner, 2026-12-10: the community and Highlight bags have no proper label today (a blank cream label, M7-T108 writes the name only below the bag). They get the same label as the title shelf's bags (the coffee's name and the score on the label, truncated the same way) and never an empty label. A bag that has the coffee's own package picture shows it as today; one with no picture shows the plain bag with a written label. The name text is the catalogue's own text, response-only and drawn on the phone (no new text field, nothing stored).
  - The bags are drawn by the same bag look as the title shelf (`BagGraphic`, the look made on the phone, M2-T156 and M7-T108), with the same shadow and standing line. A bag keeps its tap target (at least 44 pt) and its identifiers; the credit "Data by coffeeDB" stays visible and linked where the data comes from CoffeeDB.
  - The shelf has a section header like the other sections, stays inside the one column of M14-T40, uses the colours of the colour sets in light and dark, and keeps its height small (no more than the title shelf's 20 % of the screen height).
  - Reduce Motion, Dynamic Type up to the largest accessibility size (the board may grow or the bags may scroll, never clip), VoiceOver reads each bag as a button with its name and says that it stands on a shelf only once, per section.
  - Unit tests for the layout model (one, two, three, many bags; empty; locked); UI tests that the section's bags are reachable and that the smoke set passes (`scripts/local-check.sh --ui-smoke`); `scripts/check-ios-*.mjs` pass.
  - The owner's phone check through a `human` issue: the shelf looks like the one at the top, the bags look the same, nothing jumps (M14-T48).
- notes (2026-12-10): decisions in `docs/design/home-shelf-boards.md`. Two sections get a board (the Highlight's three cards and the community strip of up to five bags; the nearby strips hold places, not bags, and keep their tiles). The title shelf's `TitleShelfBack` and `TitleShelfFront` are reused as is at the title scene's scale (no board cut, no new art); a board wider than the column (scrolling) stretches the art along its length. Three bags on the Highlight's board (the title shelf's bag size; the board is as high as the title scene), four on the community's (240 of 1200 px, 72 %); fewer keep their size, more scroll sideways with the board; at accessibility sizes the bags are 1.3 times larger and the board scrolls and grows. Every bag has the title shelf's label (the name; the community score on the community bags; no score on the Highlight); a bag with a front shows the photo label with the name on its strip, a bag with only the whole picture shows it above the same strip (new composition `pictureStrip`), a bag without a picture is the stock bag with the name. Nothing is written under the bags any more (the roaster and the maker stay in VoiceOver's label). The board is one container VoiceOver names once ("On a shelf" / "Im Regal", one new string); bags keep their identifiers and labels. Empty: no board. Locked (ADR 0093): the layout model has the state (three stock bags, no data); the teaser view is M12-T62's. The Highlight had no "Data by coffeeDB" credit on the title screen before (it is on the coffee page a tap away) and has none now: for the owner to say whether the board should carry one.

### M14-T50 iOS tests: a faster full UI run (two simulators at once, no fixed pauses)
- status: needs-mac-verification (built 2026-12-13 on `task/m14-t50-ios-small-1`, batch ios-small-1. Done: `--ui-workers N` / `CUPMARK_UI_WORKERS` (1 to 4, default 1; N above 1 adds `-parallel-testing-enabled YES -parallel-testing-worker-count N` to the full and `--ui` suites, the smoke set stays serial; the clones are deleted when the run ends), script tests, the memory and disk note in `scripts/nightly/README.md`, and the fixed pauses replaced by `UITestKit.poll` / `UITestKit.waitUntilSettled` in 15 UI test classes (the old count of 13 was stale; the 10 left are windows that watch for something NOT to happen, plus the marketing screenshot pause, pinned by a script test). STILL TO DO by hand: the comparison run of acceptance (a), about 2 h, `scripts/local-check.sh --ui-full --ui-workers 2` against a serial run on the same commit (wall time against 6843 s, failures); until it shows no more failures the default stays 1 (d).) (added 2026-12-10, owner yes after the full UI run of that day took 6843 s for 268 tests and a Haiku read of the result bundle)
- comparison (lead, 2026-12-14, acceptance (a) and (d)): full UI run on main `3e8bef25`, same commit, iPhone 18 Pro, iOS 27.2: serial (1 worker) 135 min (UI step 7806 s, 305 tests, 3 skipped, 0 failures); 2 workers 73 min (UI step about 70 min, 0 failures). The 2-worker run is 46 percent faster and no flakier on this commit. The default stays 1 until the owner decides; the nightly run can use `--ui-workers 2`.
- owner: ios-engineer
- batch: alone (test tooling, no app code)
- depends: none
- implements: ADR 0075 (the full suite runs before every build and every night); ADR 0056 (UI tests run on the Mac only)
- notes: measured on 2026-12-10: median test 19.5 s, 310 app launches (about 15 percent of the time), about a quarter of the time is waiting for the app to settle, 13 fixed `Thread.sleep` calls; the slowest classes are SmallPhoneLayoutUITests (787 s), BagScreenUITests (586 s) and HomeScreenUITests (233 s). Shorter timeouts save almost nothing on a green run; do not split the slowest test.
- acceptance:
  - (a) `scripts/local-check.sh --ui-full` and the nightly run can use two simulators at once (parallel testing with a worker count of 2, or two cloned simulators with the tests split by class into two balanced groups); the worker count is a flag with 1 as the safe default; one manual comparison run is recorded in the task notes (wall time and failures against 6843 s and the failures of a serial run on the same commit).
  - (b) Disk and memory care: the run warns under 30 GB free (as today), erases its cloned simulators afterwards, and says in `scripts/nightly/README` how much memory two simulators need.
  - (c) The 13 fixed `Thread.sleep` calls in the UI tests (BagLookUITests, BagSwipeUITests, BagScreenUITests, BagOrderUITests) are replaced by waits on the real state, with the same assertions.
  - (d) If two simulators make tests flaky (more failures than the serial run on the same commit), the default stays at 1 and the finding is written down; no coverage is dropped either way (the smoke set and the full suite keep their lists).
  - (e) `node --test scripts/ios-scripts.test.mjs` and the script tests for the changed scripts pass.

### M14-T51 iOS: the handwritten signature instead of the letters of the app name
- status: needs-mac-verification (built 2026-12-11 on `task/m7-t129-rename-mokiva`, batch ios-brand-1: static checks only; the write-in animation (optional, section 2.3 of the design note) is not built; waits for the reviewer, the Mac run and the owner's phone check) (added 2026-12-10, owner request: use the signature instead of the letters, in the batch after the Home batch)
- owner: ios-engineer (design review by an Opus design agent first, never Fable)
- batch: ios-brand-1, with M7-T129 (the same strings and the same screens)
- depends: M7-T129 (the signature shows the new name), M14-T45
- implements: the owner's choice of 2026-12-10: signature number 1 of six handwritten renderings, white strokes on transparent, already on the companion site (`site/assets/brand/`, a transparent png and a webp, 852 by 324 px); `docs/design/title-screen-look.md`
- notes: where the app writes its name in styled letters today (the title screen head, the welcome screens, the about or consent header, the paywall header, share and export cards: the engineer lists every place first), the signature picture is shown instead. Plain text uses of the name (system alerts, the share sheet title, the app name under the icon, strings in the catalogue) stay text. The picture is copied into the asset catalogue under a neutral name (`BrandSignature`, 2026-12-11: the `Brand*` prefix of `docs/design/icon-system.md`, original rendering, never recoloured; it was `WordmarkSignature`), not under the app's name, and is not new art (already approved by the owner). There is no vector source (image-model raster), so the PNG is used as it is; the webp stays on the site.
- design: done, `docs/design/brand-rename-and-signature.md` (2026-12-11). Places found: (1) the Home title plate (`ShelfScreen.titleRow`, `shelf-title`: the bean stays, the word becomes the signature, 30 pt high scaled with `.title3` to at most 40 pt, then the status word of M7-T129); (2) the sign-in screen (`Auth/SignInView`: the signature, 56 pt high to at most 84 pt, on an opaque espresso plate in place of the bean badge, and the card title becomes "Welcome" / "Willkommen"; open question 2 of the note). No other place writes the name as a title: welcome, paywall, onboarding, Settings, export and share have none; there are no share cards, widgets, intents or notifications. White on the espresso plate everywhere (the app is always dark, ADR 0040); no light ground in this batch, a dark template tint from the same asset only with an ADR line first.
- acceptance:
  - A short design note first (`docs/design/`): the list of places and, for each, size, colour on the espresso and on the cream backgrounds (the picture is white: where the ground is light, say whether a dark tint of the same picture is used, rendered from the same asset as a template image, no new art), how it sits on the small phone (375 pt), the dark mode, and the write-in animation (once, optional, off with Reduce Motion). (Done: `docs/design/brand-rename-and-signature.md`.)
  - The signature is drawn by one view (`BrandSignatureView`, `Theme.Brand.signature`), never by an `Image` at a call site; `accessibilityIgnoresInvertColors()`; the pairing "White signature on the marble plate" is pinned in `scripts/check-ios-colours.mjs` and `ThemeColourTests`; the brand list of the icon test includes it.
  - The write-in (optional): once per cold start on Home, a left-to-right mask of 1.2 s with the full frame reserved; none with Reduce Motion or `-CupmarkUITestDisableAnimations`.
  - Every listed place shows the signature as an image with the app name as its VoiceOver label and no visible text duplicate; Dynamic Type does not break the layout; the small phone keeps its fit (`SmallPhoneLayoutUITests`, `HomeSceneLayoutTests` pass).
  - A test finds the asset in the catalogue (the name is neutral) and that no styled-letter name view remains in the listed places; UI tests for the title screen and one more place; `scripts/check-no-free-text.sh` passes.
    - Concretely: `UIImage(named: "BrandSignature")` loads at 852 by 324 px with original rendering; a static test in `scripts/ios-scripts.test.mjs` finds no `Text(L10n.appTitle)` in `ShelfScreen.titleRow` and `SignInView`; UI tests: `shelf-title` reads "Mokiva" with its status value, and the sign-in screen's `sign-in-signature` is a header labelled "Mokiva"; `SmallPhoneLayoutUITests.testTheTitleRowFits...` at L and AX XXXL, en and de, with the longest word ("Premium").

### M14-T52 iOS: a coffee added from a roaster's list wears its own bag look on the shelf
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t52-owner-build-fixes`, batch owner-build-fixes; unit tests and the UI tests of the changed screens ran on the Mac; waits for the reviewer and the owner's phone check) (added 2026-12-10, owner's check of the latest build: "When adding a specialty roaster to the shelf, the label graphic is not added.")
- owner: ios-engineer
- batch: owner-build-fixes (with M14-T53, M14-T54, M14-T55)
- depends: M7-T108, M2-T156
- implements: owner, 2026-12-10; M7-T110 option B (memory only, no store or contract change)
- notes: cause, read in the code and shown by the new unit test: the bag look (`BagLookLibrary`) was made only from the bag's own photo or its Open Food Facts picture (`BagPackagePhotoSource`). A bag added from a roaster's list (Explore, More Artisans, a nearby roaster's page: a CoffeeDB coffee, M7-T27) has neither, and the store keeps no CoffeeDB picture id (ADR 0072), so the shelf drew the plain stock bag while the coffee's card and page wore its package. This was the open point of M7-T110 (blocked for an owner decision); the fix is that task's option B, which needs no store, sync, contract or backend change: the look is made in memory from the coffee's picture, the picture id taken from the coffee's answer held for the session (`CatalogueSession`, at most 24 hours) or from one read of `GET /catalogue_coffees/{id}`, the picture through the session's loader (`GET /catalogue_pictures/{image_id}`). Nothing of the picture or the look is written; a new start reads it again (two small pay-per-request reads per catalogue bag and session at most; a 403 without access or a 404 is not asked again in that session). The lead should tell the owner that this settles M7-T110 with option B unless the owner prefers otherwise. Owner OK, 2026-12-10 (relayed by the lead): option B and its extra catalogue picture reads (small pay-per-request cost) are accepted. Both reads are free in the contract, so a free account gets the look as well.
- acceptance:
  - A bag of a CoffeeDB coffee with a picture is drawn on the shelf, on the bag screen and in its backdrop with the look made from that picture (`BagFigure`, same maker as M2-T156); the stock bag while it loads, without a picture, without access, offline and for a poor look. An own photo still wins and is kept as before.
  - Nothing of the CoffeeDB picture or its look is written to disk and nothing is queued to be sent (unit test); the coffee and the picture are read at most once per session.
  - Unit tests in `BagLookTests` (`testABagAddedFromARoastersListWearsItsCoffeesPictureInMemoryOnly` fails before the fix; `testACatalogueCoffeeBagWithoutAPictureOrAccessKeepsTheStockBagAndAnOwnPhotoWins`).

### M14-T53 iOS: one mark per kind of place, in one box: coffeeDB roaster, Apple Maps roaster, coffee house
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t52-owner-build-fixes`, batch owner-build-fixes; waits for the reviewer and the owner's phone check) (added 2026-12-10, owner's check of the latest build: "The iconography is not consistent: Apple roaster, coffeeDB roaster, coffee bar. And the boxes are not of equal size.")
- owner: ios-engineer
- batch: owner-build-fixes (with M14-T52, M14-T54, M14-T55)
- depends: M7-T140, M14-T42, M14-T43
- implements: owner, 2026-12-10; `docs/design/icon-system.md` (the source family)
- decision (owner, 2026-12-10, relayed by the lead): "please use three different icons. Apple and CoffeeDB roasters: you have the icon. A cup shall be a coffee house."
- decision (owner, 2026-12-10, second, relayed by the lead): "I want an extra icon" for the coffee house. Built: `IconCoffeeHouse`, a new drawing of `art/icons/src/icons.mjs` (a plain cup with a handle on a saucer and two curls of steam, no lens; the M14-T43 grid, 1.5 pt stroke, round caps, one filled path, template, vector preserved), its image set, `Theme.Icon.coffeeHouse`, on the preview sheet `docs/design/icon-set-preview.html` (rebuilt by `art/icons/build-preview.mjs`) and in `docs/design/icon-system.md`. The coffee house kind of `PlaceSourceMark` draws it; `IconCupShot` keeps its one meaning (the Brew Shot). This replaces the "missing art" point of the notes below. Checked in the 42 pt source tile and at the cap (67 pt), light and dark (rendered beside the drum and the Brew Shot cup: clearly different). Tests after the icon (2026-12-10): `PlaceSourceMarkTests`, `ThemeArtTests`, `ThemeBlocksTests`, `ThemeIconTests`, `CatalogueSourceMarkTests`, `WhatsNewTests`, `BagLookTests` (55, all pass); the smoke set with `RoastersNearMeUITests` (three mark tests) and `NearbyUITests` (42, all pass); `scripts/ios-scripts.test.mjs` (icon grid, image set byte for byte, 30 cases).
- notes: cause: the same kind of place wore different marks in different places. The rows of More Artisans showed coffeeDB's mark for a coffeeDB roaster and the drum for an Apple Maps roaster, but the nearby strip showed the drum for a coffeeDB roaster (the licence switch `markCoversStripTilesAndPageHeader` was off) and the bean for every Apple Maps place, roaster or coffee bar alike. Now one view (`PlaceSourceMark`, three kinds `PlaceMarkKind`) draws every mark in the one source tile of `ThemeIcon` (42 pt, growing with the text to at most 1.6 times): coffeeDB roaster = coffeeDB's own mark, Apple Maps roaster = the roaster drum (`IconRoasterMark`), coffee house = the cup (`IconCupShot` at first; since the owner's second decision `IconCoffeeHouse`). The licence switch is turned on so a coffeeDB roaster wears coffeeDB's mark on the strip and the roaster page header too (the brand rules of the licence note hold there as on the rows; the lead may turn it off again with one value). Missing art, not drawn (no new art without the owner): the icon set has no plain cup; `IconCupShot` is the cup with the Brew Shot's small lens, so it now means two things (Brew Shot and coffee house). A plain cup in the M14-T43 style would be new art for the owner to approve. "Boxes not of equal size": the tile is the same size for every kind in code (`PlaceSourceMarkTests` measures all three at five text sizes); what differs is the drawing inside, because coffeeDB's mark must keep its clear space (14 pt in the 42 pt tile) while the other glyphs fill 55 % of it. If the owner still sees boxes of different size on the phone, a screenshot is needed. Batch test run (2026-12-10, own simulator): unit tests 2452 of 2453 pass (the one failure is the known intermittent `StoreKitTestSessionTests.testARenewalAndARefundArriveThroughTheUpdates`, issue #281, 6 of 6 alone); the smoke set and the batch's UI tests, 74 tests run directly with xcodebuild (local-check stopped at the StoreKit flake before its UI step): 72 passed at once, the two failing were new tests of this batch with a fault in the test code (fixed in f4b4ca29) and pass on the rerun, so all 74 pass.
- acceptance:
  - Every place mark is drawn by one view in one tile; the three kinds have three different marks from the icon set; a coffeeDB roaster wears the same mark on the rows, the strip and its page header.
  - Unit tests (`PlaceSourceMarkTests`): every kind has the same box at every text size, the row, strip and header wrappers are that box, three different marks, each place asks for its kind. UI test `RoastersNearMeUITests.testTheStripsMarkEachKindOfPlace` (pixels of each mark on the strip); `RoastersNearMeUITests.testEveryRowShowsItsSourceMark` still passes.

### M14-T54 iOS: the community shelf is pages of four bags, swiped sideways
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t52-owner-build-fixes`, batch owner-build-fixes; waits for the reviewer and the owner's phone check) (added 2026-12-10, owner's check of the latest build: "The community coffees are on a giant shelf rather than a paginated swipe shelf.")
- owner: ios-engineer
- batch: owner-build-fixes (with M14-T52, M14-T53, M14-T55)
- depends: M14-T49
- implements: owner, 2026-12-10; `docs/design/home-shelf-boards.md` (section "Pages of the community shelf")
- notes: cause: M14-T49 drew the five community bags on one board as wide as its bags (5/4 of the column) that scrolled freely, and at the largest text sizes the board grew longer. Now the community shelf is pages (`HomeShelfPagedBoard`, model `HomeShelfPages`): each page one board of the column's width with up to four bags (fewer of the larger bags at the accessibility sizes, so a page never scrolls), the system's paged scrolling between pages, and the title shelf's page dots under them when there is more than one page (one adjustable VoiceOver element "Shelf pages", "1 of 2"). The Highlight of the day keeps its one board. Batch test run (2026-12-10, own simulator): unit tests 2452 of 2453 pass (the one failure is the known intermittent `StoreKitTestSessionTests.testARenewalAndARefundArriveThroughTheUpdates`, issue #281, 6 of 6 alone); the smoke set and the batch's UI tests, 74 tests run directly with xcodebuild (local-check stopped at the StoreKit flake before its UI step): 72 passed at once, the two failing were new tests of this batch with a fault in the test code (fixed in f4b4ca29) and pass on the rerun, so all 74 pass.
- acceptance:
  - The community bags stand four to a page; a sideways swipe turns the page; the last page holds the rest; one page shows no dots; no bags show no shelf. Board height, labels, taps and identifiers as before; each page is named "On a shelf" once; the dots read the page position and turn the page for VoiceOver; Reduce Motion turns the page without animation; at the largest text size every bag is on a page and none is cut by the screen's edge.
  - Unit tests `HomeShelfPagesTests` (one page, several pages, last page with fewer than four, empty, a page never scrolls, the placeholder height); UI tests `HomeShelfBoardUITests.testASwipeTurnsTheCommunityShelfToItsSecondPage` and `testAtTheLargestTextSizeEveryCommunityBagIsOnAPage` (stub ranking `many`, five bags).

### M14-T55 iOS: What's new shows the notes of the installed build, from one file that CI keeps current
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t52-owner-build-fixes`, batch owner-build-fixes; waits for the reviewer and the owner's phone check) (added 2026-12-10, owner's check of the latest build: "The release notes at the beginning do not seem to update automatically.")
- owner: ios-engineer
- batch: owner-build-fixes (with M14-T52, M14-T53, M14-T54)
- depends: M7-T136, M7-T143
- implements: owner, 2026-12-10; docs/04 ("What's new")
- notes: cause: the lines were looked up by the app's short version (`CFBundleShortVersionString`), which has been 0.1.0 for every TestFlight build (only the build number changes, set by Xcode Cloud), so every build showed the first and only list, written for 0.1.0, and no one was reminded to write new lines. Design (the simplest with no manual step beyond writing the lines in the pull request that changes the app): the notes are one file the build includes, `ios/Cupmark/WhatsNew/WhatsNewNotes.json`, a list of releases (number, date, the task ids it covers, two to four catalogue keys `whats_new.r<n>.line<m>`, English and German in the String Catalog); the screen shows the newest release in the installed build, whatever the version string says. `scripts/check-whats-new.mjs` checks the file (numbering, dates, task ids of this backlog, 2 to 4 lines, both languages) in the contracts job, and on every pull request (its own `whats-new` job, which `ci-ok` needs; first in the changes job, moved after the review so a missing notes line never hides the macOS `ios` results) fails when the app (`ios/Cupmark/`, except `UITestSupport/` and `Generated/`) changed and the notes say nothing new. Each build needs a new release entry, or an edit of the newest release while it is not shipped yet (its `lines` list, or the English or German text of one of its lines); a task id alone, whitespace or a change of an older release fails (lead, 2026-12-10, review). `scripts/local-check.sh` runs both. Release 1 keeps the 0.1.0 lines; release 2 is this build (Home in one step, the shelves, these four fixes). No version bump is needed. Batch test run (2026-12-10, own simulator): unit tests 2452 of 2453 pass (the one failure is the known intermittent `StoreKitTestSessionTests.testARenewalAndARefundArriveThroughTheUpdates`, issue #281, 6 of 6 alone); the smoke set and the batch's UI tests, 74 tests run directly with xcodebuild (local-check stopped at the StoreKit flake before its UI step): 72 passed at once, the two failing were new tests of this batch with a fault in the test code (fixed in f4b4ca29) and pass on the rerun, so all 74 pass.
- acceptance:
  - The screen and the Settings row show the newest release of the file in the build; a new build with a new release shows the new lines (and, as before, every new build shows the screen until hidden for it).
  - Unit tests `WhatsNewTests` (the newest release whatever the version, numbering and keys, both languages, a build without notes shows nothing); Node tests `scripts/check-whats-new.test.mjs`; UI test `WhatsNewUITests.testTheSheetShowsTheNewestReleaseOfTheBuild`.

### M14-T56 iOS: a CoffeeDB roaster's coffee opens its page without freezing the app (build 100 froze; bag pictures missing)
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t56-home-freeze-fix`, urgent, own branch; waits for the owner's TestFlight check; no PR yet)
- owner: ios-engineer
- batch: none (urgent, own branch)
- depends: M14-T48, M14-T49, M14-T54
- implements: owner, 2026-12-10 (the app freezes, watchdog 0x8BADF00D, main thread stuck over 5 s in SwiftUI layout, after a CoffeeDB roaster is opened from the strip or "More Artisans" and one of its coffees is tapped; CoffeeDB pictures no longer show on bags)
- notes: cause: the owner's crash report of build 100 (0x8BADF00D, main thread over 5 s in SwiftUI layout, 9.8 s CPU) shows four utility-priority tasks of the app running Vision text recognition (`VNRecognizeTextRequest`, `BagLookMaker.make`, via `Task.detached`) at the same time. The Home batch (M14-T48) reads the pictures of the bags early and at once, so many looks were made concurrently, and every finished look was one state change of `store.bagLookLibrary.looks`, which ShelfScreen's body read, so the whole Home (and the pages pushed over it) re-rendered per look. Earlier stub runs did not freeze because the stub makes no real looks. Fix: (1) `BagLookWorkGate` (one look at a time, utility priority, off the main actor) around every `BagLookMaker.make` call (`BagLookLibrary`, `NewTodayLooks`); (2) `LookBatch`: finished looks are published as one update, at most every 250 ms (and at the end of a library round, and by `flushPending`); (3) ShelfScreen passes a per-id look lookup (`HomeCarouselView.lookOf`), not the dictionary, so the Home body does not read the looks; (4) the Home's bag looks start only while the Home is on screen (`homeOnScreen`, set by ShelfScreen); the early reads of M14-T48 stay, throttled by (1). The picture symptom ("CoffeeDB pictures no longer show on bags") is not explained by this; check it on the device build. Test-side: `RoasterCoffeeOpenUITests` (regression of the stub path) and the `-CupmarkUITestLongRoaster` fixture (300 coffees). Unit tests `BagLookBatchingTests` (gate limit, hand-over, one update per pause, flush, cancel).
- acceptance:
  - Opening a CoffeeDB roaster from the strip or "More Artisans" and tapping a coffee of a list of 300, with real pictures, does not freeze (device check on TestFlight).
  - Bags show their CoffeeDB pictures again.
  - UI test `RoasterCoffeeOpenUITests` stays green.

### M14-T59 iOS: a CoffeeDB bag shows its kept look at once; visible bags first; no reload on background
- status: needs-mac-verification (built 2026-12-11 on branch `task/m14-t59-cached-bags`; unit tests `CatalogueBagLookCacheTests` and `BagLookTests` to run on the Mac; waits for the reviewer and the owner's phone check)
- owner: ios-engineer
- batch: none (own branch)
- depends: M14-T57, M7-T161
- implements: owner, 2026-12-11 (the shelf took about 10 s to show 10 CoffeeDB bags: the phone made each bag's look one at a time at about 1 s each). Owner's choice "cached bags".
- notes: (1) a persistent copy of the finished look of a CoffeeDB picture, per coffee, for at most 24 hours, in `Caches/CatalogueBagLooks` (`CatalogueBagLookCache`): excluded from backup, complete file protection, never in the store, outbox, sync, export or any call; deleted on sign-out, on account deletion and when the account's caches are removed; switched on for Debug and TestFlight builds only (`TestDataGate`), off in the App Store build until the lawyer's check (ADR 0072 addendum, `docs/design/privacy-lawyer-checklist.md`). Read before any network read. (2) Not built here (owner, 2026-12-11): no whole picture as a stand-in while a look is made; the ghost outline with shimmer is M14-T60. The whole picture still shows where the finished look has no label (M7-T161). (3) Bags on the visible Home page go first in the work queue (`BagLookLibrary.prioritized`); the work gate keeps its limit of 1 (M14-T56). (4) Going to the background cancels the round (`pauseWork`); a picture read cut short is no failure and the return carries on; a finished look is never made again or shown empty. Release note 15. No per-bag state input for the effect task (`finished | making | none`) is built; M14-T60 defines what it needs. Not done: the Test data "Start over" row does not clear the kept looks (that screen belongs to M7-T162); the shelf list rows have no priority of their own (only the Home page does).
- acceptance:
  - A kept look is shown at the next start with no picture request and no look work (`CatalogueBagLookCacheTests.testAKeptLookIsShownAtOnceWithNoPictureRequestAndNoLookWork`).
  - A kept entry is used for 24 hours and deleted on the first read after that; the folder keeps to 30 MB, oldest first; excluded from backup; off means nothing is written (`CatalogueBagLookCacheTests`).
  - The App Store build keeps nothing (`testTheProductionGateIsOff...`); account removal deletes the folder (`testRemovingTheCachesDeletesTheFolder`).
  - Visible bags are worked on first (`testTheBagsOnScreenAreWorkedOnBeforeTheHiddenOnes`).
  - Backgrounding does not reload or fail a bag (`testBackgroundingCancelsNothingThatFailsAndTheReturnMakesNoLookAgain`).
  - Owner's phone check (a `human` issue): 10 CoffeeDB bags show at once on the second start.

### M14-T57 iOS: the Highlight of the day and the shelf bags keep their look and name while a picture loads
- status: needs-mac-verification (built 2026-12-10 on branch `task/m14-t57-highlight-bag-look`; unit tests and the smoke set run on the Mac, see the report; waits for the reviewer and the owner's phone check)
- owner: ios-engineer
- batch: none (own branch, after M14-T56)
- depends: M14-T49, M14-T52, M14-T56
- implements: owner, 2026-12-10 (a coffee added from a CoffeeDB roaster's list gets its look and label; the bags of the Highlight of the day stayed plain, without a label)
- notes: cause: a picture load cancelled while the card was read (the bag's task restarts when the Home goes off screen, or a row leaves the screen, `CataloguePictureLoader.waiterLeft` cancels a load nobody waits for) came back as "no picture", and `NewTodayLooks.load` and `BagLookLibrary.settleCatalogueCoffee` then kept the bag on its stock look for 60 seconds. Every appearance inside that minute asked nothing, so the Highlight bags stayed plain. Fix: a cancelled read is no failure (`Task.isCancelled` checked before the pause is set), so the next appearance asks at once. Test-data bags (picks only, no picture) keep the stock bag with their name line, by design: no picture, no look.
- acceptance:
  - A Highlight bag whose picture load was cancelled gets its look at the next appearance, not after the pause (`NewTodayLooksTests.testACancelledLoadIsAskedAgainAtOnceNotAfterThePause`).
  - The Highlight shows only cards whose picture gives a good look: a poor or missing look is left out, all left out hides the section, and a look still out after the gate's time limit is not waited for (`NewTodayLooksTests.testTheHighlightKeepsOnlyTheCardsWhoseLookIsGood`, `testWhenNoLookIsGoodNothingQualifies`, `testASlowWaitEndsAtTheLimitAndDoesNotWaitForTheWork`). Design note `docs/design/home-shelf-boards.md`.
  - Unit tests of `NewTodayLooks` and `BagLookLibrary` stay green; the smoke set passes.
  - Owner's phone check (a `human` issue): the Highlight bags show their package and name after opening and returning to Home.

### M14-T60 iOS: a bag's label pops in when its look is ready (a ghost while it is made, a short pulse of light)
- status: needs-mac-verification (built 2026-12-11 on branch `task/m14-t60-bag-pop-in`; the unit tests of the pop-in, the library and the release note and the UI test `BagPopInUITests` run on the Mac, see the report; waits for the reviewer and the owner's phone check). Release note 17.
- owner: ios-engineer
- batch: none (own branch; it touches the bag view every screen draws)
- depends: M14-T59 (cached bags: finished looks from a 24 h cache, shown at once)
- implements: owner, 2026-12-11 ("instead of showing an incomplete bag and completing it later, an animation of where something should be and then popping it in, preferably with particle effects"). Design note `docs/design/bag-pop-in.md` (the places, the state machine, the timings, the particles, Reduce Motion, the budget, the owner's open questions).
- notes: (renumbered from M14-T58 by the lead: that id was used by an old unmerged branch.) Owner decisions 2026-12-11: a pulse of light instead of particles (no bean burst, no particle cap: one pulse per bag, at most two pulses on screen), only the ghost while loading (no whole picture first), the bag screen's big bag pops in too; the acceptance lines below that name a bean burst or particles read as 'light pulse'. Pure SwiftUI (`Canvas`, `TimelineView`, springs), no new dependency, no asset, no new string, no new colour. The add-bag burst (M2-T101) stays.
- acceptance:
  - While a bag's look is really being made, its label spot shows a soft outline with a gentle shimmer (the ghost), never a bare incomplete bag; the ghost shows only after a 0.15 s grace and stays at least 0.4 s once visible (no flicker). A bag with no picture never shows a ghost.
  - When the look is ready the label pops in with a small overshoot spring and a burst of coffee-bean particles (amber, cream, espresso of `Theme`); a fallback or poor look (the whole picture on the bag, M7-T161) pops in the same way without the burst.
  - Once per bag per app session: the popped set is in memory only (`BagPopInLedger`), keyed by the look's source (`picture:<image id>` shared by the Highlight card, the coffee page and the shelf bag); a pop cut short is not replayed; background and foreground, screen switches and scrolling back never restart the animation or start a load; a look that arrives off screen is shown finished; a finished look (cache or this session) is drawn finished in its first frame; a load cancelled by backgrounding resumes without a failure (M14-T57).
  - Reduce Motion: a still outline and a 0.25 s fade, no shimmer, no spring, no particles.
  - VoiceOver announces nothing for the effect; the bag keeps its label; no frame changes.
  - Performance: at most 16 particles per burst and at most 2 bursts at a time on screen; no animation for a bag off screen; the look work stays off the main actor and the `making` input is published in the `LookBatch` groups (no regression of M14-T56; `RoasterCoffeeOpenUITests` green); 60 fps on an iPhone 12-class device, checked with Instruments (Animation Hitches and SwiftUI templates) and written in the task's report.
  - All timing numbers and the particle cap are constants in one place (`BagPopInTiming`).
  - Unit tests of the state machine: ghost to popped, once per bag per session, no replay after background and foreground, off-screen arrival, failure without a ghost coming back, the Reduce Motion path, and the particle cap and burst budget.
  - UI test: a bag with a finished look shows no ghost, also after background and foreground; `-CupmarkNoParticles` skips the burst; `SmallPhoneLayoutUITests` and the smoke set pass.
  - Owner's phone check (a `human` issue): on the Home and on a coffee page with an empty look cache, a bag shows a soft outline while its look is made, then its label pops in with a short glow, once; the bag screen's big bag pops in the same way; no replay after switching apps or screens; with Reduce Motion only a plain fade, no shimmer and no glow; VoiceOver says nothing new.

### M14-T62 iOS: make the bag's pop-in clearly visible (dark ghost, label and name off while it is made, brighter pulse)
- status: needs-mac-verification (built 2026-12-11 on branch `task/m14-t62-visible-ghost`; the unit tests of `BagPopInTests`, the UI test `BagPopInUITests` and the smoke set are not run on the Mac here, the Mac was busy with a UI run; waits for the reviewer and the owner's phone check).
- owner: ios-engineer
- batch: none (own branch; it changes the bag view every screen draws)
- depends: M14-T60 (the bag pop-in, done as needs-mac-verification)
- implements: owner's phone check of build 116: the ghost and the pulse were cream over the bag's own cream label and nearly invisible; the coffee name stayed drawn under the ghost; the body change kraft to silver came with the pop and hid the growing label; the ghost was up only 0.4 to 0.6 s. Design note `docs/design/bag-pop-in.md` ("Visible ghost").
- notes: (1) in the waiting and ghost states the bag is drawn without its label, name and score (`BagPopInMachine.isMaking`). (2) The ghost is dark: `Theme.ghostFill` (espresso 35 %), an outline in `Theme.busy` (the new teal, `#008287`, colour set `Busy`, for loading or waiting only, never decoration; ADR 0032 amendment) with 2 pt, a `Theme.busy` shimmer at 55 % peak. The pulse keeps cream (no teal rim: that would be decoration; owner to decide). (3) The pulse is brighter (`plusLighter`, peak 85 %) and runs 12 % of the label's size past its edge. (4) The body stays the stock art while the look is made and fades to the look with the pop (`BagFigure.priorArt`). (6) Owner decision 2026-12-11: the ghost outline and shimmer use `Theme.busy`, a new teal (`#008287`, colour set `Busy`), for loading or waiting only, never decoration (ADR 0032 amendment); 3:1 on espresso and cream, checked. The pulse keeps cream (no teal rim, since that would be decoration; owner to decide). Other spinners are a follow-up. (5) `ghostMinimum` is 0.8 s, and it only holds a ghost that showed; a look within the 0.15 s grace is still shown at once. Reduce Motion unchanged. All colours and gradients in `Theme.swift`. Release note 18 (new entry, since release 17 is the unshipped M14-T60 batch and is left as it is).
- acceptance:
  - While a bag's look is made, the bag has no label, no name and no score; the label spot shows the dark ghost (outline, fill, shimmer), visible on cream labels and on kraft bags.
  - The ghost stays at least 0.8 s once visible; a look that arrives within the 0.15 s grace shows at once with no ghost; a bag with no picture never shows a ghost.
  - The body change (stock art to the look's body) fades in with the pop, not before it, and not in front of the label.
  - The pulse of light is brighter than before and runs slightly past the label edge; one pulse per label, at most two on screen; Reduce Motion: no pulse, no shimmer, a 0.25 s fade.
  - All colours, gradients and opacities of the ghost and the pulse are named in `Theme.swift` (`scripts/check-ios-colours.mjs` passes).
  - Unit tests: `isMaking` in waiting, ghost and pending, not after the pop starts; the ghost minimum only for a ghost that showed; the timing constants. The UI test `BagPopInUITests` keeps its expectations (the ghost marker is unchanged).
  - Owner's phone check (a `human` issue): on the Home, the ghost is clearly visible while a look is made (dark, with a bright outline), the name is not drawn under it, the kraft-to-look change happens with the label, the pulse is seen once.

### M14-T63 iOS: the bag pop-in as one effect: a silhouette glow for the whole bag, one reveal and one flash when it is ready
- status: needs-mac-verification (built 2026-12-11 on branch `task/m14-t63-silhouette-ghost`; not compiled here: the Mac is reserved for a long UI run, so the unit tests `BagPopInTests`, `ThemeColourTests`, the UI test `BagPopInUITests` and the smoke set are not run; waits for the reviewer and the owner's phone check). Release note 20.
- owner: ios-engineer
- batch: none (own branch; it changes the bag view every screen draws)
- depends: M14-T62 (the visible ghost, done as needs-mac-verification)
- implements: owner's phone check of the M14-T62 build: the ghost sat on the label spot, not on the bag (the offset maths put it right and down by half the margin), the stock bag with its box stayed drawn under it, the body, the label and the pulse changed on separate clocks, and the bags did not share one moment of being ready. Design note `docs/design/bag-pop-in.md` (rewritten).
- notes: (1) The ghost is the whole bag as a silhouette: the alpha of the stock art is the mask; inside it an espresso base (hides the printed label) with `Theme.busy` at 40 % and a shimmer band; behind it the same shape, blurred 8 pt, `Theme.busy`, breathing slowly (the glow). Every layer has the bag's frame and is centred on it: no offset maths. From the first frame of making the bag is the silhouette (never the stock bag with a box); the glow comes after the 0.15 s grace. (2) One reveal: `BagMade` (look, whole picture, making flag) is published as one group by `BagLookLibrary` and `NewTodayLooks` (`LookBatch`), so the input is ready only when the body and its label, or the whole picture, are there. The reveal brings the body and its label in as one layer (scale 0.92 to 1, spring) while the silhouette fades; one flash: a cream `plusLighter` copy of the silhouette swells once (`BagFlash`, at most two flashes on screen). (3) `BagPopInMachine` states: waiting, ghost, revealing, shown, plain. `pending`, the label-only pulse, the separate body fade and the minimum ghost time are removed (the silhouette is the bag, so nothing blinks). (4) The pop key is known from the moment a bag is queued (`BagLookLibrary.popKey`: `queued:<bag id>` until the look's key is known), so the once-per-session ledger covers a second view of a bag that is still made. (5) The carousel's row clip grows up and down by the glow's reach (`BagGlowReachClip`); sideways it is unchanged (the paging). The bag screen's scroll view and the coffee page are not changed: a glow at their very top edge may be cut by the scroll view (to check on the phone). (6) Reduce Motion: a still silhouette with a still glow, no shimmer, a 0.25 s fade of the look, no flash. (7) Colours and gradients only in `Theme.swift` (`ghostTint`, `ghostGlow`, the opacities); no new colour name, so `scripts/check-ios-colours.mjs` and `ThemeColourTests` are unchanged (`Busy` on `Espresso` and `Cream` already checked). (8) The DEBUG marker `<prefix>-ghost` (shown in the glow phase) and `-CupmarkUITestSlowLook` are kept. (9) Two places not reached by a unit test: the library's `popKey` and the single publish of look and picture; they are checked by the reviewer and the UI tests on the Mac.
- acceptance:
  - While a bag's look is made, the bag is drawn as its silhouette over its whole shape (the stock bag's alpha), with no stock box and no label or name; the glow is seen round the whole bag after 0.15 s; a bag with no picture stays a stock bag and never shows a silhouette.
  - The reveal happens once, when the look is ready (body and label, or the whole picture, published together): the bag and its label come in together, the silhouette fades, and one cream flash passes. No second flash, no pulse of other kinds.
  - A look ready within the grace is one reveal too (no separate flicker).
  - Once per bag per session: the ledger key is set when the bag is queued (`queued:<bag id>`) and the look's key when it is known; a second view of the same picture is shown at once; a reveal cut short is not replayed.
  - Reduce Motion: a still silhouette, a 0.25 s fade, no shimmer, no flash.
  - Colours and gradients only in `Theme.swift`; `scripts/check-ios-colours.mjs` passes.
  - Unit tests of the new states (`BagPopInTests`): silhouette from the first frame, glow after the grace, reveal from ghost and from waiting, once per key, a cut reveal not replayed, off-screen shown, failure without silhouette coming back, the flash budget, the Reduce Motion style, the glow reach clip.
  - UI test `BagPopInUITests` keeps its expectations (the glow marker is `home-bag-ghost` in the glow phase); `SmallPhoneLayoutUITests` and the smoke set pass.
  - Owner's phone check (a `human` issue): on the Home and on a coffee page with an empty look cache, a bag shows a dark silhouette with a teal glow round its whole shape while its look is made, then the bag appears as one piece with one cream flash; with Reduce Motion only a plain fade; the glow is not cut at the top or bottom of the Home carousel.

### M14-T64 iOS: a bag added to the shelf is no longer stuck as the ghost; the carousel goes to it, the burst follows the scroll, and the ghost has a living grain
- status: needs-mac-verification (built 2026-12-11 on branch `task/m14-t64-stuck-ghost`; not compiled here: the Mac was reserved for a long UI run, so the unit tests `BagLookTests`, `BagPopInTests`, `HomeScreenTests`, `AddBagFlowTests`, `ThemeArtTests` and the smoke set are not run; waits for the reviewer and the owner's phone check). Release note 21.
- owner: ios-engineer
- batch: none (own branch; it changes the library's publish path and the Home screen)
- depends: M14-T63 (the single silhouette and reveal, done as needs-mac-verification)
- implements: owner's report after a Highlight coffee was added: the new shelf bag stayed the flat teal ghost, and paging away and back showed it correctly. Cause (Opus): the carousel read the bag through a change that waited in `LookBatch` and registered no dependency on the observed state, so the publish redrew nothing. Also: the add landed on the first page with the carousel still on another page, and the burst fired before the shelf was in view. Design note `docs/design/bag-pop-in.md`.
- notes: (1) `BagLookLibrary.made(_:)` reads the published look, picture and making flag first, always, so a view that draws a bag while its change waits is told when the change is published. (2) `refresh` shows a catalogue bag's picture at once when the session already made a look (or a whole picture) for it (`sessionLook`, the coffee's held answer and the page's or card's look): finished in the first frame, key `picture:<image id>`, no ghost and no second reveal. (3) The ghost has a time limit, `BagPopInTiming.ghostLimit` (15 s): `BagFigure` sleeps in the ghost phase and then calls `BagPopInMachine.ghostTimedOut()`, which shows the stock bag as a failure; a look that comes later still reveals once. (4) `HomeCarouselModel.select(bag:)` selects the page of the bag just added (kept until its tile is among the tiles); `HomeCarouselView` calls it on every add (the burst changes). (5) The Home screen scrolls the shelf (`ShelfScreen.shelfScrollID`, `ScrollViewReader`) to its top `BagBurst.scrollDelay` (0.7 s) after the add, animated over `scrollDuration` (0.35 s, not under Reduce Motion); the burst starts at `BagBurst.afterScroll` (scroll end plus 0.1 s), so the particles fly once the bag is in view. The burst is drawn in the carousel's own space and follows the bag's place on the page. (6) The ghost has a grain: `GhostGrain` (`Theme.swift`), a 128 px tile of white speckles in its alpha (`GhostGrain.imageset`, made by a seeded script, fixed seed), tinted `Theme.ghostGrainColour` (busy at 25 %), drifting 24 pt back and forth over 4 s; still under Reduce Motion; placed between the tint and the shimmer, inside the clip and the mask.
- acceptance:
  - A bag added from any flow is on the shelf in view at once: the carousel shows its page, the Home screen scrolls to the shelf, and its burst starts after that.
  - A bag whose look is made while it is drawn as a silhouette becomes the finished bag (no ghost stays): unit test `testAViewThatReadsABagWhileItsChangeWaitsIsToldWhenItIsPublished` (fails before the fix).
  - A bag whose picture the session already made a look for is finished at its first draw, with no ghost: `testABagOfAPictureThePageMadeIsFinishedAtOnceWithNoGhost`.
  - A silhouette that is not ready after 15 s becomes the stock bag; a look that arrives later reveals once: `BagPopInTests` (the ghost time limit tests).
  - The carousel selects the added bag's page, also when its tile comes with a later update: `HomeCarouselModelTests` (`testSelectingAddedBagGoesToItsPage`, `testTheAddedBagIsSelectedWhenItsTileComesLater`).
  - The burst starts only after the scroll: `AddBagFlowTests.testTheBurstStartsOnlyAfterTheShelfHasScrolledIntoView`.
  - The grain is in the silhouette, drifts with an endless animation and stays still under Reduce Motion; no colour literal outside `Theme.swift` (`scripts/check-ios-colours.mjs`); `ThemeArtTests` counts the grain in the art sizes.
  - Release note 21 in English and German, plain words, at most 140 characters; `scripts/check-whats-new.mjs` passes.

### M14-T70 iOS: "Roasters near you" finds the roasters within the radius (investigated; the search asked Apple one phrase and cut the answer)
- status: needs-mac-verification (built on branch `task/m14-t70-nearby-roasters`; the unit tests are run on the Mac before the owner's phone check; the cause below is from reading the code, not from a device)
- owner: ios-engineer
- batch: ios-nearby-1
- depends: M7-T122, M2-T73b (the search, done)
- implements: the owner's phone report of 2026-12-12/13: "Roasters near you" showed no coffee shops within 50 km, which is unlikely in a city.
- cause (from the code): the roaster search asked Apple Maps once, with one phrase in the app's own language ("coffee roaster" in English, "Kaffeerösterei" in German), as a natural-language search in a region about 100 km wide, and got at most about 25 results ranked by how well they match the words. The region only biases that ranking, so the 25 slots could go to matches far away; the app then kept only the places within 50 km and so could keep few or none. A phone set to English searched only "coffee roaster", even in Germany, where roasters are often named "Rösterei". The empty answer then showed only the CoffeeDB sentence ("CoffeeDB lists no roaster within 50 km"), which hid that Apple had found nothing. The coffee-shop search (the `cafe` category) is not part of this list at all: it runs only for the title strip, within 250 m to 2 km.
- fix: roaster searches run once per phrase in both languages ("coffee roaster", "roastery", "Kaffeerösterei", "Rösterei"; the catalogue keys `nearby.roaster_phrase` and `nearby.roaster_phrase_alt`, read from each language's own `.lproj`), concurrently; the answers are merged, one per place id; the searches fail only when all of them failed (`MapKitNearbySearch.merged`). The distance cut, the limit and the sort by distance are as before. Cafés are added by M14-T72 (below), off by default.
- notes: (1) the phrases are fixed catalogue strings, never typed, sent only to Apple's map service as before (ADR 0045). (2) Four searches on open instead of one: MapKit may throttle (`loadingThrottled` is shown as the throttled message). (3) Decided by the owner on 2026-12-13: the list also shows cafés, filtered out by default (see M14-T72).
- acceptance:
  - both languages' phrases are searched whatever the app's language: `NearbyRoasterSearchTests.testTheRoasterPhrasesAreInBothLanguagesWhateverTheAppLanguage` (the four phrases, from the test bundle's `.lproj`).
  - the merge keeps one place per id, fails only when every search failed, and keeps a partial answer: `NearbyRoasterSearchTests`.
  - the existing nearby tests and the smoke set still pass.
  - on the owner's phone: a city with roasters within 50 km lists them (phone check; the Mac can only check the code path, not Apple's answer).

### M14-T71 iOS: nearby roasters link to their website (CoffeeDB record or the Apple Maps place)
- status: needs-mac-verification (built on branch `task/m14-t70-nearby-roasters`)
- owner: ios-engineer
- batch: ios-nearby-1
- depends: M14-T70 (same branch)
- implements: the owner asked for the roaster's website on the nearby roasters.
- notes: (1) an Apple Maps place takes its website from `MKMapItem.url`, kept in memory with the place (`NearbyPlace.website`), only when it is https with a host, no user and no password (`NearbyRules.httpsWebsite`). (2) A CoffeeDB row on "Roasters near you" has no website: the list's roaster summary (`API.RoasterSummary`) has no `website` field and there is no per-roaster read; the website is on the full roaster record, which only the bean screens read. Showing it on the list needs a contract change (`website` on the summary) and a backend change, so it is not done in this batch: follow-up M14-T77. (3) The link opens in Safari when tapped (`Link`, as the CoffeeDB credit); nothing is loaded from the site and nothing is sent to it.
- acceptance:
  - an Apple place with an https URL shows a "Website" link row with the host; one without a URL, or with http, shows none: `NearbyRoasterSearchTests` (`testOnlyAnHttpsWebsiteWithAHostIsShown`, `testTheWebsiteShowsItsHostWithoutAWWW`, `testAnAppleItemKeepsItsHTTPSWebsiteOnly`).
  - the link has the label "Website", the host as its value and the hint "Opens the website in Safari.": UI test `RoastersNearMeUITests.testAnApplePlaceShowsItsWebsiteLink` (fixture with a URL).
  - nothing is typed or sent: the link opens in Safari only on a tap.

### M14-T72 iOS: "Roasters near you" list: Apple Maps attribution where the CoffeeDB credit is, sort by name or distance, and a filter field (ADR 0097)
- status: needs-mac-verification (built on branch `task/m14-t70-nearby-roasters`)
- owner: ios-engineer
- batch: ios-nearby-1
- depends: M14-T70, ADR 0097 (the owner's decision of 2026-12-13: typing for the filter only)
- implements: the owner asked for the Apple Maps attribution where the CoffeeDB credit stands, a sort by name and by distance, and a search field to filter the list.
- notes: (1) the attribution "Apple Maps" moved out of the subtitle into the trailing edge of the row, where a CoffeeDB row has "Data by coffeeDB"; a tap opens the place in Apple Maps (`NearbyAppleCredit`). (2) The sort is a segmented control under the distance switch: "By distance" (default) or "By name" (`NearMeSort`, `NearMeListOptions.arrange`). (3) The filter is the one typed control of the nearby screens (ADR 0097): a short single line of up to 40 characters, used only to pick the rows on the screen by name and town (`NearMeListOptions.matches`), never stored, never restored, never sent, logged or exported, cleared when the screen closes. It lives in `ios/Cupmark/Nearby/NearMeSearchField.swift`, the one file of that folder allowed a TextField (`scripts/check-no-free-text.sh`, tests in `scripts/check-no-free-text.test.mjs`). (4) When the filter keeps nothing, the line "No roaster matches this filter." shows; the unrecognised group is filtered too. (5) VoiceOver: the field, the clear button (44 pt), the sort control and the attribution each have a label and a hint. (6) Cafés (owner, 2026-12-13): the list also shows coffee houses with the cup icon (`PlaceMarkKind.coffeeHouse`, spoken kind "Café"), filtered out by default by the switch "Cafés" beside the filter field (`near-me-cafes`; it shares the field's row so the list keeps its room, and drops under the field at large text sizes). The café search (`MKLocalPointsOfInterestRequest`, `cafe` category, already in `MapKitNearbySearch`) runs only once the switch is turned on, once per radius per opening (`RoastersNearMeModel.setIncludesCafes`; changed by M14-T80: one search per opening, a failed one is not kept); cafés are mixed in as Apple entries, so the sort, the typed filter and the distance apply to them, and a café that the roaster search found too stays once. The switch is kept for the screen only, like the sort. Release note 26.
- acceptance:
  - sorting: by distance (default, nearest first) and by name (A to Z, folded): `NearMeListOptionsTests`.
  - the filter: matches name and town, case and diacritics folded, empty matches all, clipped to 40 characters: `NearMeListOptionsTests`.
  - the filter is cleared when the screen closes: UI test `RoastersNearMeUITests.testTheFilterFiltersTheListAndIsNotKept` (type, filter, leave, come back: empty field).
  - the Apple attribution sits at the trailing edge of its row: UI test `RoastersNearMeUITests` (identifier `near-me-apple-credit-<id>`).
  - the free-text check passes with the one allowed file: `scripts/check-no-free-text.test.mjs`.
  - cafés are off by default and not searched; the switch mixes them in nearest first, searches once, and takes them out again; the list rules apply to them: `NearMeCafesTests`. UI: `RoastersNearMeUITests.testCoffeeHousesAreFilteredOutUntilTheSwitchIsOn` (default off, on shows three with the café icon and kind), `testTheListSortsByDistanceOrByName`, `testTheSearchFieldFindsACafeOnlyWhenCafesAreOn`.

### M14-T73 iOS: CoffeeDB roaster page: credit beside the name, Add to shelf on the right, and Buy now on a coffee's page
- status: needs-mac-verification (built on branch `task/m14-t70-nearby-roasters`)
- owner: ios-engineer
- batch: ios-nearby-1
- depends: none beyond M7-T95 (the coffee rows, done)
- implements: the owner's phone findings: the CoffeeDB credit sat far below the roaster name; "Add to shelf" sat in the middle of a coffee row; a coffee had no way to its page on CoffeeDB to buy it.
- notes: (1) the roaster page's credit "Data by coffeeDB" stands on the roaster's name line (wraps under it at large text sizes); the name and town stay one VoiceOver element, the credit a link. (2) "Add to shelf" is the trailing button of a coffee row (Learn more on the leading side). (3) "Buy now" (en) / "Jetzt kaufen" (de) on the coffee's page opens the coffee's CoffeeDB page (`coffee.coffeedbUrl`) when it is an https coffeedb.pro link (`CatalogueRecord.creditURL`), in Safari when tapped, with no tag or parameter added. It does not sell anything in the app and is not an affiliate link. (4) The button's label is "Buy now"; the owner may want another word.
- acceptance:
  - the credit stands on the roaster name's line on the roaster page (`catalogue-browse-roaster-credit` beside `catalogue-browse-roaster`); the existing UI test `CatalogueBrowseUITests` covers the credit, the rows and the side-by-side buttons.
  - "Add to shelf" is the trailing button of a coffee row (the `-add` button sits right of the `-learn` button): layout, checked on the owner's phone; no test written for it yet.
  - "Buy now" is shown only for an https coffeedb.pro coffee URL (`CatalogueRecord.creditURL`, existing rule) and opens it in Safari: shown on the fixture's coffee page by `CatalogueBrowseUITests.testLearnMoreOpensTheCoffeePageWhichCanAddToShelf`; opening Safari is the owner's phone check. Release note 26.
  - all strings in the String Catalog in English and German; no colour literal outside `Theme.swift`.

### M14-T77 Website of a CoffeeDB roaster on the nearby list (follow-up of M14-T71): contract, backend and app
- status: needs-mac-verification (backend part done 2026-12-13 on branch `task/m14-t77-roaster-website`: `GET /roasters` fills `website` from the stored record, https only, tests in `backend/test/api/catalogue-coffees.test.ts`; app part built 2026-12-13, release note 32 (renumber at merge if taken))
- owner: contract-keeper (contract first), then backend-engineer, then ios-engineer
- batch: none yet (contract change, so on its own; ADR 0070 addendum on the roaster summary)
- depends: M14-T71 (the app side for Apple places is done)
- implements: the owner's request that a CoffeeDB roaster on "Roasters near you" links to its website, as an Apple Maps place does. Today `API.RoasterSummary` (the `GET /roasters` list item) has no `website` field, and there is no per-roaster read, so the list cannot show it.
- scope: (1) contract: add an optional `website` (`x-free-text-from: coffeedb`; no pattern, the free-text lint forbids it, so https is checked in the backend and again in the app by `CatalogueRecord.websiteURL`) to the `RoasterSummary` schema in `contracts/openapi.yaml`, a minor version bump; (2) backend: the list read fills `website` from the CoffeeDB record it already stores, no new request to CoffeeDB; (3) app: the CoffeeDB row of `RoastersNearMeScreen` shows `NearbyWebsiteLink` when the summary has an https website (the link view exists from M14-T71), and `CatalogueRecord.websiteURL` is the rule.
- acceptance: the contract lint passes; the backend test returns `website` only when https; the app test shows the link row only for https and the UI test `RoastersNearMeUITests` covers one CoffeeDB row with a website; no new request is sent by the app; the free-text check passes (the website is an untrusted server text, shown read-only, opened only on a tap).
- app note (2026-12-13): the link also shows on the "unrecognised" CoffeeDB rows (same data, same https rule); no UI test covers that row; check on the phone that the note button on a row with a link sits right (reviewer's nit).
- notes: the website is not part of the nearby search's privacy story (it is CoffeeDB data, like the name); no affiliate tag is added.

### M14-T74 iOS: a bag set as primary on its own screen moves to the first place on the title screen
- status: needs-mac-verification (built 2026-12-13 on branch `task/m14-t74-shelf-primary`; the Mac run on the merged tree (with `origin/main` efa1aeaf): build, `CupmarkTests` 2587 passed (StoreKitTestSessionTests skipped: it hangs, two minutes each), UI classes of the Home, Shelf and bag screens 70 passed, 0 failed; waits for the reviewer and the owner's phone check). Release note 23.
- owner: ios-engineer
- batch: ios-shelf-2
- depends: M2-T178 (the bag screen's "Set as primary"), M2-T153 (the carousel goes to the first page), M14-T64 (the select and scroll mechanism)
- implements: owner's phone finding of 2026-12-12/13: after "Set as primary" on the bag screen, the screen closed and the title screen already showed the bag in the first place, with no movement.
- notes: (1) Cause: the store's save reloads the title screen while the bag screen is still on top (`reloadHome`), so the carousel's reorder ran unseen behind it. (2) `ShelfEntryEditorScreen` tells its `BagScreen` owner (`onMakingPrimary`) before the write; `ShelfScreen.holdHomeOrder` keeps the rows the carousel showed (`PrimaryHold`), and `reloadHome` does not update the carousel while the hold is set. The carousel shows the held rows. (3) On return (`isOnScreen` true), `releasePrimaryHold`: when the bag is first now (`HomeCarouselModel.isMoved`), the shelf scrolls into view (`BagBurst.scrollDuration`, at once under Reduce Motion), then `HomeCarouselModel.showPrimary` and `update` move the tile (or the page slides there from another page, without a second motion, as `makePrimary`). The selection follows the bag, so the carousel is on page 0. No burst and no haptic on this path. (4) Without a move (the write failed, or the bag was first already) the hold is only released. (5) The order itself (`ShelfOrder`, `moveShelfEntry(_:to: 0)`) is unchanged.
- acceptance:
  - A bag made primary on its screen is the first tile when the title screen is back, and Add Brew opens with it: UI test `BagOrderUITests.testSetAsPrimaryInTheTopBoxMakesTheBagTheFirstOne` (extended in this batch only where needed).
  - From the first page the tile slides (`reorderCount` +1); from another page the page slides and the tiles do not reorder on top: `HomeScreenTests` (`testAPrimaryBagOnTheFirstPageSlidesItsTile`, `testAPrimaryBagFromAnotherPageSlidesThePageWithoutAReorder`, `testAMovedBagIsOneThatIsFirstNowAndWasNot`).
  - Reduce Motion: the move is at once, no scroll animation (code path; the animation itself is not asserted by a test).
  - Not verified on a Mac: the animation's look on the phone (owner's check).

### M14-T75 iOS: a long bag name fits in two lines (it shrinks before it is cut)
- status: needs-mac-verification (built 2026-12-13 on branch `task/m14-t74-shelf-primary`; `BagTitleFitUITests` passed on the Mac after the fixture fix; waits for the reviewer and the owner's phone check). Release note 23.
- owner: ios-engineer
- batch: ios-shelf-2
- depends: none
- implements: owner's phone finding of 2026-12-12/13: a long bag name ran on over many lines on the bag screen.
- notes: `BagTypeScale.nameLineLimit` (2) and `BagTypeScale.nameMinimumScale` (0.6). The bag screen's name (`BagHeader`) and the photo viewer's title (`BrewPhotoViewerScreen`) use `lineLimit` and `minimumScaleFactor`, and no longer `fixedSize`, so the text shrinks to fit two lines before it is cut. Dynamic Type still sets the size; the floor is 60 % of it. VoiceOver reads the full name (the label is unchanged). The Home bag labels already wrapped to two lines with a scale (`BagFigure`, M14-T60 era) and are unchanged. The fixture `-CupmarkUITestLongBagName` gives the first bag the longest own name the app takes, 39 characters (`UITestFixtures.longBagName`; the limit of an own name is 40, `BagTextRules.maxCharacters`; a longer fixture was refused by the store and the shelf never loaded).
- acceptance:
  - Constants and the two uses in the source: `BagTypeScaleTests` (`testALongNameIsTwoLinesAndShrinksToAFloorBeforeItIsCut`, `testTheBagNameAndTheViewerTitleUseTheTwoLineRule`).
  - UI test `BagTitleFitUITests.testALongBagNameStaysInTwoLinesOnTheBagScreen`: the name's frame is at most 2.5 title lines high at the default size, and its label is the whole name.
  - Not verified on a Mac in this session unless run; the owner's check at the largest Dynamic Type sizes.

### M14-T76 iOS: the title screen's cold start: placeholder cards with a shimmer, no wait for pictures, and the cold start timed in the log
- status: needs-mac-verification (built 2026-12-13 on branch `task/m14-t74-shelf-primary`; measurements in the notes; waits for the reviewer and the owner's phone check). Release note 23.
- owner: ios-engineer
- batch: ios-shelf-2
- depends: M14-T48 (the loading gate), M14-T60 (the pop-in of a bag whose look is made after it is shown)
- implements: owner's phone finding of 2026-12-12/13: on a cold start the parts of the title screen load one after another and leave empty space.
- notes: (1) Reading (the awaits before the first draw): the top waits for the store read (synchronous in `onAppear`) and the cached entitlement (`trialBanner.reload`); the group (nearby, "New today", the community strip) waits for every section or the 1.5 s time limit (`HomeLoadGate`). Community waited for the picture reads and the looks of its bags before it reported (`preloadLooks`); it now reports once its bags are in, and the looks are made behind them (`Task`, the pop-in of M14-T60 shows each look when it is ready). (2) Placeholders: `HomePlaceholder` was an empty row of the section's final height; it is now `SkeletonCard` (`Theme.swift`), a `Surface` card of that height with a `Theme.busy` shimmer sweeping across it every `BagPopInTiming.shimmerPeriod` (1.6 s). Still under Reduce Motion (no sweep). Only while a section is loading (the phase `placeholder`); a collapsed or empty section shows nothing. Decorative, hidden from VoiceOver. (3) Timing: `HomeLoadTiming` (unified log, category `HomeLoad`, info level): each section's first answer and the group's opening, in milliseconds from the gate's creation (the cold start of the title screen). Nothing is stored or sent. Read with `xcrun simctl spawn booted log show --predicate 'category == "HomeLoad"'` on a simulator run.
- measurements: not captured in this session. The `HomeLoad` lines were written by the simulator runs of `HomeLoadUITests` (passed), but `log show` on the Mac and in the simulator returned no lines for the category, so no numbers are reported. To read them: Console.app on a run, or `log show --info --predicate 'category == "HomeLoad"'` on the Mac while a simulator run is up. Open for the next run.
- acceptance:
  - The community section does not wait for its pictures: `HomeScreenTests`/`HomeLoadGateTests` unchanged (the gate's own rules are unchanged); the code path is in `ShelfScreen.loadCommunity`.
  - The gate's rules (held, together, time limit, late sections) are unchanged: `HomeLoadGateTests`.
  - UI tests `HomeLoadUITests` (the sections appear together and stay still) keep passing on the Mac.
  - Reduce Motion: a still placeholder card, no movement (code path, `HomePlaceholder`).

### M14-T65 iOS: bring the colour back into the roast photos of the 'Roasters near you' and coffee shop tiles on Home
- status: needs-mac-verification (branch `task/m14-t65-nearby-colour`, PR 607). On the Mac on 2026-12-13, on a dedicated simulator: `NearbyUITests`, `RoastersNearMeUITests` and `HomeColumnUITests` 24 of 24 passed; `CupmarkTests` 2587 executed, 5 skipped, 0 failures, with `StoreKitTestSessionTests` skipped (it hung in an earlier run). The smoke set and the device check remain. Release note 22.
- owner: ios-engineer
- batch: none (own branch; it changes the tile every Home strip draws)
- depends: M2-T89 (the tiles and their photos, done), M14-T42 (the source mark, done)
- implements: the owner's report on the Home screen: the tile photos are dark and nearly colourless ("try something and bring colour back in the background tiles"). Cause: the espresso scrim of 72 % to 90 % over the roast photos. ADR 0045 addendum 2026-12-12.
- decisions of 2026-12-12: the owner asked for the photo to keep its colour, with no brown plate and no brown scrim, the tiles at their size, and the logo smaller. The soft text shadow is the lead's choice of the same day, not the owner's. The Reduce Transparency special case is removed: the tile always shows its photo.
- notes: (1) The photo has no scrim and no plate. The cream name and town carry a soft dark shadow (`nearbyTextShadow()`, `Theme.swift`: black 60 % radius 3 and black 35 % radius 8). (2) The bean or roaster icon on a nearby tile is 70 % of its former size (`ThemeIcon.nearbyTileShare`, passed by `CatalogueSourceMark(tileShare:)` and `NearbyPlaceMark`); the whole tile scales, so the clear space holds; the touch area is the whole tile; the lists and page headers keep the usual size. (3) The tile size and text positions do not change. (4) An earlier plate version (espresso at 75 % behind the text, about 6:1 over a white pixel) was built, tested and taken out. (5) `scripts/check-ios-colours.mjs` does not compute text over a photo, so no pairing is listed for it (the count of pairings dropped by the two nearby pairings); the legibility is judged on the device. (6) The 50 roast photos are not grey (median mean chroma about 0.16); none was regenerated and no tint is added. (7) The full 'Roasters near you' screen (`RoastersNearMeScreen`) does not draw these tiles, so it is unchanged.
- acceptance:
  - The tile photo keeps its colour (no scrim, no plate); the cream text carries the two-shadow modifier; a before and after screenshot in the report.
  - The tile keeps its size and its text keeps its place; the existing `NearbyUITests`, `RoastersNearMeUITests` and `HomeColumnUITests` frame checks pass (equal heights, the column start, the 44 pt target).
  - Colours and shadows only in `Theme.swift`; no colour literal in `Nearby/` (`scripts/check-ios-colours.mjs`).
  - Release note 22 in English and German, plain words, at most 140 characters; `scripts/check-whats-new.mjs` passes.
### M14-T66 BUG iOS: Add Brew always uses the primary coffee, not the bag at the first place of the scrolled page
- status: needs-mac-verification (built on branch `task/m14-t66-brew-screen`, batch `ios-brew-1`; the unit tests of `HomeScreenTests`, `BagChoiceTests` and the brew UI tests are run in the batch's Mac run). Release note 22.
- owner: ios-engineer
- batch: ios-brew-1
- depends: none
- implements: owner's phone check 2026-12-12: the title screen's "Add Brew" brewed on the bag at the first place of the page the carousel showed, not on the primary coffee (the first bag of the shelf, "Set as primary").
- notes: (1) Cause: `HomeCarouselModel.brewTargetBagID` returned the selected tile first (ADR 0074 a and ADR 0041: "a bag the user scrolled to stays the one Add Brew uses"), then the first bag. The selected page's first bag won. (2) Fix (owner's decision, 2026-12-13, addendum to ADR 0074 a and ADR 0041): Add Brew always uses the primary bag, the first bag of the shelf; scrolling the carousel only moves the tiles. The Add Brew pill's second line and its VoiceOver label name that same bag, so the pill and the form agree. (3) The repeat-brew path keeps its taps: Add Brew, Save, last rating, Save (4 taps, ADR 0074 a). (4) `BrewBagChoiceScreen` is for the brew, not the carousel; "Set as primary" is unchanged.
- acceptance:
  - With a primary bag that is not on the selected page, Add Brew (and its label) names the primary bag: `HomeScreenTests.testAddBrewIsForThePrimaryBagWhenItIsNotTheFirstTileOnItsPage`, `testAddBrewIsAlwaysForThePrimaryBagNotTheScrolledToOne`, `testAddBrewStaysOnThePrimaryBagOnEveryPage`.
  - The bag choice and the reorder tests keep their meaning under the new rule: `BagChoiceTests` (one assertion updated to the primary bag), `ShelfOrderTests` and `HomeShelfGesturesTests` (unchanged, still hold).
  - No tap is added to the repeat-brew path: `BrewPathUITests.testAddBrewSaveLastRatingSaveIsFourTapsAndStoresTheEarlierNumbers` stays green.
  - A UI test on a shelf with more than three tiles (a second carousel page) is not in this batch: the `shelf` fixture has two bags, so it needs a new fixture (follow-up). The unit tests cover the paged rule.
  - Release note 22.

### M14-T67 iOS: the bag choice of a brew draws the labelled bags, as on the shelf
- status: needs-mac-verification (built on branch `task/m14-t66-brew-screen`, batch `ios-brew-1`; the unit tests `BrewBagChoiceFigureTests` and the `FinishedBagsUITests` choice tests are run in the batch's Mac run). Release note 22.
- owner: ios-engineer
- batch: ios-brew-1
- depends: M14-T60, M14-T63 (the bag pop-in, done as needs-mac-verification), M14-T59 (the look cache)
- implements: owner's phone check 2026-12-12: "choose another bag" on the Add Brew screen listed plain bags with no label and no photo.
- notes: (1) Each card is `BagGraphicView` (the shelf's `BagFigure`, with `title` and `score`), at a bag width of 104 pt (scaled with the text, at most 128 pt), with the look, the whole picture and the pop-in of the bag from `store.bagLookLibrary` (`look(of:)`, `photo(of:)`, `popIn(of:marker:)`). Nothing is made again: the looks already in memory are drawn at once. (2) A bag with no look yet is made by `refresh(_:client:first:)` on appear, as the shelf does, so the pop-in ghost applies. (3) Pure helper `BrewBagChoiceFigure.choice(for:look:)`; the card keeps its button, its VoiceOver label (name and score), its selected trait and `brew-bag-choice`. (4) The card's bag is decorative; the label is read from the button.
- acceptance:
  - A bag with a look in memory is drawn as that look, and a bag without one as the shelf's stock art for its id: `BrewBagChoiceFigureTests`.
  - The label and picture are the shelf's layers for the same look (`BagFigureComposition` equal): `testTheLabelOfALookWithAFrontAndAScoreIsThePhotoLabelAsOnTheShelf`.
  - The cards draw `BagGraphicView` from the library and make missing looks: `testTheCardsDrawTheShelfsBagFromTheLibrary`.
  - No plain stock image on the cards.

### M14-T68 iOS: the brew timer is a countdown with a target time picked from a wheel
- status: needs-mac-verification (built on branch `task/m14-t66-brew-screen`, batch `ios-brew-1`; `BrewCountdownTests`, `BrewTimerTests`, the brew UI tests and `AccessibilityAuditTests` (timer) run in the batch's Mac run). Release note 22.
- owner: ios-engineer
- batch: ios-brew-1
- depends: M2-T21 (the brew timer), M14-T7 (the timer's ticks)
- implements: owner's request: the Add Brew timer counts down from a target time, with a default for the method and a pick list of times, not a stopwatch.
- notes: (1) `BrewCountdown` (`Brew/BrewCountdown.swift`): the wheel's steps (every 5 s to 10 min, then every 15 min to 24 h, a closed list, never typed), `snapped`, the default per method: the median brew time of the method's reference recipes (`ReferenceRange.brewTimeS`) on the nearest step, else a fixed default of the method's class (espresso 30 s, machines 60 s, aeropress and siphon 2 min, moka pot, cezve and french press 4 min, filter brewers 3 min, cold brew 12 h), exhaustive over `Vocabulary.Method`. (2) `BrewTimerModel`: `targetSeconds` (the chosen one, else the method's default; `setDefaultTarget` from `BrewFormModel` at init and on every method change), `chooseTarget` (only before the start), `remaining()` and `remainingSeconds()` (rounded up: the full target at the start, zero when over), `announceEndIfDue()` (VoiceOver "Time is up.", once per run). (3) The stored brew time is still the ELAPSED time the timer ran (`stop`), not the target. The timer keeps running after zero until Stop. (4) No haptic or sound at zero: the app has no such pattern (its haptics are for start, stop, save, primary bag and rating); the VoiceOver announcement is the signal. (5) `BrewTimerRow`: the readout counts down; before the start it shows the target in secondary colour; a "Target time" row (`brew-timer-target`) opens `BrewCountdownSheet` (one wheel, `brew-countdown-wheel`, Done `brew-countdown-done`); the row is disabled while the timer runs. Reset keeps the target. Identifiers `brew-timer-readout`, `brew-timer-start`, `brew-timer-stop`, `brew-timer-reset` are unchanged. (6) Strings: `brew.timer.target`, `.target.hint`, `.announce.ended`, `.value.remaining`, `.value.target` (en and de).
- acceptance:
  - The countdown starts at the default for the method (or at the chosen target), counts down, stops at zero for the readout and announces the end once: `BrewCountdownTests`.
  - The stored brew time is the elapsed time, unchanged by the countdown: `testTheRemainingTimeIsZeroWhenItIsOverAndTheStoredTimeIsStillTheElapsedOne`, and `BrewTimerTests` (unchanged, green).
  - The default follows the method and is on the wheel; a chosen target is kept when the method changes; the target changes only before the start: `testAChosenTargetWinsOverTheDefaultAndCanOnlyChangeBeforeTheStart`.
  - The wheel has only steps, nothing typed (`check-no-free-text.sh`); VoiceOver reads the readout as "Brew time" with the time left; Dynamic Type: the readout and the target row stack at the largest sizes; Reduce Motion: no added motion.
  - The accessibility audit of the timer (`AccessibilityAuditTests`) stays green.

### M14-T69 iOS: the Add Brew form is a wooden drawer that slides up (dark roast wood, a frame, a transparent band at the top)
- status: needs-mac-verification (built on branch `task/m14-t66-brew-screen`, batch `ios-brew-1`; the screenshot of the result is in the scratchpad, the phone check is the owner's). Release note 22.
- owner: ios-engineer
- batch: ios-brew-1
- depends: M14-T45 (the home element system), M14-T46 (the tall sheets)
- implements: owner's request: the Add Brew screen as a wooden drawer that slides up, with a wooden frame and a dark roast wood texture as background; the top of the sheet is transparent, so the title screen shows through.
- notes: (1) Art: `DrawerWood` (`Assets.xcassets/DrawerWood.imageset/drawer-wood.jpg`, 1024x1024), a seamless dark roast oak made with fal.ai `fal-ai/flux/dev` (three candidates, 0.03 USD list each; the candidate with the least grain and the most even dark tone was taken, and its edges were cross-faded so it tiles without a seam). Its extreme pixels are measured in `scripts/check-ios-colours.mjs` (`IMAGES.drawerWood`). (2) `Theme/ThemeDrawer.swift`: `Theme.Drawer` (detent 0.9, corner radius 22, frame 14 pt, frame shade, edge highlight), `DrawerWoodBackground` (the panel, the frame as the same wood darkened with the espresso of the theme, a cream hairline), and `drawerScreen()` (no list background, an espresso navigation bar with light text). Art names and colours only in Theme. (3) `BrewSheet` shows the drawer only while the form is open (`BrewDrawerPresentation`): detent `fraction 0.9` (the band above is transparent, the title screen shows through) and `.large`, the wood as the sheet's presentation background; the rating after the save keeps its sheet. (4) `BrewFormScreen` and `BrewBagChoiceScreen` use `drawerScreen()`; the form's cards (Surface) and its note plates stay as they are. Number and countdown sheets on top keep their own marble. (5) Contrast: cream on the espresso note plate over the wood's lightest pixel and cream on the bare wood are added to `imagePairings` (`scripts/check-ios-colours.mjs`), both at or above 4.5:1. (6) Reduce Transparency: the drawer's picture is opaque and the plates are opaque (as before); the transparent band is the system's dim of the title screen, which the owner asked to keep. (7) No tap count changes: the repeat path is the same.
- acceptance:
  - The Add Brew sheet is a drawer: the wood background and frame, a transparent band at the top of the screen, a detent below the full height: `BrewSheet` (code), the screenshot `after.png`.
  - Text on the wood sits on a plate of the theme, 4.5:1 or more in both appearances: `scripts/check-ios-colours.mjs` (`Cream on the espresso note plate over the drawer wood`, `Cream on the bare drawer wood`).
  - The wood is a seamless tile (wrap difference of the same order as a neighbouring-pixel difference, measured when the asset was made).
  - Dynamic Type: the form scrolls at the largest size inside the drawer; no tap count changes (`BrewPathUITests`).
  - Design note: ADR 0032 addendum 2026-12-13 and `docs/design/home-element-system.md` addendum (the drawer).
  - Release note 22.

### M14-T79 iOS: the drawer's wood is light, not dark
- status: needs-mac-verification (branch `task/m14-t79-light-wood`). What's new release 29 (birch).
- owner: ios-engineer
- depends: M14-T69 (the brew drawer, done)
- implements: the owner's request of 2026-12-13, "the dark wood for the drawer is too dark. let's try a light wood."
- notes: `DrawerWood` is a new light birch plank tile (the owner chose birch from three candidates, birch, maple and ash, with `fal-ai/flux/dev`, about 0.09 USD; one plank cut from the birch picture and repeated three times down the tile, joined sideways with `scripts/art/drawer/seamless.py`; `scripts/art/README.md`). The wood's extreme pixels and the pairings in `scripts/check-ios-colours.mjs` follow: cream on the espresso note plate over the lightest pixel, espresso on the bare wood's darkest pixel (the plank joint) (the count stays 78). The hairline between panel and frame is espresso at low strength (cream did not show on light wood). ADR 0032 has a dated note.
- acceptance:
  - The drawer shows light wood in a readable wooden frame in both appearances (screenshots in the scratchpad: `BrewDrawerUITests`, attachment `brew-drawer-open`).
  - Contrast at 4.5:1 or more in both appearances and with Reduce Transparency: `scripts/check-ios-colours.mjs`, `scripts/ios-colours.test.mjs`; `DrawerThemeTests.testTheDrawerWoodIsLight` keeps the picture and the hard-coded extremes in step.
  - `BrewDrawerUITests`, `BrewPathUITests` and the brew form audit stay green; no tap count changes.

### M14-T86 iOS: the brew drawer's floor is the brown marble, the birch wood stays as its outer frame (owner, 2026-12-14)
- status: needs-mac-verification (`DrawerWoodBackground`: the light birch wood as the outer frame, not darkened (`frameShade` removed), the title screen's marble (`MarbleBackground`, flat espresso with Reduce Transparency) as the floor inside it, a cream hairline at 0.35 where they meet; the frame picture is now sized by the sheet, which also fixes a frame that the scaled-to-fill picture had pushed off the screen; three new pairings per appearance in `scripts/check-ios-colours.mjs` (cream on the note plate over the darkest and lightest marble pixel, the opaque plate with Reduce Transparency); `DrawerThemeTests` updated; `BrewDrawerUITests` passed in light and dark (screenshots `brew-drawer-open` in the builder's scratchpad), `BrewPathUITests` and the brew form audit run on the Mac simulator; the phone check is the owner's)
- owner: ios-engineer
- batch: ios-appeal-2, with M12-T29, M12-T23, M12-T24, M12-T25
- depends: M14-T79 (the light birch wood, done)
- implements: the owner's request of 2026-12-14: "have the birchwood as an outer frame of the drawer but the floor of the drawer to also be the brown marble background."
- notes: `DrawerWoodBackground` (`ios/Cupmark/Theme/ThemeDrawer.swift`) now fills the whole drawer with the birch wood and draws a darker band of the same wood along the edges as the frame. Change it so the floor inside the frame is the dark brown marble of the title screen (`Theme.Art.marble`, as `MarbleBackground` draws it) and the frame is the light birch wood, not darkened any more than it needs to be to read as a frame. The form on the drawer sits on its plates as before (`drawerScreen()`), so no text lands on bare marble (standing rule: text on marble only on `marblePlate()` or a solid `Espresso` bar). The espresso hairline between floor and frame may need a light line now, because it sits on dark marble: decide it by looking at the screenshot. No new art is needed.
- acceptance:
  - The drawer shows a birch wood frame around a brown marble floor, in both appearances (screenshot in the scratchpad: `BrewDrawerUITests`, attachment `brew-drawer-open`).
  - `scripts/check-ios-colours.mjs` and `scripts/ios-colours.test.mjs` cover the new pairings (text and controls over the marble, the frame's wood extremes) at 4.5:1 or more in both appearances and with Reduce Transparency; `DrawerThemeTests` is updated to the new layout.
  - `BrewDrawerUITests`, `BrewPathUITests` and the brew form audit stay green; no tap count changes; a What's new entry for the batch mentions it.

### M14-T78 iOS: Highlight of the day always shows something: the kept list first, one shared load, retries, a calm placeholder
- status: needs-mac-verification (branch `task/m14-t78-highlights-robust`). Release note 25 (23 and 24 are the shelf and brew batches).
- owner: ios-engineer
- depends: M7-T165 (the server answers within its budget, done), M14-T48 (the load gate, done), M14-T49 (the shelf boards, done)
- implements: the owner's report of 2026-12-13, "still no highlights on cold start and on warm start"; ADR 0095 addendum 2026-12-13 (M14-T78).
- cause (read in the code): (1) the answer was held in memory only, so every cold start began with nothing; (2) a failed read set `lastRead` and was not tried again for 60 s (`retryInterval`), so a failure at launch (the first request of a day takes about 6 s on the server, the app gave up at 8 s) left the section empty for the whole session unless the app went to the background and back after a minute; (3) the two start loads (`.task` and the scene becoming active) raced: the second call found `isReading` and returned at once with no cards, and the title screen reported the Highlight as empty (collapsed) to the load gate while the first request was still under way; (4) every failure collapsed the section with no word, so a warm start after a failure showed nothing and sent no request.
- acceptance:
  - The last good list (coffees only, no look candidates) is kept in a file in the Caches folder (`HighlightKeeper`), at most 24 hours; any start shows it at once and fetches behind it; the new list replaces it.
  - One shared load: a call while a load runs waits for it and sends no request; a cancelled caller does not cancel the load.
  - A failed request (also an empty list) is tried again after 2, 5 and 15 seconds; one request is cancelled at 12 seconds.
  - Never hidden silently: skeleton while loading, a calm line "Highlights will appear shortly" (English and German, du style) when all tries failed and nothing is kept; a later success replaces it with no jump (same height as the board).
  - Each try is logged on `os.Logger` category `HomeLoad` (outcome word, try number, duration; no id, no text).
  - Unit tests (`NewTodayTests`: the kept list first, the retry schedule with an injected clock, the failure state, the shared load) and UI tests (`NewTodayUITests`: the first load fails and the second succeeds; the kept list on a warm start; the calm line; `HomeLoadUITests`: the skeleton).
  - Release note 25 in English and German; `scripts/check-whats-new.mjs` passes; `scripts/check-no-free-text.sh` passes.

### M14-T80 iOS: the "Cafés" switch on "Roasters near you" changes the list (bug of TestFlight build 127)
- status: needs-mac-verification (branch `task/m14-t80-cafes-switch`; unit and UI tests run on a Mac simulator, see acceptance; the real-phone check is the owner's).
- owner: ios-engineer
- depends: M14-T72 (the switch, batch ios-nearby-1)
- implements: the owner's report on build 127 (main at fe7188f0): turning "Cafés" on did not change the list, although there are cafés nearby.
- cause: (1) the café search asked Apple's points-of-interest request (`MKLocalPointsOfInterestRequest`) for a radius of 50 or 100 km, while Apple documents a maximum of 2,000 m (`MKLocalPointsOfInterestRequest.maxRadius`, read on the Mac: 2000.0). The iOS 27.2 simulator answers such a request anyway (about 50 cafés, all within 500 m, in Zurich and Berlin), so the simulator and the stubbed UI tests could not show the fault; the owner's phone runs iOS 26.7. (2) Whatever made the request fail there (the out-of-range radius, a network error, or Apple's rate limit: on the Mac the 51st natural-language search within a minute was refused with `loadingThrottled`, and "Roasters near you" makes 4 or 8 phrase searches plus up to 20 town lookups on top of the title screen's), the failure was swallowed (`try?`) and the nil answer was kept for the whole opening, so every later switch reused it and the list never changed, with no word on screen. (3) A second, smaller fault: an older arranging (the run's own, after the towns were placed) could finish after the switch's arranging and put back a list without the cafés.
- fix: the café request is asked at most at Apple's maximum (`MapKitNearbySearch.pointsOfInterestRadius`); one café search per opening serves both distances (Apple answers with the nearest cafés only); a failed café search is kept in the model as a failure, is not cached, and the next switch on asks again; a calm line under the switch says "Cafés could not be loaded. Try again." or "No cafés found in this distance." (English and German, `near.cafes.failed`, `near.cafes.none`); only the newest arranging writes the list (`showGeneration`); `os.Logger` (subsystem Cupmark, category NearMe) logs the café search's start, its counts and its failure as one word (no names, no positions).
- acceptance:
  - A failed café search is shown and tried again on the next switch; on, off, on keeps an answered search; none found says so; one search serves both distances; the request radius never exceeds 2 km: `NearMeCafesTests`.
  - UI: `RoastersNearMeUITests.testAFailedCafeSearchSaysSoAndTheNextSwitchListsTheCafes` (`-CupmarkUITestNearby cafes-flaky`: the first café search fails, the next answers) and `testNoCafeNearbySaysSo`.
  - Strings in the catalogue in English and German (du style); Theme colours only; `scripts/check-no-free-text.sh` passes.
  - Not verified on a real phone: whether iOS 26.7 refuses the 50 km request (the likely cause); the owner checks on the next build that the switch lists cafés.

### M14-T61 Explore a trophy and achievement system for engagement and learning (research and design, no code)
- status: todo (added 2026-12-11, owner request: "explore a trophy and achievement system to motivate engagement and learning around the app and coffee")
- owner: planner first (scope and questions), then an Opus design agent for the note; contract-keeper, ios-engineer and backend-engineer only after the owner has chosen a direction (a later task builds it)
- depends: none (reads the existing log, shelf, brew, taste and vocabulary features)
- implements: owner request of 2026-12-11. This task builds nothing in the app.
- needs: human: the owner picks one direction from the options note (one decision at a time, ADR 0014); the lead records it as an ADR. Anything that adds a cloud cost or a store or sync change goes to the owner first.
- notes: the deliverable is one design note `docs/design/achievements.md` plus a short options summary for the owner. Ideas to look at, not decisions: first steps (first bag, first brew, first rating), streaks that never punish a missed day, variety (new origins, methods, processes, roasters), tasting skill (a taste note found in a blind comparison, a calibrated rating next to the community or a past self), learning paths ("try a washed and a natural from the same country", "brew one coffee four ways"), explorer badges for roasters and places, seasonal or yearly recaps, collections shown on a trophy shelf in the style of the bag shelf. Constraints the note must respect: the invariants of `CLAUDE.md` (no free text, the closed vocabulary only, no third-party SDKs for analytics, no secrets, pay-per-use only, eu-central-1, no user id from the body); everything is computed on the phone from the data already there, kept in the app's local store, with no new server field unless the owner decides so (if a server or sync part is wanted, the note says what it costs); no leaderboards, no public profiles, no comparison with other people, no sharing of personal data (a share card, if wanted, shows only what the person picks); no dark patterns (no loss framing, no fake urgency, no daily pressure, no push by default); every trophy has an off switch and a "hide all" setting; accessible (VoiceOver text for each trophy, Reduce Motion, Dynamic Type, contrast); strings through the catalogue in English and German with the plain tone of the app; which features are free and which paid (free personal logging stays free; the owner decides what is paid); the app-store rules for rewards and notifications; the lawyer checklist if anything touches personal data (`docs/design/privacy-lawyer-checklist.md`); how it fits the new shelf and Home look and the bag pop-in effect (M14-T60) without a heavier Home (the Home freeze lesson M14-T56).
- acceptance:
  - `docs/design/achievements.md` has: the goals (motivation and learning, not time spent), 3 to 4 concept options with a one-screen sketch each (where it lives in the app, what a person sees, an example set of 12 to 20 trophies with names, the rule that earns each, and how it teaches something about coffee), a recommendation with reasons, the data each rule reads (all from existing local data, listed per rule) and whether it is derivable today without new fields, how earned trophies are stored (local only; what happens on a new phone, on sign-out and on deleting my data), the privacy and cost review against the invariants, the risks (gaming, discouragement, notification fatigue), a rough size per option (screens, tasks, tests) and the open questions for the owner (at most 5).
  - The note says in plain words what is free and what is paid per option, and lists the lawyer-checklist items if any.
  - The planner then splits the chosen option into small tasks in this file (a later step, after the owner's decision); this task ends with the note and the owner's choice recorded in an ADR.
  - `scripts/check-no-free-text.sh` passes; no code changes.

### M14-T84 Add Brew: the Cancel and Save buttons are unreadable at the top (owner, 2026-12-13)
- status: needs-mac-verification
- owner: ios-engineer
- depends: M14-T69
- implements: on iOS 26 the two bar buttons of the brew drawer sit on a light glass pill over the dark espresso bar; caramel text on it cannot be read while the list is scrolled to the top (the owner's phone, build 129). Fix: `drawerBarButton()` hides the pill on iOS 26 (guarded by `#if compiler(>=6.2)` because the CI Xcode 16.4 has no such API). What's new release 31.
- acceptance: the buttons read well at the top and scrolled (owner's phone); the brew UI tests pass.

### M14-T85 iOS: the filled buttons on Welcome, What's new and the trial banner use the app's own style (lead, 2026-12-13)
- status: needs-mac-verification (built 2026-12-13 on `task/m14-t50-ios-small-1`, batch ios-small-1; What's new release 32; `scripts/ios-scripts.test.mjs` pins no non-destructive `.borderedProminent`)
- owner: ios-engineer
- batch: ios-small-1, with M14-T50
- depends: none
- implements: ADR 0032 (OnAccent on the accent); `.borderedProminent` writes white on the caramel accent, about 2:1
- notes: `WelcomeScreen.swift`, `WhatsNewScreen.swift`, `TrialBannerSection.swift` use `.buttonStyle(.borderedProminent)`; `ProminentButtonStyle` (`.prominent`, `Theme.swift`) already exists. Destructive buttons keep `.borderedProminent`.
- acceptance:
  - the three buttons use `.buttonStyle(.prominent)`; the tap targets stay at least 44 pt and the UI tests that tap them still find them (same accessibility ids).
  - a contrast check or test pins that no non-destructive `.borderedProminent` is left in `ios/Cupmark` (an existing script check may be extended).
  - a What's new entry (next free release number).

## M19 Quality (three Opus assessments of 2026-12-14; owner decision 2026-12-14: plan and build packages A, B and C, then run the full UI suite)

The plan, the order, the batches, the owner questions and what is not planned are in `docs/design/quality-plan-2026-12.md`. Order: Q1 to Q7 are cheap and safe (checks, docs, alarms, small iOS fixes, two contracts); Q8 to Q14 are backend, infra and test refactors with behaviour unchanged; Q15 to Q19 are the iOS test diet, the sync and store work; Q20 holds every data migration and cost step, each behind `needs: owner decision`. Rules for every task: no behaviour change unless the task says so; never weaken a test to get green (a removed test needs an equivalent one); contract tasks are alone in their pull request and come first; agents use their file's model; where a task says "Opus recommended", the lead asks the owner before using it. The full UI suite (`scripts/local-check.sh --ui-full`) runs once, at the end (M19-T86). CLAUDE.md and `.claude/settings.json` are never edited by these tasks: where a text there should change, the task writes the proposed text to `docs/design/` and the lead applies it after the owner agrees.

### M19-T12 Human: switch the alarms and the budget on in prod
- status: blocked (waits for M19-T10, M19-T11)
- owner: human
- batch: alone (deploy)
- depends: M19-T10, M19-T11
- needs: owner decision (adds a small fixed amount for alarms, about 2 to 4 USD a month ESTIMATE, and needs a prod deploy that the owner approves; the SNS topic needs a subscriber, which the owner sets up in the AWS console with their own address)
- implements: assessment A1; CLAUDE.md "Stop and ask" (prod deploys, real account)
- acceptance:
  - The owner activates the `project` and `stage` cost allocation tags in the Billing console (an account-wide setting; a `human` GitHub issue is opened for it), and sets up a subscriber (their own address, in the AWS console) on the topic `cupmark-prod-alerts`.
  - After the prod flip the budget's tag filter is confirmed on prod (the budget is accepted and shows the tagged cost); dev stays off, so a dev deploy confirms nothing.
  - `prod.failureAlarms.enabled` is `true` in `infra/src/config.ts` (dev stays `false` unless the owner says otherwise); the dev deploy by the lead (ADR 0054) first shows with `cdk diff` only the new alarms; the owner's yes is recorded before the prod deploy.
  - After deploy, a test alarm is forced once (set a threshold to 0 on dev or use `set-alarm-state`) and the owner confirms a message arrives; the result is noted here.

### M19-T22 Backend: optional backfill of the rated markers on existing data
- status: blocked (owner decision)
- owner: backend-engineer
- batch: alone (data)
- depends: M19-T21
- needs: owner decision (changes dev and prod data; see the plan, question 2). Not required for correctness because of the lazy backfill in M19-T21; it only removes the one-time slow read.
- implements: assessment B2
- acceptance:
  - A script `scripts/ops/backfill-rated-markers.mjs` has a dry run that prints counts only (no user ids), an `--apply` that writes missing markers with a conditional put, is idempotent, rate-limited and resumable, and refuses any stage but the one named; tests with the local DynamoDB fake. Dev first; prod only with the owner's yes recorded here.

### M19-T27 Backend: no real token units in the coach window entry
- status: dropped (owner decision 2026-12-14: keep the exact token counts in the 3-minute window entry)
- owner: backend-engineer
- batch: alone (privacy)
- depends: none
- needs: owner decision (privacy trade-off; see the plan, question 3)
- implements: assessment B12 (the residual link of M15-T19: real token units in the 3-minute window entry of `COACH#STATE` until the next request)
- acceptance:
  - The window entry keeps no real token units: either whole credits (recommended) or only a count and a time. Tests: the entry written for a request cannot be mapped to the request's token count; the window and brake rules of M15-T6 behave the same (existing tests pass); docs/05 and the coach privacy text in `docs/` say what is kept.

### M19-T29 Infra: raise the stage throttle and switch the 429 alarm on
- status: blocked (owner decision)
- owner: infra-engineer
- batch: q-ratelimit
- depends: M19-T10, M19-T28
- needs: owner decision (cost and prod deploy; see the plan, question 4)
- implements: assessment B8 (`infra/src/api.ts` lines 141 and 142: prod rate 25, burst 50, concurrency 10)
- acceptance:
  - Prod throttle rate, burst and the API function's concurrency come from `config.ts` with new values chosen with the owner (recommended start: rate 50, burst 100, concurrency 20, ESTIMATE) and a note of the worst case cost in docs/06 (no provisioned concurrency, invariant 5); a test pins the values; the 429 alarm of M19-T10 is on in prod. No deploy by this task.

### M19-T61 iOS: incremental pull with the cursor
- status: needs-mac-verification (unit tests and the smoke set passed on the Mac simulator; device check against dev left: a second pull sends `updated_since`, a delete on another device arrives. Cursor per list in `StoredSyncCursor` (local schema 13, migration test), full read without a cursor, daily, after `full_resync` or a refused cursor; cursors removed when the account is left; docs/05 "App (M19-T61, M19-T64)", ADR 0025 addendum. Done in one branch with M19-T64 at the lead's request, before M19-T66)
- owner: ios-engineer
- batch: q-sync-2 (T61 alone: it changes sync)
- depends: M19-T60, M19-T66 (M19-T66 waived by the lead on 2026-12-15: T61 and T64 were built before it, in one branch)
- needs: owner decision to use Opus (recommended: Opus; store and sync change)
- implements: assessment C1 (`Puller.swift`, `SyncHost.swift`; the merge fetches every local entity)
- acceptance:
  - The puller stores one cursor per resource, requests only changes, applies deletes, and falls back to a full pull on `full_resync`, on a missing cursor and after sign-out (the cursor is part of the account store and removed with it); the merge fetches only the local entities with a changed id. Tests: a recorded pull sequence proves the same local result as the full pull on the same data (differential), an unchanged account issues one small request per resource, a lost cursor recovers, a delete arrives; sync UI tests and the smoke set pass. Schema change (the cursor) goes through the existing migration path with a migration test.
  - A full pull (no `updated_since`) at least once a day, on first start and after `full_resync`, because an incremental pull does not carry a curator's publish or unpublish (`curated_revision`, ADR 0069 point 7; lead decision 2026-12-15, ADR 0101); test: a curated change reaches a device within a day.

### M19-T64 iOS: use the key instead of list-and-match
- status: needs-mac-verification (unit tests and the smoke set passed on the Mac simulator; device check against dev left: a create repeated after a lost answer makes no duplicate. `OutboxOperation.idempotencyKey` (local schema 13) made at the first send and kept; a repeat sends the same key and the body sent then; list-and-match removed; the four creates accept 200 (`APIClient.isSuccess`, generated file untouched))
- owner: ios-engineer
- batch: q-sync-2 (alone: sync)
- depends: M19-T63, M19-T61
- needs: owner decision to use Opus (recommended)
- implements: assessment C3
- acceptance:
  - The outbox stores one key per create; a retry after a lost answer reuses it; the list-and-match recovery code is deleted; tests with a stub that loses the first answer prove no duplicate and that the local entity is linked to the server id; sync tests and the smoke set pass.
  - The four creates accept 200 as well as 201 (`APIClient.send` requires `endpoint.successStatus`; contract 0.41.0 documents 201 only).

### M19-T79 Human: migrate prod brew items
- status: blocked (owner said yes on 2026-12-17; the owner runs the prod steps, GitHub issue #759)
- owner: human
- batch: alone (prod data)
- depends: M19-T78
- needs: owner decision (prod data change; the owner says yes after reading the dev result). A `human` issue with the checklist: backup confirmed, time window, the three script steps, the check, the rollback.
- implements: assessment C5
- acceptance:
  - Prod counts equal before and after, a sample of 20 accounts compared by export, `brewKeyLayout=v2` on in prod, results noted here.

### M19-T80 Backend: remove the old brew layout and the pointer item
- status: blocked (owner said yes on 2026-12-17; runs after 7 days on v2 in prod and the owner's "go" in issue #759)
- owner: backend-engineer
- batch: alone
- depends: M19-T79
- needs: owner decision (deletes old items: run `--finish` first; deleting data is on the stop list)
- implements: assessment C5
- acceptance:
  - The v1 read path, the `BREWID#` pointer, the retry on GET and the twin (`migratedAt`, `migratedFrom`) rules are removed; `scripts/seed-dev-test-data.mjs` and its test write v2; the Scan note in `scan.ts` is removed; tests updated; docs/05 data model shows the new keys; the `brewKeyLayout` setting is removed (v2 only). Rollback: redeploy the M19-T77 code (ADR 0103, step 5).

### M19-T81 Infra and backend: sparse index for the nightly job
- status: blocked (owner decision)
- owner: infra-engineer
- batch: alone (cost)
- depends: M19-T23
- needs: owner decision (a new index adds write cost and a build of existing data; see the plan, question 7). Only after the scale trigger of docs/05 step 8 is near, or earlier if the owner prefers.
- implements: assessment C6 (new sparse GSI projecting brews, shelf entries and profiles)
- acceptance:
  - The GSI is created through CDK with a name `cupmark-` style per guards, a sparse key (the attribute is present only on those item types and written by the repository), keys-only or minimal projection (cost shown in docs/06); a backfill script for existing items (dry run, apply) as in M19-T22; the nightly job reads the index instead of the table (old path kept behind a flag until a dev comparison of the aggregates is equal); tests pin the sparse rule and that the GSI projects no free text.

### M19-T82 Backend: nightly job reads from the index only
- status: blocked (waits for M19-T81)
- owner: backend-engineer
- batch: alone
- depends: M19-T81
- implements: assessment C6
- acceptance:
  - After the dev comparison is equal and the owner agrees, the table Scan path is removed; the memory and timeout in `infra/src/config.ts` are re-checked against a 20,000-brew run and written in the comment.

### M19-T84 Human: delete merged `task/` branches on the remote
- status: blocked (owner decision)
- owner: human
- batch: alone (repository)
- depends: none
- needs: owner decision (deleting remote branches; 434 merged on 2026-12-14; see the plan, question 9)
- implements: assessment B5
- acceptance:
  - The lead lists the branches whose head is already in `main` (a dry run written into the issue), the owner says yes, and only those are deleted with one `git push --delete` per batch of 50; open pull requests' branches are never touched; the list and count are noted here.

### M19-T85 Backlog: move finished tasks to `backlog/DONE.md`
- status: in-progress
- owner: infra-engineer
- batch: alone (backlog; the lead picks a quiet moment with no other open branch editing BACKLOG.md)
- depends: M19-T5
- implements: assessment B5 (10,462 lines, 819 tasks on 2026-12-14; the file is read by `scripts/check-whats-new.mjs`, `scripts/deploy-gate.test.mjs`, `scripts/check-workflows.test.mjs`, the skills `status`, `plan-milestone`, `next-task` and the agents `planner` and `reviewer`)
- acceptance:
  - Tasks with status `done` (and a milestone's text when all its tasks are done) move to `backlog/DONE.md` unchanged in order and wording; `BACKLOG.md` keeps the header, the status table, every non-done task and the milestone headers; ids still resolve across the two files (the parser test of M19-T5 reads both and checks `depends:` ids); every script and skill file that reads BACKLOG.md still works, and the skills are not edited by this task (the proposal for their text goes into `docs/design/` and the lead edits `.claude/` after the owner agrees).

### M19-T86 Human: the full UI suite at the end
- status: blocked (waits for every iOS task of M19)
- owner: human
- batch: alone (Mac)
- depends: M19-T14, M19-T15, M19-T16, M19-T58, M19-T61, M19-T64, M19-T69, M19-T75, M19-T75b
- needs: the lead runs it on the Mac (`scripts/local-check.sh --ui-full`), first reading `scripts/nightly/full-ui-run.sh --status`; a `human` issue is opened for any failure the lead cannot explain.
- implements: owner decision 2026-12-14
- acceptance:
  - The full UI suite is green on the merged `main`; the result and the time are noted here and in `docs/design/quality-plan-2026-12.md`; a failure becomes a GitHub issue and a fix task before any build is requested.

### M19-T91 Ops: smoke the admin read routes and the admin photo store after the dev deploy of M19-T31
- status: todo
- owner: lead
- batch: alone (needs a dev deploy)
- depends: M19-T31
- needs: a dev deploy of the merged M19-T31 (ADR 0054); the admin page or admin token
- implements: review of M19-T31 (the admin-read role now has a `dynamodb:LeadingKeys` condition; a missed prefix would be AccessDenied)
- acceptance:
  - Each admin read route answers 200 (or 404 for an unknown id) and `cupmark-dev-admin-read` logs show no AccessDenied: placements, placement_counters, feedback, subscriptions and data_requests (a live and a deleted account), rebuild_status, audit, proposals, moderated_beans, thresholds, contributions, unverified_beans (with one bean in the queue), curated_makers, curated_entries, photos (a tutorial photo, and a contribution or label photo). The result is written into M19-T31.
- progress (2026-12-15): the dev deploy of M19-T31 ran. The lead has no admin token, so no admin route could be called. `cupmark-dev-admin-read` has no invocation since the deploy and no AccessDenied in its log. Waiting for the owner to open the admin page on dev once (a `human` item); then the lead reads the logs.
  - Open question to settle with that photo test: `GET /admin/photos/{id}` serves contribution, label and curated photos from `contributions/`, `labels/` and `catalogue/`, while the admin-read role has `s3:GetObject` only on `tutorial/*` (`infra/src/admin.ts` around line 226); if those kinds answer 500, open a separate infra task to grant the exact prefixes.

- progress (2026-12-16): the owner opened the dev admin page. Server log of the three admin functions for that hour: `adminGetRebuildStatus` 200 (admin-read), `adminListAudit` 200 (admin-read), `adminListHighlightPool` 200 (admin-highlight), `adminListTutorials` 200 and `adminGetTutorial` 200 (admin-tutorials); no AccessDenied in any of them. The owner saw no error on the page. Still open: the routes with no screen on the page (placements, placement_counters, feedback, subscriptions, data_requests, proposals, moderated_beans, thresholds, contributions, unverified_beans, curated_makers, curated_entries, and `GET /admin/photos/{id}` for contribution and label photos) need a direct call with an admin token; the lead has none and will not ask for one. Open question about contribution and label photos (`s3:GetObject` only on `tutorial/*`) stays open.

### M19-T100 iOS tests: the StoreKit renewal-and-refund test times out in group runs
- status: todo
- owner: ios-engineer
- batch: alone (test)
- depends: none
- evidence: 2026-12-17, on the Mac, `StoreKitTestSessionTests.testARenewalAndARefundArriveThroughTheUpdates` failed with "timed out (session [0:1, 1:1], posted 1, recorded 1, owed [])" (StoreKitTestSessionTests.swift:300) in three full unit runs (M20-T12, M20-T14, and a group run of the class), and passed when run alone and in later full runs. CI skips this class (ADR 0055), so only the Mac shows it.
- acceptance:
  - Find why the update seen by the test arrives late or twice when other tests ran before it (shared StoreKit test session state, a second `Transaction.updates` listener, a leftover transaction from the previous test) and fix the test or its support code so it passes in the full unit run ten times in a row on the Mac; never raise the timeout, skip or bound the test as the fix; report the root cause in the pull request.

## M20 Sharing always on, with an opt-out for subscribers (ADR 0102, owner decision 2026-12-16; supersedes ADR 0087 and M16-T16 to T20)

Owner: a person's coffees and ratings always go into the common database, this is part of onboarding, and people with a subscription may opt out; when an opted-out subscriber lapses, sharing turns on again with a one-time notice. Lawyer-gated: everything is built dark behind a build switch in the app and a server switch (SSM parameter, off in every stage); both are turned on in dev for tests (owner rule of 2026-12-10: one letter, assume ok for dev); prod and every App Store build stay as today (opt-in, off by default) until M20-T11 and M20-T13. Invariants kept: 3 distinct raters (invariant 4, ADR 0079), no free text, user id from the token, closed vocabulary, EU, pay-per-use, no new resource with a fixed fee. The shelf statistics choice of ADR 0086 (M16) is not touched.

Design choices (argued in ADR 0102): (1) the old `contribute_to_aggregates` cannot carry the new meaning because a stored `false` cannot be told apart from "never chose", so a new optional `consent.sharing_opt_out` is added and the old flag is ignored by the server while the switch is on; (2) the server computes who counts from the entitlement at every nightly rebuild (counts unless subscribed and opted out), so a lapse needs no write and no client flag is trusted; (3) the profile response carries a read-only computed `sharing` object (`counts_in_aggregates`, `opt_out_available`), which is also how the app learns about the lapse and how the app knows the server switch is on; (4) the "seen the notice" marker lives on the phone only (a second device may show the notice again, accepted); (5) the trial counts as free for the opt-out (owner confirmed 2026-12-16), and after a lapse all ratings count again, also those made while opted out (owner, 2026-12-16).

| Batch | Tasks | Notes |
| --- | --- | --- |
| alone (contract) | M20-T1 | `sharing_opt_out`, `sharing` |
| alone (infra) | M20-T2 | server switch parameter |
| sharing-backend | M20-T3, T4 | profile, then nightly rebuild |
| alone (docs) | M20-T5 | wording drafts, en and de |
| alone (human) | M20-T11 | lawyer and the owner's go |
| alone (store) | M20-T6 | local store |
| alone (sync) | M20-T7 | profile PUT and pull |
| sharing-ios | M20-T8, T9, T10 | onboarding, Settings, notice (one macOS run) |
| alone (ios) | M20-T12 | What's new and flow tests |
| alone (human) | M20-T13 | pages, App Privacy answers, prod switch |

### M20-T11 Human: the lawyer decides, and the owner says go
- status: blocked (owner action; release gate for prod and for every App Store build)
- owner: human
- batch: alone (human)
- depends: M20-T5
- needs: human. A `human` issue for the owner with: "The owner wants every person's coffees and ratings to go into the combined numbers always, explained in onboarding, with an opt-out only for subscribers (ADR 0102). If sharing cannot be refused it is not a GDPR consent. Please ask the lawyer the questions of docs/design/privacy-lawyer-checklist.md section 5: the legal basis (contract, legitimate interest) and whether 'necessary' is defensible; consent-or-pay (EDPB opinion 08/2024); the exact words in en and de from docs/design/sharing-always-on-texts.md; testers (notice enough?); the lapse rule; the trial; the shelf statistics choice staying an active opt-in; roasters as receivers of combined numbers; the App Privacy answers." The lawyer may answer: go, go only if free people can also object (the opt-out then becomes 'stop sharing' for everyone and ADR 0102 changes), or no (keep the opt-in of ADR 0017 and close M20 unbuilt). Owner rule of 2026-12-10: collect the questions into the one letter; dev is built and tested as if the answer were yes.
- acceptance:
  - The answer and the owner's go are recorded in the issue; each required change is a task; no switch is turned on in prod before both.

### M20-T13 Human: privacy pages, App Privacy answers and the prod switch
- status: blocked (waits for M20-T11; owner action)
- owner: human
- batch: alone (human)
- depends: M20-T11, M20-T12
- needs: human. After the lawyer's go: the approved words go into the privacy and terms pages (`site/index.html`, `site/de/index.html`, a pull request the lead prepares), the owner enters the App Privacy answers in App Store Connect, and the owner agrees to turn the server switch on in prod (parameter value, owner's prod approval as for any prod deploy) and to build the app with the build switch on. The retired opt-in text stays on the pages until then. A `human` issue lists these steps.
- acceptance:
  - The pages, the App Privacy answers and both switches match the approved text on the same day; the owner has read the dev run first; a test in `scripts/site.test.mjs` pins the changed page text if the counts there change.
