# Proposal: shorter macOS CI cycle for Cupmark

Read-only analysis, 2026-12-01. Nothing in the repository, the workflows or the settings was changed.
Data: 300 workflow runs (2026-11-27 01:48 UTC to 2026-12-01 07:10 UTC), the jobs and steps of 98 long CI runs,
four job logs (main `ios` 142454878008 and 142418858316, PR `ios` 142444674648, `ios-newest` 142454878000).
"Measured" means read from the API or a log. "Estimate" means derived, not run.

## 1. What the numbers say (measured)

### 1.1 The cycle is about 53 minutes, not 90, and half of it is waiting for `main`

25 app-affecting merges since M2-T74 landed (PR #154, 2026-11-29 21:35 UTC):

| Measure | Median | Range |
|---|---|---|
| First PR run created to post-merge `main` run finished ("next PR may open") | 53 min | 39 to 229 |
| Same, PRs that were green on the first run (17 of 25) | 52 min | |
| First PR run created to merge | 28 min | 16 to 207 |
| Green PR run to merge | 0.4 min | |
| `main` run finished to next PR's first run | 0.9 min | |

- The lead already merges within half a minute and opens the next PR within a minute. There is no slack to remove there.
- 8 of 25 PRs (32 %) needed more than one macOS run. Those cycles took 57 to 116 minutes. This is where "1.5 hours" comes from.
- The figures in the brief (35 min per PR run, 60 min on `main`) do not match the last four days. The `ios` job has not exceeded 31.5 min on a green run since 2026-11-27.

### 1.2 Job and step durations

Green `ios` jobs, all 300 runs (39 on PRs, 39 on `main`), and the last runs since M2-T75/T76 in brackets:

| Step | PR median | `main` median | Note |
|---|---|---|---|
| Whole job | 22.8 min (24.9) | 26.4 min (25.5) | PR 15.4 to 31.5, `main` 17.3 to 35.8 |
| Queue before start | 3 s | 3 s | 24 to 50 min once, on 2026-11-27 (section 1.5) |
| Set up, checkout, Select Xcode | 5 s | 5 s | |
| Available simulators | 30 s | 26 s | 4 to 112 s |
| Build for testing | 87 s | 78 s | 39 to 108 s |
| Boot simulator (since M2-T75) | 91 s | 80 s | 60 to 103 s |
| Unit tests | 257 s (316) | 255 s (149) | 112 to 619 s |
| UI tests | 872 s (911) | 1176 s (1153) | PR 546 to 1243, `main` 793 to 1436 |

`ios-newest` on a push (8 runs): 9.3 min median (build 98 s, unit 413 s). It runs **at the same time** as `ios` in the same run, so it adds nothing to the wall clock of a `main` run.

Where the time goes in the reference `main` run 46592888158 (24.4 min):

- UI tests step 1130 s, of which the 44 tests are 1095 s. Start-up overhead of the step is only 35 s.
- Unit tests step 146 s, of which the 1,233 tests are 27 s. 105 s pass between the start of `xcodebuild` and the first test (app install and first launch on the fresh simulator).
- Build 80 s, boot 81 s, everything else under 20 s.

So the UI tests are 77 % of a `main` job and about 65 % of a PR job. The build is 5 %. The unit tests themselves are 2 %.

### 1.3 UI tests per class (run 46592888158, full suite, 44 tests, 1095 s)

| Class | Tests | Seconds | On PRs |
|---|---|---|---|
| BrewPhotoViewerUITests | 1 | 142 | runs |
| AccessibilityVoiceOverTests | 11 | 135 | runs |
| HomeScreenUITests | 7 | 121 | 6 of 7 run |
| BagOrderUITests | 3 | 115 | runs |
| FinishedBagsUITests | 2 | 87 | runs |
| NearbyUITests | 9 | 84 | runs |
| BrewPhotoUITests | 1 | 81 | skipped |
| CoffeeAveragesUITests | 1 | 66 | skipped |
| StatisticsMethodPickerUITests | 1 | 64 | skipped |
| CoffeeAveragesSwitcherUITests | 1 | 50 | skipped |
| AveragesInContextUITests | 2 | 45 | 1 of 2 runs |
| StartingPointsUITests | 1 | 43 | skipped |
| BrewPhotoGalleryUITests | 1 | 33 | runs |
| BrewPhotoBackupUITests | 1 | 18 | runs |
| ShelfAveragesUITests | 2 | 14 | runs |

- The source has 57 `func test` in `ios/CupmarkUITests` (24 in `AccessibilityAuditTests.swift`, of which the 13 audits run weekly only) and 1,233 unit tests in 77 files.
- 44 UI tests means at least 44 app launches. M2-T62 measured 5 to 6 s per relaunch, so launches are about 4 of the 18 minutes. The per-test launch time is not in the log; this is an estimate.
- The PR skip list is worth less than its comment says. `scripts/ci/pr-skipped-ui-tests.txt` says "about 500 s of the 1090 s". After the M2-T63/T76 merges the seven entries are about 340 s. The PR run 46589819988 ran 37 tests in 853 s on a slower runner, against 1095 s for 44 on `main`. The measured gap between PR and `main` UI steps is about 4 to 5 minutes.
- Runner speed varies by 15 to 20 % between runs for the same test (BrewPhotoViewerUITests 142 s and 170 s an hour apart).

### 1.4 Failures, stalls and re-runs

- `main`: 75 push runs in the window, all concluded `success`. Two needed a re-run, neither for an app test: 46414511153 (`simctl list` hung in `Available simulators`, 3 min lost) and 46407178884 (the flaky watchdog unit test in the Linux `contracts` job, fixed by M2-T75).
- PRs: 29 failed and 7 cancelled runs out of 118. Of the failed `ios` jobs, about 7 stopped in the unit step (7 to 13 min) and about 17 ran the UI step to the end (18 to 36 min).
- Stalls that the watchdog recovered are visible as unit steps of 500 to 670 s (46313005438, 46463128098, 46511998904, 46446724422, 46321692166). The log of 46463128098 shows one `watchdog: no output`. Each costs 5 minutes. That is roughly one run in ten.
- `simctl list` hangs: 46414511153 (`main`), 46497657706 and 46588239404 attempt 1 (PR #212), and the nightly below.
- The nightly `ios-newest` run 46570066087 (2026-12-01 03:39) **failed** (its `Select newest Xcode and iOS simulator` step timed out after 2 minutes on an unbounded `simctl list`), and the run is shown as `success` because of `continue-on-error`. Nobody is told. This matters for any plan that moves coverage to a schedule.

### 1.5 What the "one macOS run at a time" rule protects

- The rule is in `.claude/skills/next-task/SKILL.md` line 86. It is the lead's process rule, not a GitHub setting.
- The repository is **public** (`private: false` from the API). Standard GitHub-hosted runners, macOS included, are free for public repositories. The rule therefore does not protect money. (GitHub's published policy as I know it; the owner can confirm under Settings, Billing.)
- Evidence for a concurrency ceiling: on 2026-11-27 between 00:14 and 02:50 UTC about ten pushes to `main` and four PRs each started a macOS job. The runs took 60 to 80 minutes, and four jobs waited 24 to 50 minutes in the queue (45926036047, 45927152715, 45927402955, 45925811050). GitHub's documented limit for the Free plan is 5 concurrent macOS jobs. I could not read the account's plan (the API path is blocked in this session).
- Evidence that two at a time is fine: `ios` and `ios-newest` have started together on 8 `main` pushes, each within 2 to 4 s.
- The second half of the rule (wait for the post-merge `main` run) protects against building on a red `main`. In the 25 merges since the light PR suite exists, the full suite on `main` caught **nothing** the PR run had missed.

## 2. The owner's idea: full regression periodically, not after every merge

**Recommendation: adopt with conditions.** The idea is right, but most of the saving comes from one condition that is not in the idea as stated.

### 2.1 Minutes saved and the new gate

- If `main` runs the light subset and the lead still waits for it, the saving is 4 to 5 minutes per cycle (53 to about 49). The light and the full job differ by that much and no more.
- If the lead **stops waiting for the `main` run**, the cycle is the PR run plus the merge: about 24 minutes instead of 53. That is 28 minutes saved per merge, 52 %.
- Why waiting is not needed: branch protection has `strict: true` (read from the API), so a PR must be up to date with `main` before it merges. The merged tree is the tree the PR run tested. A light run on `main` after the merge re-tests an identical tree and can only fail on a flake.
- The gate becomes: "the previous macOS-bound PR is merged, and the latest completed full run on `main` is not red". It replaces "no other macOS run in progress and the post-merge `main` run has finished".

### 2.2 What coverage is delayed, and what it would have cost

- Delayed: the seven skip-list entries (about 340 s: statistics picker, starting points, both coffee-averages classes, the summary row, the photo add and limit, the largest text size on the home screen) and `ios-newest`.
- History: 0 of 25 post-merge full runs since M2-T74 failed on a test. 0 of 75 pushes to `main` in four days ended red. No backlog entry or commit in the window records a "turned main red" incident from the heavy tests. The delay would have cost nothing so far.
- Caution: 25 runs is a small sample. Zero failures in 25 is still consistent with a true rate near 10 %. M4 brings contract, store and paid-tier work, which is riskier than the M2 look-and-feel tasks.
- `ios-newest`: 8 runs after a merge, one failure (46478310153, a bug in the job's own device-name script, fixed in #192), no product finding yet.

### 2.3 Attributing a failure to one commit

- About 15 app merges land per working day (2026-11-30). A pure nightly leaves up to 15 candidates and up to 24 hours of work stacked on a red test.
- Better than nightly, at the same wall-clock saving: **run the full suite on every push to `main` in its own workflow, with one fixed concurrency group and `cancel-in-progress: false`, and do not wait for it.** GitHub keeps one running and one pending run per group and replaces the pending one with the newest (the comment at the top of `ci.yml` relies on the same behaviour). The full run then always tests the newest `main`, as often as one runner allows. A failure points at 1 to 3 commits and shows within about 50 minutes.
- Keep the nightly and `workflow_dispatch` on top: the nightly catches runner-image drift on days without merges, and a dispatch with a `ref` input re-runs the full suite on any merge commit for a bisect (4 runs for 15 candidates). The failing class name usually names the PR anyway.
- "Every Nth merge" needs a counter that Actions does not have. The concurrency group gives the same effect without state.

### 2.4 How a failure is surfaced

- No `continue-on-error` in the new workflow. Run 46570066087 shows that it hides a failure completely.
- GitHub mails the person who triggered a failed run; for a scheduled run, the person who last edited the cron line. The owner should check that Actions notifications are on (Settings, Notifications).
- The lead polls. One call before each macOS-bound PR and at session start: the latest completed run of the new workflow on `main`. Red means fix first, and a `human` or bug issue per CLAUDE.md "Owner action items".
- An issue opened by the workflow itself needs `issues: write`. `scripts/check-workflows.test.mjs` allows write scopes only from an allowlist in strict files. I would not add that in the first step.

### 2.5 `ios-newest`: nightly only, or after every merge

- It costs no wall-clock time today (it runs beside `ios`), and it is free. Moving it to nightly saves about 9.5 runner-minutes per merge and frees one of the concurrent macOS slots.
- Recommendation: move it into the new full workflow (coalesced on `main`, nightly, on demand). It keeps per-merge attribution and stops occupying a slot beside PR runs. Bound its `simctl list` with `scripts/ci/bounded.sh`, as M2-T75 did for `ios`.

### 2.6 Variants

| Variant | Verdict | Reason |
|---|---|---|
| Nightly plus a full run when a PR touches risky paths (store, sync, SwiftData, contracts, gestures) | Not needed with 2.3 | The coalesced full run already covers every merge. As a PR-side option, a label `full-ui` that drops the skip list is cheap and useful for store and sync tasks |
| Full run every Nth merge | No | Needs state; the concurrency group does it |
| Weekly full run on a second Xcode | Later | The UI tests on iOS 26.2 are what stalled (M2-T69). A weekly, non-gating UI run on the newest Xcode would show whether that still holds. It needs an owner decision because it touches the pin policy |
| Schedule time | Keep 03:23 UTC | Runs in the window show a quiet period from about 22:00 to 02:30 UTC. 03:23 is off the hour, and the result is there before a European morning. `ios-audits.yml` runs Mondays 04:17, no clash |

### 2.7 What has to change

- New workflow, for example `.github/workflows/ios-full.yml`: `push` to `main` (same `changes` logic or a `paths` filter), `schedule`, `workflow_dispatch` with a `ref` input. Jobs: the full UI suite and unit tests on the pin, and `ios-newest`. Concurrency group `ios-full-main`, `cancel-in-progress: false`. It must be added to the strict list in `scripts/check-workflows.mjs`.
- `ci.yml`: on `push` the `ios` job no longer runs; `ios-newest` and the `schedule` trigger move out. `ci-ok` must accept a skipped `ios` on a push. CI on `main` then finishes in about 3 minutes.
- Side effect, a good one: `deploy.yml` deploys to dev after a successful CI run of a push to `main`. Today that waits about 25 minutes for the macOS job. It would start about 22 minutes earlier.
- Guards in `scripts/check-workflows.test.mjs` to rewrite: line 300 (`ios` runs when `changes` says so), 314 and 768 to 782 (`ci-ok`), 559 (two bounded steps, the skip applies only to `pull_request`, budget 79), 729 (`ios-newest`), and the deploy-gate tests at 830 and 963 must still hold. Also `ios/README.md` (CI section), `scripts/ci/pr-skipped-ui-tests.txt` (header comment) and `.claude/skills/next-task/SKILL.md` lines 86, 90 and 103.
- Branch protection: no change. `ci-ok` stays the one required check, `strict` stays on (the argument in 2.1 depends on it).
- Schedule caveats: schedules run only from the default branch, can start late or be dropped under load, and are disabled after 60 days without repository activity in a public repository. They are a backstop here, not the main mechanism.

### 2.8 Cost

- Public repository: standard macOS minutes are free, so the money effect is zero either way.
- Runner-minutes per green merge today: about 23 (PR) + 25 (`main`) + 9.5 (`ios-newest`) = 58. With the coalesced full workflow, about 23 + at most 35, less when merges coalesce.
- If the repository were private, macOS minutes count ten-fold against the included minutes, or roughly 0.06 to 0.08 USD per minute (estimate from GitHub's published rates): about 4 USD per merge today.

### 2.9 Smallest first step

Change one sentence in `.claude/skills/next-task/SKILL.md` line 86: drop "and the post-merge run on `main` of the previous merge has finished", add "read the post-merge `main` run when it completes; if it is red, fix it before the next merge". No workflow change, no guard change. It saves about 28 minutes per merge from the next PR on. At most three macOS jobs then overlap (PR `ios`, `main` `ios`, `ios-newest`).

## 3. The other options

| # | Option | Verdict | Saves per cycle | Risk | Effort | Owner decision |
|---|---|---|---|---|---|---|
| j | Lift the wait for the post-merge `main` run | **Yes, first** | about 28 min (53 to 24) | A red `main` is seen up to 25 min later; 0 cases in 25 | One sentence | Yes: process rule |
| a, b | Full suite and `ios-newest` out of the merge path | **Yes** (section 2) | 0 more on the clock; dev deploy 22 min earlier; frees macOS slots | Low with the coalesced run | 1 PR, about 5 guard tests | Yes: coverage policy |
| d | Shard the UI tests across runners by class | **Yes, third** | about 10 min (PR 23 to about 13) | More jobs, so more chances of a `simctl` hang; a re-run costs one shard | 1 PR, new guard for the shard lists | Yes: lifts "one macOS run" inside a run |
| c | Split build, unit and UI with the bundle as an artifact | **No to the artifact, yes to a separate unit job** | Included in d | | | |
| f | Narrower path filter | Small yes | 15 to 25 min on a few PRs | Low | Small | No |
| i | Trim fixed overhead | Small yes | about 1 min per job | Low | Small | No |
| g | More UI test merges | Later | 1 to 2 min | Worse failure diagnostics | Medium | No |
| e | Cache DerivedData or SwiftPM | **No** | under 0.5 min | Stale-cache failures | Medium | No |
| h | Larger macOS runner | **No** | unknown, maybe 15 to 25 % | Paid, and probably not available | | Yes: money |
| k | Merge queue, auto-merge | **No** | 0 | | | |

### (c) and (d) Parallel jobs on separate runners

- This is not the reverted M2-T62 trial. That used `-parallel-testing-enabled` with two simulator clones on one 3-core runner (run 46291179369: 0 of 46 tests ran). Here each runner has one simulator and runs serially, exactly like today. The guard that forbids `parallel-testing` flags stays.
- Passing the test bundle as an artifact does not pay: the build is 80 to 100 s, and uploading and downloading a DerivedData folder costs about the same. Each job builds for itself.
- Fixed cost per job (measured parts): set-up and simulator list about 35 s, build 85 s, boot 85 s, first install and launch about 100 s. About 5 minutes.
- Estimates:
  - Unit job: 5 min fixed + 0.5 min tests = 6 to 8 min.
  - Light PR suite in two UI shards: 775 s / 2 + 5 min = about 12 min. PR wall clock about 13 min instead of 23.
  - Full suite in three UI shards: 1095 s / 3 + 5 min = about 11 to 12 min. Then the full suite could run on every PR in less time than the light one takes today, and the skip list and the light/full split could go.
- A balanced three-way split from the table in 1.3: (Viewer, BagOrder, Nearby, Backup: 359 s), (VoiceOver, FinishedBags, BrewPhoto, StatisticsPicker: 367 s), (Home, CoffeeAverages, Switcher, AveragesInContext, StartingPoints, Gallery, ShelfAverages: 371 s). The last shard should be defined by `-skip-testing` of the other two, so a new class runs by default.
- Risk: `simctl` hangs and start stalls hit about one job in ten. With three or four jobs per run, more runs see one, but a re-run of the failed job costs 12 minutes, not 25.
- Concurrency: one PR run would use 3 or 4 macOS jobs. Under a limit of 5 this only works once the full run on `main` is coalesced (section 2) so it holds at most 2.
- Guards: test at line 559 (step names, budgets, the 79-minute sum, `ci-ok` needs) and a new test that every UI test class is in exactly one shard, like `scripts/ci/pr-skipped-ui-tests.test.mjs`.

### (f) Path filter

The filter works: docs-only and backend-only PRs skip `ios` and finish in 2 to 3 minutes. Over-triggers found in 37 PRs that ran `ios`:

- `.github/workflows/ci.yml` alone: #135 and #191 (#191 added `ios-newest`, which never runs on a PR). #209 changed `ci.yml` and `scripts/ci/`, which is a real change to the job.
- `scripts/ci/` includes the `*.test.mjs` files, which only run in the Linux `contracts` job. Listing the five files the macOS job uses would be more exact.
- `contracts/openapi.yaml`, `contracts/vocabulary/` and the generator scripts: the `contracts` job already fails when the committed generated Swift is stale, and the generated files are under `ios/`. These entries are redundant in principle. In the sample all five contract PRs also changed the generated file, so nothing would have been saved.
- More useful for M4: PRs #155 and #162 changed only the generated API types and unit tests, and #211 and #212 one more app file. All four ran 15 minutes of UI tests. A second output of `changes` ("unit only" when the app paths are limited to `ios/Cupmark/Generated/` and `ios/CupmarkTests/`) would cut those PR runs to about 8 minutes. It is only safe once a full run on `main` exists behind it.

### (i) Fixed overhead

- Boot the simulator in the background before the build and wait for it after. Saves about 60 to 80 s per job (estimate; build and boot share 3 cores). The guard at line 559 pins the order "build, boot, unit" and must change.
- The unit watchdog waits 300 s; the normal silence before the first test is 90 to 105 s. A 200 s window would save under 2 minutes on the one run in ten that stalls. Marginal, and M2-T75 says no change to the retry settings without an owner decision.
- `Select Xcode`, checkout and diagnostics cost seconds. Nothing to gain.

### (g) More merges

M2-T63 and M2-T76 removed about 15 launches. The remaining 44 tests cost about 4 minutes of launches. The safe merges are done; `testRecipesAppear` was kept on purpose. Another round would save 1 to 2 minutes and make failures harder to read. Sharding gives five times more.

### (e) Caching

The app has no Swift packages (`ios/README.md` line 3; no package reference in the project file). The build is 80 to 100 s on a clean runner. Restoring a DerivedData cache takes a good part of that, and Xcode often rebuilds after a fresh checkout because file times change. Expected gain under 30 s, with a new class of stale-cache failures.

### (h) Larger runners

Larger macOS runners are billed per minute even for public repositories, and as far as I know are offered only to organisations on a Team or Enterprise plan. The repository belongs to a user account (`owner.type: User`). The UI tests are serial and wait on the simulator, so more cores help less than the price suggests. CLAUDE.md makes any spending an owner decision.

### (k) Merge queue and auto-merge

A merge queue is not offered for repositories owned by a user account. Auto-merge is off (`allow_auto_merge: false`), and enabling it would save the 0.4 minutes the lead already achieves.

## 4. Recommended sequence

| Step | Change | Cycle, first-run-green PR | Status of the number |
|---|---|---|---|
| 0 | Today | 53 min | measured |
| 1 | Stop waiting for the post-merge `main` run (rule only) | about 24 min | measured parts |
| 2 | `ios-full.yml`: full suite and `ios-newest`, coalesced on `main`, nightly, on demand; `ci.yml` skips `ios` on push | about 24 min; dev deploy 22 min sooner | estimate |
| 3 | PR `ios` as a unit job plus two UI shards; boot in the background | about 13 to 14 min | estimate |
| 4 | Optional: three UI shards with the full suite on every PR; drop the skip list | about 12 to 13 min, no delayed coverage | estimate |
| 5 | "Unit only" path tier for generated-code PRs | about 8 min on those PRs | estimate |

The PRs that fail first (32 %) gain the same per run, so a three-run PR falls from about 95 to about 40 minutes after step 3.

### What to measure after step 1

- Cycle time over the next 10 app merges (target: median under 30 minutes).
- Queue time of every macOS job. If any job waits more than a minute while three run, the concurrency limit is lower than assumed.
- Whether any post-merge `main` run goes red, and how many merges sat on top of it.
- Stall and `simctl` hang rate with overlapping jobs, against today's one in ten.

## 5. Not established

- The account's plan and its macOS concurrency limit (Settings, Billing and plans). 5 is GitHub's documented figure for Free; the 2026-11-27 queueing fits it but does not prove it.
- Whether standard macOS minutes are in fact free for this repository (Settings, Billing, Actions usage should show 0 billable minutes).
- Whether larger runners can be enabled on this account, and their current price.
- Launch time per UI test and the first-launch cost in a job without a unit step. Both drive the shard estimates; one trial run settles them.
- Why the unit step varies between 112 and 350 s when it does not stall.
- Only one nightly `ios-newest` run exists, so its stall rate on a schedule is unknown.
- The local clone is shallow (one commit), so "turned main red" was checked through run conclusions and the backlog, not through the full commit history.
