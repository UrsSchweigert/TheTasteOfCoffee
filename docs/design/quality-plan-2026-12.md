# Quality plan, December 2026 (milestone M19)

Source: three Opus assessments of 2026-12-14 (main at 2926f75d). Owner decision 2026-12-14: plan and build packages A, B and C, then run the full UI suite once. The tasks are in `backlog/BACKLOG.md`, milestone M19 (86 tasks, M19-T1 to M19-T86).

Rules for the whole plan: no invariant changes; contract tasks are alone in their pull request and come first; at most six related tasks per batch; one Mac job at a time; every iOS batch runs the smoke set; agents use their file's model (Opus only after the owner says yes; recommended for T59, T61, T62, T64 to T69, T74, T76, T83); CLAUDE.md and `.claude/settings.json` are never edited by a task, the lead applies proposed text after the owner agrees.

## Checked against the code (2026-12-14)

Confirmed: ten script tests run in no workflow; alarms exist only for the nightly and highlight jobs and `failureAlarms.enabled` is false in dev and prod (`infra/src/config.ts` lines 183, 184); no Budget resource, only a naming guard (`guards.ts` line 248); six `requirePaid` call sites; `hasRatedBrewOfBean` at `repository.ts` line 1032; `-CupmarkTilesPerPage` read in `HomeCarouselView.swift` line 163, UI tests pass it; `Task {}` at `ShelfScreen.swift` line 700 and the save notification at line 713; the differential test constant at `differential.test.ts` line 293; prod throttle 25/50 and concurrency 10; the SDK stays external in `backend/scripts/build.ts`; five agents `model: sonnet`, `reviewer` `opus`; CLAUDE.md line 33 and line 91 are as described; `site-prod.yml` has the `allow_drafts` override; ADR 0039 still says accepted; the contract header already has `x-free-text` markers and says 0.23.0 accepts the curated name and maker from the app; the commission figures differ between docs/06 and docs/08.

Adjusted or not confirmed:
- 429 is already documented in the contract (62 matches), so the finding's implied contract change for B8 was dropped; M19-T28 only checks the body shape.
- The stale change-stream comment: only `account.ts` line 35 still mentions a stream; the `repository.ts` line 883 reference was not found (line 235 only says "stream consumers"). M19-T9 checks the whole file.
- The per-placement counter at `repository.ts` line 1519 was not found at that line; M19-T24 locates it by `placementCounterKey`.
- Not re-measured: line counts of large files, the 24 waits and 11 sleeps in UI tests, the 434 remote branches, the 24 draft markers, the trial contradiction lines in docs/04 and docs/08 (M19-T7 re-checks each before editing), the M15-T19 residual link (M19-T27 re-reads M15-T19 first).
- The Test data tool in release builds: the gate cannot be a `#if DEBUG` because TestFlight builds need it; M7-T145 already owns its removal, so M19-T14 only gates the launch arguments.

## Order and batches

Cheap and safe first, then refactors that keep behaviour, then the large iOS work, then data and cost steps behind decisions.

| Batch | Tasks | Content | Owner agents | Mac | Effort (one engineer-session = about half a day) |
|---|---|---|---|---|---|
| q-ci | T1 to T5 | CI runs all script tests, check for unrun tests, secret scan, SDK allowlist, backlog status parser | infra | no | 2 sessions |
| q-docs | T6 to T9 | superseded ADRs, contradictions, handover notes proposal, stale comments | infra, backend | no | 1.5 |
| q-alarms | T10, T11 (T12 later) | alarms for API and functions, one Budget | infra | no | 2 |
| q-site | T13 | legal pages never go up with the drafts override | infra | no | 0.5 |
| q-ios-1 | T14 to T16 | debug gates, coalesced Home reloads, accessibility fixes | ios | yes | 2 |
| T17 then T18 | T17, T18 | contract paid marker, central paid check | contract-keeper, backend | no | 1.5 |
| q-freetext | T19 (alone), T20 | free-text register, check reads it | contract-keeper, infra | no | 1.5 |
| q-backend-1 | T21, T23 to T26 | rated marker, nightly parallel segments, counter conflict, error fingerprint, SDK decision | backend | no | 3 |
| q-ratelimit | T28 (T29 later) | write rate limit, off by default | backend, infra | no | 1 |
| q-infra-1 | T30, T31 (T32 needs owner) | IAM test from code, leading keys on admin read | infra | no | 2 |
| q-refactor-1 to 3 | T34 to T42 | one route table, split repository, coffeedb-store, router, large functions | backend, infra | no | 5 |
| q-tests | T43 to T46 | one step list, composite deploy action, differential test cause, behaviour tests for site and docs | infra, backend | no | 3 |
| q-tests-ios | T47, T48 | iOS script tests to behaviour tests | ios | yes | 2 |
| q-comments | T49 to T51 | comment rule and sweep, generated L10n | backend, ios | yes | 3 |
| q-uitests-1 and 2 | T52 to T58 | settled markers, parallel workers, move checks to unit tests, root-view tests, measure | ios | yes, long | 6 |
| q-sync-1 and 2 | T59 to T64 | change cursor and idempotent creates (contract, backend, iOS) | contract-keeper, backend, ios | yes | 6 |
| q-store-1 to 3 | T65 to T69 | rollback safety net, throwaway context, delete old rollback, sync off the main actor | ios | yes, long | 6 |
| q-views-1 and 2 | T70 to T75 | split big views and SyncEngine, Swift 6 | ios | yes | 5 |
| q-data | T76 to T84 | brew sort key migration, sparse GSI, schema squash, branch cleanup | backend, infra, ios, human | partly | 5 plus owner waiting time |
| alone | T85 | backlog split into DONE.md (quiet moment) | infra | no | 1 |
| alone | T86 | full UI suite once at the end | human (lead) | yes, 1 to 2 hours | 0.5 |

Total about 50 engineer-sessions (a rough guess, ESTIMATE). The Mac is the bottleneck: batches marked yes run one after another.

Critical path: T19 to T20 is short; the long chain is the iOS one: T65 (rollback tests) to T66 to T68 (throwaway context) to T69 (sync off the main actor) to T74 (split SyncEngine) to T75 (Swift 6), with T59 to T61 (cursor) and T62 to T64 (idempotency) feeding T69. The data chain T76 to T80 only starts after the owner's yes and the restore drill T33.

Suggested start (can run in parallel on different machines): q-ci, q-docs, q-alarms in one wave without the Mac; q-ios-1 on the Mac at the same time.

## Steps that need an owner decision

| Task | Plain question | Recommendation |
|---|---|---|
| T3 | Which secret scanner may run in CI? | Gitleaks (open licence, runs on our runner, sends nothing out). Only ask if the lead disagrees. |
| T8 | May we move the lead's working notes out of CLAUDE.md into a docs file and fix three stale lines in CLAUDE.md? (an earlier note of yours said the opposite) | Yes: CLAUDE.md is read by every agent every time, so shorter is cheaper and clearer. The lead edits it after your yes. |
| T7 | If two documents disagree and no decision settles it (trial length, Apple's cut), which one is right? | The task lists only real conflicts; answer them one by one. |
| T12 | Switch the alarms and the budget on in prod, which adds a few dollars a month and needs a prod deploy? | Yes. Without alarms the last outage ran for days unnoticed. Cost about 2 to 4 USD a month (ESTIMATE). |
| T13 | May the live website go up while the privacy and terms pages still carry draft marks? | No. Leave those pages out of the upload until the lawyer has checked them. |
| T22 | Write the "rated" marker into old brews of dev and prod now, or only when someone looks them up? | Only when looked up (already built in T21). Skip the backfill unless the first lookups are slow. |
| T27 | The coach keeps a short note with exact token counts for 3 minutes. Round it to whole credits so it cannot be linked back to one request? | Yes, round it. Small loss of precision, closes the privacy gap. |
| T28, T29 | Add a per-person limit on writes and raise the server speed limits? | Yes to the limit with the switch off first; raise the speed limits only when real traffic needs it. Cost: one small database write per write request. |
| T32 | Apply the narrower AWS guardrail policy (the owner runs the apply script)? | Yes, after the lead shows the dry run. |
| T33 | May the lead create a restored copy of the dev database for a drill and delete it afterwards? | Yes, dev only, costs cents. Do it before any data migration. |
| T59, T61, T62, T64 to T69, T74, T76, T83 | May these store and sync tasks use the Opus model? | Yes for the sync and store tasks (T61, T64 to T69, T76, T83); default model for the others. |
| T76 to T80 | Change how brews are stored in the database (a one-time migration, dev first, prod only with your yes)? | Yes in principle, dev first with a restore drill; ask again before prod. Not urgent: do it before real users have years of brews. |
| T81, T82 | Add a second index to the database so the nightly job stays fast with many users (adds some write cost)? | Not yet. Do T23 first; build the index only when the nightly run takes more than half its time limit. |
| T83 | Squash the 12 app-database versions into one before launch, which may reset the local cache on TestFlight phones? | Yes before the public launch, with a reset of the local cache only (the server data stays and is pulled again). |
| T84 | Delete the 434 merged `task/` branches on GitHub? | Yes, after a dry-run list; open pull requests are never touched. |

## Owner answers of 2026-12-14

- T27: no, keep the exact counts (task dropped).
- T28: yes, built with the switch off. T29 (raising the speed limits) stays blocked until real traffic needs it.
- T33: yes, dev only; the restored copy is deleted after the drill.
- Opus for the store and sync tasks (T61, T64 to T69, T76, T83): yes. Everything else, and all reviews, stay on the default model unless the owner says otherwise.
- Still to ask: T22, T32, T84, T76 to T80 (before they run), T81/T82, T83.

## What is not planned

- C10 (reviews and the Mac UI result enforced by GitHub: required review, a signed result check). The owner did not ask for it. Recommendation: not now; it adds friction for a one-person project. Revisit when a second person pushes code.
- Editing CLAUDE.md or `.claude/settings.json` (including the deny rule for reading `.env`, which is the owner's to add).
- Removing the Test data tool (M7-T145 already owns it).
- Any new product feature, any new AWS resource with a fixed monthly fee, a WAF, a second region.
- Applying a changed guardrail policy, a prod deploy or a prod data migration without the owner's yes.

## Proposed additions (not in the backlog)

- A Release-configuration build in CI or the local check, to catch code that compiles only in Debug (T14 adds it as a one-off).
- A dependency-update routine (npm audit and Swift package review) once a month; none is planned today.
- If T58 shows the UI suite still above 30 minutes, a second round of moving checks to unit tests. T58 did (87 minutes of UI tests): see the Results. Follow-up: move the long, mostly static checks of `SmallPhoneLayoutUITests`, `BagScreenUITests` and `PaywallUITests` to view-model or snapshot-free unit tests, and try 3 workers, without dropping any check.

## Results (filled in by T58 and T86)

Full UI suite time before: about 135 minutes serial, 73 with 2 workers (M14-T50). After (M19-T58, 2026-12-16, first parallel run, 2 workers, commit of `origin/main` at the branch start): the whole `scripts/local-check.sh --ui-full` took 102 minutes (6,117 s), of which the UI tests took 87 minutes (5,238 s); the unit tests ran 2,963 tests (5 skipped, 0 failures) in about 4 minutes. UI tests: 319 counted by Xcode (314 passed, 3 skipped, 2 failed). The previous serial run took 145 minutes for 316 tests (nightly 2026-12-16 02:35, commit 8ffdb8d2), so two workers cut the total by about 30 percent. The target of 30 minutes was not reached. Why: T54, T55 and T56 moved only 4 of 332 UI tests to unit tests (T55 and T56 moved none), so "about 60 flow tests" was not reachable. No coverage was reduced.

Failures (both passed when re-run alone, 138 s together, so they are load-sensitive, not broken): `TutorialUITests.testTheTutorialPassesTheAccessibilityAuditAtBothTextSizes` ("Dynamic Type font sizes are partially unsupported") and `ShelfSwipeUITests.testASwipeTurnsOnePageAndNeverOpensABagItsMenuOrTheScanner` ("a short flick did not turn the page"). Nothing was weakened or skipped. The nightly run at 02:30 is the next data point.

Five slowest classes (sum of test seconds over both workers, tests in the class): `SmallPhoneLayoutUITests` 815 s (22), `BagScreenUITests` 632 s (17), `PaywallUITests` 322 s (6), `RoastersNearMeUITests` 294 s (15), `BrewPathUITests` 293 s (7).
