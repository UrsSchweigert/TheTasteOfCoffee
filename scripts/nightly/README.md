# Nightly full UI run on the Mac

M2-T197, ADR 0075 (owner, 2026-12-08). The full UI suite (about 100 minutes) no longer runs for every batch. It runs:

1. when the smoke set fails (`scripts/local-check.sh --ui-smoke`, then `--ui-full` after the fix);
2. before every build the owner is told to create (`scripts/local-check.sh --ui-full`);
3. every night on this Mac, by the launchd job described here.

Nothing in the repository installs the job. The lead installs it once, with the steps below.

## The files

| File | What it is |
| --- | --- |
| `full-ui-run.sh` | The run. `--status` prints the summary of the newest finished run, `--dry-run` says what a run would do. |
| `app.cupmark.nightly-ui.plist.template` | The launchd job, with placeholders. 02:30 every night. |
| `../nightly-full-ui-run.test.mjs` | Tests of the script against stubs (no simulator needed). |

## What a run does

1. It does not start (result `SKIPPED`) while `xcodebuild`, a Swift compile, another UI run or `scripts/local-check.sh` is active, or while another nightly run holds the lock.
2. It deletes its own old logs (older than 14 days) and old result bundles, and is `SKIPPED` when less than 30 GB of disk is free after that.
3. It brings its own checkout, `~/.cupmark/nightly/checkout` (a detached git worktree), to `origin/main`.
4. It creates a new simulator named `cupmark-nightly-<date>`, runs `scripts/local-check.sh --only ios --ui-full` of that checkout on it (build, StoreKit prime, unit tests, the full UI suite), and deletes the simulator, whatever the result. It never touches another simulator.
5. It writes the log, the summary and, on a pass, the `last-success` marker.

### Two simulators at once (M14-T50, M19-T53)

The run uses two simulators at once by default (parallel testing: `xcodebuild` clones the nightly simulator into `Clone 1 of cupmark-nightly-...` and `Clone 2 of ...`). `CUPMARK_UI_WORKERS=1` (or `scripts/local-check.sh --ui-full --ui-workers 1`) is the override for one simulator; 3 and 4 are allowed (1 to 4) but were not faster on this Mac, see `ios/README.md`, "UI tests: parallel workers". Memory: plan about 8 GB of free memory per simulator (two simulators and the app under test need about 16 GB of the Mac's RAM, plus Xcode itself), and about 10 GB of disk for the clones. The clones are deleted when the run ends, pass or fail (`scripts/local-check.sh` deletes the ones of its run; the nightly script deletes any `Clone N of cupmark-nightly-...` a killed run left, before a run and when it ends). The disk check (30 GB free) stays as it is. Same commit, full suite: 135 minutes with one simulator, 73 minutes with two (M14-T50, 2026-12-14).

A start that is `SKIPPED` ran no test. It is recorded apart (`last-skip`) and never replaces the summary of the newest finished run, so a skip cannot hide a failure.

It never pushes, deploys, or touches AWS. Its only network use is `git fetch`.

## Where the results are

Everything is under `~/.cupmark/nightly/` (`CUPMARK_NIGHTLY_DIR`):

| Path | Content |
| --- | --- |
| `latest-summary.txt` | The summary of the newest finished run (`PASS` or `FAIL`). One `cat` is enough. |
| `summaries/summary-<stamp>.txt` | One per finished run, kept 14 days. The stamp is date, time with seconds, and the process id. |
| `last-skip`, `summaries/skip-<stamp>.txt` | The newest skipped start and why; one file per skip, kept 14 days. |
| `logs/full-ui-<stamp>.log` | The output of `local-check.sh`, kept 14 days. Every start has its own file. |
| `lock/` | Held while a run is active: its process id and start time. |
| `steps/` | The step logs of the newest run; the xcodebuild output of the UI tests is the last `*-ios.log`. |
| `last-success` | Written on a pass: time, date, commit. |
| `last-run` | Written when the tests ran, pass or fail. |
| `launchd.out.log`, `launchd.err.log` | What launchd captured from the script (a copy of each summary; errors before the script could write one). |
| `checkout/` | The worktree. After a failure the result bundle stays in `checkout/ios/DerivedData/Logs/Test/` until the next run. |

A summary looks like this:

```
Cupmark nightly full UI run
result: FAIL
date: 2026-12-09 02:30
commit: abc1234 The subject of the commit (origin/main)
duration: 104 min
tests: 215 run, 213 passed, 2 failed
failed tests:
  HomeScreenUITests/testABagTileOpensTheBagScreen
  PaywallUITests/testSettingsShowsTheSubscriptionRow
note: local-check: FAILED [ios] xcodebuild test-without-building ...
last success: 2026-12-08 02:30 9f8e7d6 Another subject (origin/main)
log: /Users/<name>/.cupmark/nightly/logs/full-ui-2026-12-09_023000-4711.log
```

`result` is `PASS` or `FAIL` there, and `SKIPPED` in `last-skip`. A line that starts with `!!! NIGHTLY UI RUN MISSED` says that no run finished in the last 36 hours.

## The duty to check it (ADR 0075)

The lead runs this at the start of every session and before telling the owner to create a build:

```
scripts/nightly/full-ui-run.sh --status
```

It prints the summary of the newest finished run and exits 0 only when that run passed and is not older than 36 hours. It also says:

- `!!! NIGHTLY UI RUN MISSED` when no run finished in that time: the job is not installed, the Mac was off or asleep, or every night was skipped;
- `a run is in progress (pid ...)` when a run holds the lock right now (the summary below it is then the one before);
- `the newest start was SKIPPED, after the run above`, with the reason, when the last start ran no test.

What to do:

- `FAIL`: tell the owner in plain words what failed, and open a GitHub issue for a real failure (the label `human` only when the owner must act). No build until `scripts/local-check.sh --ui-full` is green.
- `!!! NIGHTLY UI RUN MISSED`, or a skipped start for more than one night: find out why (below), and run `scripts/local-check.sh --ui-full` by hand before a build.

## Install (the lead, once, after this change is on `main`)

The job runs the copy of the script inside the nightly checkout, so it is always the script of `origin/main`, whatever branch the main checkout is on.

1. Create the checkout and see a first run pass. From the main checkout, with no build or UI run active (about 100 minutes; `--dry-run` first shows what it would do):

   ```
   scripts/nightly/full-ui-run.sh --dry-run
   scripts/nightly/full-ui-run.sh
   cat ~/.cupmark/nightly/latest-summary.txt
   ```

2. Fill in the template. `__NODE_BIN__` is the folder of `node` (`dirname "$(command -v node)"`), which launchd does not have on its PATH:

   ```
   sed -e "s|__HOME__|$HOME|g" \
       -e "s|__REPO__|$(git rev-parse --show-toplevel)|g" \
       -e "s|__NODE_BIN__|$(dirname "$(command -v node)")|g" \
       scripts/nightly/app.cupmark.nightly-ui.plist.template \
       > ~/Library/LaunchAgents/app.cupmark.nightly-ui.plist
   plutil -lint ~/Library/LaunchAgents/app.cupmark.nightly-ui.plist
   ```

   Run the `sed` from the main checkout (`/Users/<name>/Developer/TheTasteOfCoffee`), not from a worktree under `.claude/worktrees/`, which is deleted later.

3. Load the job (it does not start a run: `RunAtLoad` is false):

   ```
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/app.cupmark.nightly-ui.plist
   launchctl print gui/$(id -u)/app.cupmark.nightly-ui | head -20
   ```

4. Optional, to see launchd start it once now (a full run):

   ```
   launchctl kickstart gui/$(id -u)/app.cupmark.nightly-ui
   ```

## Remove or change

```
launchctl bootout gui/$(id -u)/app.cupmark.nightly-ui
rm ~/Library/LaunchAgents/app.cupmark.nightly-ui.plist
```

To change the time or a setting: `bootout`, edit the plist, `bootstrap` again. To remove everything: also `git worktree remove ~/.cupmark/nightly/checkout` (from the main checkout) and delete `~/.cupmark/nightly`.

## When it did not run

- `launchctl print gui/$(id -u)/app.cupmark.nightly-ui` shows the state, the last exit code (0 pass, 1 fail, 3 skipped) and the number of runs. "Could not find service" means the job is not loaded.
- `~/.cupmark/nightly/launchd.err.log` holds what went wrong before the script could write a summary (for example `node` not found: fix `__NODE_BIN__`).
- **A Mac that sleeps through 02:30 does not run the job at 02:30.** launchd starts it once when the Mac next wakes, which is usually when the lead or the owner starts working in the morning. Then one of two things happens: a build or a UI run is already active and the start is `SKIPPED` (no full run that day), or nothing is active yet and the full run starts and loads the Mac for about 100 minutes of the morning. Neither is what is wanted, so either keep the Mac awake at night (on power, sleep off) or let it wake itself five minutes before the job. The line for that, for the owner to run once if wanted (it changes a system setting and asks for the password; nothing here runs it):

  ```
  sudo pmset repeat wakeorpoweron MTWRFSU 02:25:00
  ```

  `pmset -g sched` shows the schedule and `sudo pmset repeat cancel` removes it. A laptop with the lid closed and no power may still not wake fully; the summary of the next morning shows whether it worked.
- A Mac that is switched off, or a logged-out user, skips the night. The simulator needs the logged-in desktop session, so the job is a LaunchAgent of the user, not a daemon.
- A session of the lead that builds at 02:30 makes the night `SKIPPED`. `last-skip` (shown by `--status`) says which process was in the way.

## Settings

Environment variables, set in the plist: `CUPMARK_NIGHTLY_DIR`, `CUPMARK_NIGHTLY_REPO`, `CUPMARK_NIGHTLY_REF` (default `origin/main`), `CUPMARK_NIGHTLY_DEVICE` (default `iPhone 18 Pro`), `CUPMARK_NIGHTLY_MIN_FREE_GB` (30), `CUPMARK_NIGHTLY_KEEP_DAYS` (14), `CUPMARK_NIGHTLY_MAX_AGE_HOURS` (36). `scripts/nightly/full-ui-run.sh --help` lists them.
