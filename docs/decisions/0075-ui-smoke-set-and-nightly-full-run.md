# 0075 A smoke set of UI tests per batch; the full suite before a build and every night on the Mac

- Status: accepted
- Date: 2026-12-08
- Decided by: owner (2026-12-08: the smoke set, the three occasions for the full suite, the Mac and not GitHub for the nightly run, and the duty to check the nightly result). The choice of the tests, the scripts and the wording are the lead's, task M2-T197. Costs nothing: no cloud resource, no macOS runner minutes.
- Supersedes: the second point of [ADR 0063](0063-bigger-batches.md) ("Every batch that changes the app runs the full UI suite once"). The batch size of ADR 0063 and its other points stay.
- Changes: the default of `scripts/local-check.sh` set by [ADR 0056](0056-ui-tests-run-on-the-mac-only.md) (a branch that changes a screen ran the lighter suite; it now runs the smoke set). ADR 0056 itself stays: the UI tests run on the Mac only.

## Context

The full UI suite has 215 tests and takes about 100 minutes on the Mac (99 minutes for batch ios-bag-2, 89 for the batch before; `docs/ci/ui-run-analysis-2026-12-08.md`). ADR 0063 ran it once per batch. With several batches a day that is most of the lead's waiting time, and each batch adds tests: the eight new tests of ios-bag-2 added 8 minutes. The analysis shows no failure, retry or timeout in the last two runs; the time is launches (36%), waits and scrolling, spread over many tests.

## Decision

1. **A smoke set.** `scripts/ci/smoke-ui-tests.txt` lists a small critical set of UI tests (24 at the start, kept between 20 and 30), each with one line that says why it is there. It covers the screen flow (first start, welcome, title screen, bag, settings, adding a bag, Explore), the integrations (sign-in screen, the paywall with the store's prices, a paid read, a failed read and a write against the API stubs), the key components (brew form and rating on the main path, timer, bean rating, shelf, bag screen, the delete confirmation of a brew, roasters near me, catalogue) and accessibility basics (label and value on a stepper and on a rating score, the largest text size). It is meant to take 10 to 15 minutes on one simulator.
2. **The smoke set is the UI check of a batch.** `scripts/local-check.sh --ui-smoke` runs it, and it is the default when a change touches `ios/Cupmark/` or `ios/CupmarkUITests/`. A builder still runs the UI tests that cover what it changed (ADR 0063, unchanged); those and the smoke set are the UI evidence of a pull request.
3. **The full suite runs on three occasions only:**
   - (a) when the smoke set fails: after the fix, `scripts/local-check.sh --ui-full` runs before the push, because a smoke failure says the change reached further than expected. The smoke step also fails when xcodebuild ran fewer tests than the list names (a renamed test);
   - (b) before every build the owner is told to create: `scripts/local-check.sh --ui-full` on the commit the build is made from, green, and the lead says so when asking for the build;
   - (c) every night on this Mac: `scripts/nightly/full-ui-run.sh`, started by launchd at 02:30, on `origin/main`, on a clean simulator of its own that it deletes afterwards. It does not start while an Xcode build, another UI run or the local check is active, and it frees its own disk space. The owner chose the Mac over a GitHub runner (no runner minutes, the newest Xcode and iOS, ADR 0056).
4. **The nightly result is checked, not assumed.** At the start of every session, and before telling the owner to create a build, the lead runs `scripts/nightly/full-ui-run.sh --status` (it prints `~/.cupmark/nightly/latest-summary.txt`: date, commit, counts of run, passed and failed tests, the failed test names, the duration, the last success). On a failure the lead tells the owner in plain words what failed and opens a GitHub issue for a real failure (the label `human` only when the owner must act); a flaky test is a real failure until it is fixed. The script writes a `last-success` marker on a pass and says loudly (`!!! NIGHTLY UI RUN MISSED`) when no run finished in the last 36 hours; a start that was skipped is recorded apart and never replaces the summary of the last finished run, so a skip cannot hide a failure; a missed night is found out and, before a build, replaced by a run by hand. No build is requested while the newest full run is a failure.
5. **The set stays small.** A test is added to the smoke set only by taking one out. A smoke test that grows past 45 s is replaced. `scripts/ci/smoke-ui-tests.test.mjs` holds the size, the format, the reasons and the areas.
6. **`--ui` (the lighter suite of M2-T74) stays** as an option for a wide change; it is no longer a default or a requirement.
7. The launchd job is installed by the lead from the template (`scripts/nightly/README.md`), with the owner's permission of 2026-12-08. Nothing in the repository installs it.

## What the smoke set does not cover

- The purchase itself. The UI tests run with a stand-in store, so no UI test buys anything. The purchase, renewal and restore run in the unit class `StoreKitTestSessionTests`, which the ios group of `local-check.sh` runs (after the StoreKit prime) in every run, smoke or full.
- A real sign-in and real sync. The UI tests show the sign-in screen and talk to API stubs; sign-in and sync logic are unit tests, and the real thing is the owner's device check.
- Layout on the small phone, German, most large-text cases, photos and the camera, statistics. These are in the full suite: a regression there is found the next night or before the build, not in the batch that caused it. That delay is the price of this decision.

## Proposed wording for CLAUDE.md (the lead applies it; this ADR does not edit CLAUDE.md)

In "How work happens", after the sentence about the batch size ("... raised from three to six on 2026-12-04, ADR 0063)."), add:

> The UI check of a batch is the smoke set (`scripts/local-check.sh --ui-smoke`, about 25 tests; ADR 0075, owner 2026-12-08), plus the UI tests of what the batch changed. The full UI suite (`scripts/local-check.sh --ui-full`) runs only when the smoke set fails, before every build the owner is told to create, and every night on the Mac (`scripts/nightly/`).

In "How work happens", as a new bullet at the end:

> - The nightly full UI run is checked: at the start of every session and before telling the owner to create a build, run `scripts/nightly/full-ui-run.sh --status` and read the summary. Report a failure to the owner in plain words and open a GitHub issue for a real failure (label `human` only when the owner must act). A missed night (`!!! NIGHTLY UI RUN MISSED`) is looked into, and replaced by `scripts/local-check.sh --ui-full` before a build. No build is requested while the newest full run failed.

In "Definition of done", replace

> - `npm test` passes in `backend/` and `infra/`; `cdk synth` succeeds; iOS tests pass where the task touched `ios/`.

by

> - `npm test` passes in `backend/` and `infra/`; `cdk synth` succeeds; where the task touched `ios/`: the unit tests, the UI tests of what it changed and the smoke set pass (`scripts/local-check.sh --ui-smoke`; ADR 0075). The full UI suite is not part of a task's definition of done; it must be green before a build is requested.

The next-task skill (`.claude/skills/next-task/SKILL.md`) and the open backlog tasks that named a full UI run per batch were changed with this ADR (M2-T197). The lead's memory note "UI test runs" still says "full UI run per app batch" and needs the same change. Finished tasks in the backlog keep their wording: it says what was run then.

## Consequences

- A batch's UI check drops from about 100 minutes to about 10 (measured in M2-T197; see the backlog entry). The lead can finish several batches a day.
- A regression outside the smoke set is found up to a day late, on `main`, by the nightly run, and then costs a fix-up pull request. If that happens often for one area, a test of that area goes into the smoke set (and one goes out).
- A build waits for a green full run: about 100 minutes, unless the night's run is on the same commit, in which case the nightly pass is the full run for the build.
- The Mac must be on, awake and logged in at night, and not building at 02:30; a skipped or missed night is visible in `--status`. A Mac that sleeps through 02:30 runs the job at its next wake, in the morning (`scripts/nightly/README.md` has the optional wake schedule).
- The full suite keeps growing unseen unless someone looks: the analysis lists five ways to shorten it (parallel simulators, fewer launches, shorter long tests, a quiet Mac). They are not decided here.
