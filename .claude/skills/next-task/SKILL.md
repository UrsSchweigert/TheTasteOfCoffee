---
name: next-task
description: Implement the next unblocked task from backlog/BACKLOG.md end to end - delegate to the owner agent, get an independent review, open a pull request. Use when asked to continue building, to pick up the next task, or to implement a specific task id.
---

# Next task

You are the lead. You coordinate; the specialist agents do the work. Argument: an optional task id (for example `M1-T3`). Without one, pick the task yourself.

The lead runs on the owner's Mac (owner decision, 2026-12-02, issue #271): macOS with the current Xcode and iOS simulator, Node, and the `gh` CLI. So the order of work is **local first**: build and test on the Mac, fix there, push once with everything green, then wait for CI on the head commit. The macOS CI run is a final check, not the place to find failures.

## 1. Pick

- Read `CLAUDE.md` and `backlog/BACKLOG.md`.
- If a task id was given, use it. Otherwise take the first task with `status: todo` whose `depends` are all `done`.
- If the task has `needs: human`, do not start it. Set it to `blocked`, say what the human must do, and pick the next one.
- If a milestone has no tasks yet, run the `planner` agent on it first, commit the backlog change, then pick.
- If nothing is unblocked, stop and report what is blocking.
- Check the open `idea` and `bug` issues and the milestone issue (see "GitHub issues").

## 2. Prepare

- `git fetch origin`, then one git worktree per branch from `origin/main`: `git worktree add .claude/worktrees/<slug> -b task/<id>-<short-slug> origin/main` (the folder is ignored by git; the session-start hook removes merged ones). Never work on `main`.
- Set the task to `in-progress` in the backlog.

## 3. Build

- If the task changes an API route, a field or a list, run `contract-keeper` first.
- Run the owner agent named in the task (the repo's agents are subagent types here: `ios-engineer`, `backend-engineer`, `infra-engineer`, `contract-keeper`, `reviewer`, `planner`). Give it: the task block verbatim, the doc sections it cites, what earlier tasks already built that it depends on, and its worktree. Tell it not to push. The lead pushes, opens the pull request and merges.
- Swift is compiled here. Tell `ios-engineer` to finish with `scripts/local-check.sh --only ios --ios` (build and unit tests) and to report the last line. That command does not run the UI tests (a forced `--ios` leaves them off), so its "UI tests NOT run" warning is expected there; the lead's full `scripts/local-check.sh` run does include them. It runs only the few UI tests that cover what it changed, never a large UI set: the lead's run covers the rest (ADR 0063). While iterating, it runs only the test it is fixing (`xcodebuild test ... -only-testing:<target>/<class>/<test>`), not the whole suite; the lead runs `local-check.sh` once at the end (step 5). After two failed attempts on the same test it stops and reports what each attempt showed (owner request, 2026-12-02: a new UI test on a scrolling form cost many full-suite cycles), so the lead can step in, for example with a `fable` diagnosis. Tell it to report at least every 20 minutes of work: the lead cannot see inside a running agent. One simulator run at a time on the Mac: do not start two agents that run `xcodebuild` at once.
- When it returns, run the checks yourself (step 5). Do not accept "tests pass" without seeing it.
- Models (owner, 2026-11-26, for cost): the engineers and the planner run on Sonnet (`model: sonnet` in their agent files), the `reviewer` on Opus by risk (see "Cost rules"). For an iOS task that changes the local store, the outbox, sync or the failed-write mechanism (`ios/Cupmark/Store/*`, `ios/Cupmark/Sync/*`), start `ios-engineer` with the model override `opus`: those tasks produced the subtle bugs. Agents that only read logs and copy out the errors run on `haiku`.
- Keep the lead session short: start a new session after a pull request merges, rather than carrying a long history into the next task.

## 4. Review

- Run the `reviewer` agent on the branch. The agent that wrote the code never reviews it.
- If the verdict is `changes-required`, send the blocking findings back to the same owner agent (resume it, do not start a new one), then review again. At most three rounds; after that, set the task to `blocked` and report why.

## 5. Local check (before every push)

`scripts/local-check.sh` is the standard pre-push step. It runs what the CI jobs run (script tests and checks, `check-no-free-text`, contracts, backend and infra `npm test`, lint, build and offline synth, and for the app `build-for-testing` and the unit tests on the local simulator), stops at the first failure, keeps each step's full output in a log file and prints only the failure. It runs without AWS credentials and never deploys.

- Run it in the branch's worktree as a background command (`run_in_background: true`; the iOS part takes minutes), and read its last line: `local-check: OK at <sha> ...`. Put that line into the pull request's Verification part.
- **It must be green before any push that touches `ios/`** (or anything else that starts the macOS job: the script decides with the same path list as CI and says why). A red local check is fixed on the Mac, with the builder, before the first push. No push "to see what CI says".
- Which iOS tests: the unit tests always run when the app is affected. **The UI tests run on the Mac only (ADR 0056, owner 2026-12-02): CI has no UI step, so this is the only UI check before release.** A task that touches a screen, navigation, an accessibility identifier or a UI test must run them before the push: `local-check.sh` does it by default for a branch that changes `ios/Cupmark/` or `ios/CupmarkUITests/`: the lighter suite (`--ui`), which is what a normal batch gets (ADR 0063; see "When the full UI suite runs"). Paste the last line of the local run into the pull request. Six UI tests are known red on a clean `main` on the Mac (iOS 27.2, issue #275): AccessibilityVoiceOverTests/testBackFromARatingShowsTheBrewList, AveragesInContextUITests/testSwipingABrewAsksFirstCancelKeepsItAndConfirmRemovesIt, BrewPhotoViewerUITests/testTheViewerShowsTheBrewsDetailsItsLinksWorkAndDeletingAsksFirst, NearbyUITests/testTheSettingsSwitchHidesTheSectionAndThePickersAreThere, NoteEditorUITests/testANoteIsAddedEditedAndDeletedWithATrialEntitlement and NoteEditorUITests/testCancelOnTheDeleteConfirmationKeepsTheNote. A task is not blamed for these; any other red UI test is the task's to fix. Say in the pull request which of them failed.
- StoreKit (ADR 0055): these tests run on the Mac only; CI skips `StoreKitTestSessionTests` and no longer runs the prime, so the local check is the only run of the purchase layer and its result is the one to believe. On a branch that has `scripts/ci/prime-storekit.sh`, the script runs that prime before the unit tests (a fresh install sends the first purchase to the Sandbox, issue #267). If a StoreKit test still hangs at a purchase right after an install, cancel the sign-in prompt on the simulator and run again (`ios/README.md`).
- Backend integration and replay tests need DynamoDB Local (`npm run dynamodb:start` in `backend/`, Docker; then `DYNAMODB_ENDPOINT=http://localhost:8000 scripts/local-check.sh`). Run them locally for a task that changes the repository layer or the nightly job; otherwise CI runs them.
- A docs-only or backlog-only change needs `scripts/local-check.sh --only scripts` at most.
- Commit only what passed: after a fix, run the failed group again (`--only <group>`) and the whole check once before the push.
- Iterate on the one failing test, not the whole suite: `-only-testing` for one test or class, `--only <group>` for one group. A new UI test that must reach a row inside a scrolling form needs a wait for the list to load and a scroll-until-hittable helper (`UITestKit.scrollUntilHittable`); use it and check how existing tests reach such rows before writing a new one.

### When the full UI suite runs (owner, 2026-12-04, ADR 0063)

A normal batch gets the lighter suite (`--ui`). Run `scripts/local-check.sh --ui-full` only:

- when the change touches a test listed in `scripts/ci/pr-skipped-ui-tests.txt` or shared UI-test support;
- when the lighter run fails;
- when the owner reports a problem on a build;
- when the owner asks for it ("full run").

About every 3 to 4 hours, when app code changed since the last full run, **suggest** one to the owner: say what changed since then and roughly how long it takes. Start it only when the owner agrees. There is no scheduled or nightly job. Note in the pull request which suite ran.

## 6. Push and wait for CI

- Set the task status (step 7), commit with a message that says what changed and why, and push the branch once. Open the pull request (`gh pr create --base main --head <branch> --title ... --body-file <file>`).
- Take the head sha (`git rev-parse HEAD`) and start the wait as a background command, in the same turn as the push:
  `node scripts/wait-checks.mjs <head sha>` (`run_in_background: true`). It polls the head commit's check runs (read only) until `ci-ok` and every job of `ci.yml` has completed, prints each job, the failed steps and their links, and exits: `0` `ci-ok` succeeded; `1` a job failed; `3` `ci-ok` was skipped or cancelled (a newer push or a cancel: not a pass, start the wait on the new head sha); `4` timeout. There are no pull request subscriptions and no check-ins on the Mac: this loop is what wakes the lead.
- While it runs, do other work that starts no macOS run (the next task's build and local check, docs, issues), or end the turn; never poll by hand and never use a foreground sleep.
- Do not push to a branch whose CI is in progress unless the push is needed now (owner, 2026-11-25): a new push cancels the running macOS job. Commit follow-ups locally and push them together once the run has finished. After every new push, start a new wait on the new head sha.

## 7. Finish

- Status: `done` when the acceptance criteria are met, the local check was green (including the iOS tests on the Mac for an iOS task) and the `reviewer` approved. `needs-mac-verification` no longer stands for "could not be built here": the Mac lead uses it only where the task block itself says the task waits for something the simulator cannot show (a device check, a real sign-in or upload against dev). For merged tasks that carry it only because a cloud session could not build, set `done` where the `ios` job passed on the merged pull request (a docs-only pull request).
- The pull request description is never left empty or generic (owner request, 2026-11-30). It is written in plain words for the owner and has these parts: **Task** (id, and what comes next in the same chain); **What changed** (in plain language, grouped by area or screen, not a file list; why it was done); **Verification** (the `local-check: OK` line with Xcode and simulator, which CI checks passed, the reviewer verdict and rounds, what only the owner's device can show); **For the owner** (decisions, policy changes, open risks, icon or art gaps, what to check on the phone). Keep it true: when review rounds or later commits change what the pull request does, update the description before merging (`gh pr edit <n> --body-file <file>`), and say the same in the final report.
- Keep the milestone issue up to date (owner request, 2026-11-30). Each milestone has an issue named "<milestone>: progress" (#52 M2, #197 M4, #246 M7) with a checklist of its tasks. Whenever a task's pull request merges, or a task changes status, update the checklist in that issue body in the same working session: tick the box with the pull request number, add new tasks, keep the "Your items" list true, and note anything that still needs the owner's device check. Check it at the start of every session and before every handover. Close a milestone issue only when every task of the milestone is done.
- Merge the pull request yourself (squash) when the work needs it to progress, as the owner decided on 2026-11-25. Merge only when all of these hold:
  - `reviewer` approved with no open blocking findings;
  - `ci-ok` concluded `success` on the head commit (`wait-checks` exit 0). A skipped `ci-ok` means the run was cancelled: wait for a full run;
  - there is no merge conflict and the branch is current with `main`;
  - nothing is left that a human must do first.
  Merge with the head sha, so nothing unreviewed slips in: `gh pr merge <n> --squash --match-head-commit <head sha> --subject <title> --body-file <file>` (the file ends with the trailer lines). Otherwise leave it open and say what is missing. Never merge a pull request that needs a human decision, spends money or touches a real account (for example a deploy). Never push to `main` directly. Never use `--admin` or any other way around the branch protection, although `gh` on the Mac may hold the owner's admin token.
- Right after a merge, start `node scripts/wait-checks.mjs <merge commit sha>` in the background for the post-merge run on `main` (`ios-newest`; there is no UI suite in CI, ADR 0056), and read its result when it ends. A red post-merge run is fixed (a new pull request, or a revert) before more work is merged on top of it.

## 8. Report

Reply with three lines: what was built, the pull request link, and the next task in the queue (or what is blocking it).

## 9. Continue

If the pull request was merged and the next task in the queue is unblocked, start it right away at step 1 without waiting to be asked (the owner decided this on 2026-11-25). Stop only when one of these holds:

- the next task is blocked or needs a human;
- a pull request cannot be merged under the rules in step 7;
- the owner says stop.

When you stop, report what is blocking.

## The Mac and CI: which result counts (owner, 2026-12-02)

Two toolchains test the app. The Mac has the current Xcode and iOS (27.2 on 2026-12-02), close to the owner's phone. The CI `ios` job is pinned to Xcode 16.4 and iOS 18.6 on `macos-15`, because the pin stopped the runner's stalls (M2-T69).

- **The Mac's result is the one to believe.** It is the more up-to-date toolchain. A task whose local check is green and whose review is approved is judged done by the lead; that judgement does not wait for the runner.
- **`ci-ok` still gates the merge.** Branch protection requires it, and the lead does not change that: no edit to the branch protection, to the `ci-ok` job or its `needs`, to the pinned runner, and no skipped, disabled, bounded or quarantined test to get green. One named exception, by the owner (2026-12-02, ADR 0055): `CupmarkTests/StoreKitTestSessionTests` and the StoreKit prime no longer run in CI, only on the Mac; no other test may follow. A green Mac run alone never merges a pull request. Making `ci-ok` non-blocking for `ios`, or moving the gate to a newer runner (#235), is an owner decision: ask with a `human` issue, do not act.
- **Red on the Mac:** a real failure. Fix it before the push, whatever CI would say.
- **Green on the Mac, red in CI:** first read the failed step (`wait-checks` prints it; `gh run view --job <id> --log-failed`). Then:
  - a stall (`watchdog: no output`, a hung `simctl list`, a boot that did not finish) or an unrelated flake: one re-run of the failed jobs (`gh run rerun <run id> --failed`, only once the run has completed), then a new wait;
  - a failure the Mac should show too (a compile error under the older Swift, a test that depends on order or timing): reproduce it on the Mac (run the one test again, with `-only-testing`), and fix it there;
  - a failure that does not reproduce on the Mac: treat it as a runner or toolchain issue of Xcode 16.4 / iOS 18.6. Investigate it as that (the diagnostics step, the simulator and daemon logs of the run; one read-only `fable` diagnosis with the full evidence if the log does not explain it). Do not weaken the test and do not iterate on guesses: each macOS run is about 25 minutes. Record it: a comment on the pull request with the failing test, its message, the run link and the Mac result, and an issue (label `human` when the owner must decide) if it is not solved in the session. The backlog status stays `done` by the lead's judgement; the pull request stays open until `ci-ok` is green or the owner decides. Then carry on with the next unblocked task that does not depend on it.
- **Two failed fix attempts in a row** on the same CI failure (a pushed commit or a re-run that the macOS job then shows red again): stop pushing. Write up what each attempt showed and what is ruled out (pull request comment and issue), and move on. This replaces the old rule of asking the `Local` Mac session: the lead is that session now.
- **Green in CI says little about the phone**; the local run on the current iOS is the better proof, and `ios-newest` (not blocking, on `main` and nightly) is read after every merge and every failure becomes a backlog task.

## Batching tasks in one pull request (owner, 2026-11-29)

A pull request may carry up to three related tasks (CLAUDE.md, "How work happens"), so one macOS run covers them. Fewer macOS runs still matter with a local-first lead: the gate run is about 25 minutes, and only one runs at a time. Take the next unblocked tasks in queue order and batch them only when they are in one area or touch different files, none needs a human decision, and none changes the store, sync or the contract (those stay alone). Delegate each task to its owner agent, run the local check once over the whole branch before the push, run the `reviewer` over the whole branch (it checks each task's acceptance criteria), update every task's status in the same pull request and list each task id in the body. If one task cannot be made green locally, take it out of the batch before the push (a new branch from the last good commit, not a rewrite of history) and push the rest.

## GitHub issues (owner, 2026-11-25)

`backlog/BACKLOG.md` stays the master queue for agent work. GitHub issues are for the owner's view:

- **Milestone issue (label `milestone`):** one per active milestone, with a checklist of its open tasks. When a task's pull request merges, tick its box and link the pull request. When a milestone is planned, open its issue.
- **Owner action items (label `human`):** one issue each, with what to do and why. Create one only when the item becomes actionable. Close it when the owner reports it done, and record the result in `docs/07` and the backlog as before.
- **Owner input (labels `idea`, `bug`):** at step 1, check open `idea` and `bug` issues. Turn each into a backlog task or decision (ADR 0014), comment with where it went, and close it.
- Do not create issues for work already done.

## Decisions

- **Decisions (ADR 0014):** when a task raises an open product or design question, decide it on your own recommendation and record it as an ADR, or as an answered row in `docs/07` that references one, marked "decided by: lead (ADR 0014)". Ask the owner first only when the decision is likely to add cloud costs, and say the expected cost. Actions in real accounts, credentials, deletes, history rewrites, licences and invariants still go to the owner, as CLAUDE.md lists them.

## Process rules (owner decisions; read before working)

**The Mac holds real things.** It may have AWS credentials, the owner's `gh` token and a signed-in Xcode. AWS use is allowed for the dev stage under ADR 0054 (owner, 2026-12-02): read logs and resources, fix and check, `cdk deploy` of dev after reading `cdk diff`. Run `aws sts get-caller-identity` first and stop if the account is not the expected one. The default credentials reach other projects too, so only touch `cupmark-` resources (CLAUDE.md, invariant 9). Never `cdk destroy` or `cdk bootstrap`, never anything prod, never delete data, never open App Store Connect or change signing. Prod deploy runs are approved by the owner in GitHub. `scripts/local-check.sh` unsets the AWS variables for its own steps; `cdk synth` runs with `--no-lookups`.

**Tools.** `gh` works in full here: `gh pr create`, `gh pr edit`, `gh pr merge --squash --match-head-commit`, `gh run view --job <id> --log-failed`, `gh run rerun <id> --failed`, `gh issue ...`, and `gh api` for the rest. Write texts (pull request bodies, commit messages, comments) to files in the scratchpad and pass them with `--body-file`. A name written as `@name` in a pull request or issue notifies that account: put roles and placeholders in backticks.

**One macOS run at a time.** Push or open a macOS-bound pull request (anything touching `ios/`, `contracts/vocabulary`, `contracts/i18n`, `contracts/openapi.yaml`, the iOS generators and `check-ios-*` scripts, `scripts/ci` except its `*.test.mjs`, `ci.yml`) only when no other macOS pull request run is in progress. The lead does not wait for the post-merge run on `main` of the previous merge before the next push (owner decision, 2026-12-01: the pull request run already tested the merged tree, because branch protection requires the branch to be current), but it reads every post-merge result (step 7). Two macOS jobs may therefore overlap briefly; if queueing or stalls come back (the 2026-11-27 pile-up), say so and ask the owner. Merging anything to `main` makes the other open pull requests stale: update the branch (`gh pr update-branch <n>`), which restarts its macOS run, so merge in an order that restarts as few as possible. Docs-only and backend-only pull requests start no macOS job. Pushing a plain branch without a pull request starts no CI.

**Squash merges break stacked branches.** When a branch was built on top of another branch that was then squash-merged, do not `git merge origin/main` into it (conflicts in every shared file). Create a new branch from `origin/main` and cherry-pick the task's own commits by sha (`git cherry-pick <a> <b> <c>`, in order; list them with `git log`); resolve the few real conflicts; never force-push the old branch. The new branch gets a `-v2` style name.

**CI specifics.** The flaky test `a command that exits inside the last poll keeps its exit code, no retry` (`scripts/ci/xcodebuild-watchdog.test.mjs`) failed twice: M2-T75 (CI hardening) has a reason to fix it. The UI tests no longer run in CI (ADR 0056): a green `ci-ok` says nothing about them, so run them locally before the push (`--ui`; the full suite as in "When the full UI suite runs") and read the post-merge run for the unit tests and `ios-newest`. A green run with a `watchdog: no output` line passed after a caught stall: tell the owner.

**Handover (owner, 2026-11-30).** Hand over to a fresh session about every 6 hours or at the first sign of a large context. The condition is that nothing is in flight: no open pull requests and no unmerged task branches of the lead (merge or close them first; delete the merged and superseded branches), no background wait still running. Before the handover: milestone issues up to date, owner open items listed, the backlog statuses true, every branch pushed. Write the handover as an issue (like #271). The new session starts with `git fetch`, `git worktree list`, the backlog tail, the open pull requests and the last `main` run.

**Owner view.** Every merge to `main` produces a build on the owner's phone, so name the merge (sha, pull request) a device check belongs to. The GitHub deploy run of backend changes waits for the owner's approval; the lead may also deploy dev itself (ADR 0054), prod stays with the owner. A vocabulary or contract change needs the backend on dev before a new app build is installed: after such a merge confirm the deploy run succeeded, then tell the owner it is safe to install. Do not ask the owner to run commands by hand that the lead can run here.

**Lessons.** (1) `.draggable` / `.dropDestination` on a tile inside a `List` row makes the whole row the drag source (black lift, no reorder); the reorder is an in-carousel long-press gesture (`.simultaneousGesture`, a plain `.gesture` on the tiles stopped the carousel swipe). (2) A new section that starts collapsed hides rows that UI tests look for: expand first (`UITestKit.expandBags`). (3) Check the local test count after every edit before committing; a commit with a failing check is not allowed. (4) A wrong expectation in new tests (tile order, page counts) cost full macOS cycles when Swift could not be built by the lead: now the local run catches it; prefer test queries by geometry over query order. (5) Shell scripts that the Mac runs must work in macOS bash 3.2 and with the BSD tools. (6) **Removals animate (owner rule, 2026-12-02):** whenever something is deleted from a list, a grid, a carousel or a scene, the rows below move up with a short animation (Reduce Motion: a fade or none); keep row identities stable so the move is a move. A new list or a new delete action without this is a review finding; the shared helper comes with M2-T112.

**Dependabot.** Dependabot pull requests (actions and npm updates) are not the lead's task pull requests: do not merge a major bump without review, do not count them against "nothing in flight" at handover, and tell the owner what is open.

**Cost rules (owner, 2026-11-30).** The usage limit is account-wide and agent runs are the main cost.
- **Reviewer model by risk.** `reviewer` on `opus` only for store, sync, SwiftData, contract, security and gesture or layout changes. Strings, docs, test-only fixes, renames and small follow-ups to an approved change get a `sonnet` reviewer, or the lead checks the small diff itself (state which in the pull request). One review round per change where possible: give the reviewer the full acceptance text so it does not need a second round.
- **One builder per task.** Resume the same builder (SendMessage) for review fixes and test fixes instead of starting a new agent. `fable` (Agent tool, `model: fable`, read-only) only for a failure the log and a local reproduction do not explain, once per failure, with the full evidence: the failing test and its message, the log, what was tried and ruled out, the code paths to trace. Ask for a ranked root cause with code evidence, a proposed patch and, if it is not certain, one experiment that settles it in a single run.
- **Batch the owner's UI requests** before building: when the owner sends several small UI wishes in a row, collect them into one task and one builder run (ask the builder to list what it changed), not one task per message, unless the owner says it is urgent.
- **Keep logs out of the context.** `local-check` prints only failures; read a full log file with a search for the failing test, not from the top. Do not paste `xcodebuild` output into agent prompts.
- **A lighter accessibility standard in reviews (owner, 2026-12-01).** The hard requirements stay (docs/04: Dynamic Type and VoiceOver on every control): every interactive control has a label and a value, accessibility identifiers stay stable (the UI tests find elements by them), nothing clips at the largest text sizes, and text keeps its contrast (`check-ios-colours`). Reviewers are no longer asked for a reading-order and stop-count analysis of every small UI change. They check VoiceOver structure only when a change restructures an existing row, screen or identifier, or when an existing test matches labels, values or element counts that the change touches. The real VoiceOver check is done once, by the owner on the device, through the task's device-check list.

**Waiting never means stopping (owner request, 2026-12-01).** Whenever the lead waits for something (a local check, a CI run, a post-merge run on `main`, an agent, the owner), it names the mechanism that will wake it and has one running:
- A local check or a CI run: a background command (`run_in_background: true`), `scripts/local-check.sh` or `node scripts/wait-checks.mjs <sha>`. Both end on their own (the wait has a timeout of 120 minutes). A loop started with `&` inside a foreground command does not wake the lead.
- A run on `main` after a merge: `node scripts/wait-checks.mjs <merge sha>` in the background, started right after the merge.
- Never end a turn with "waiting" unless one of these is running. When something finishes, read the result in the same turn and start the next step of the queue (open the next pull request, merge, hand over); do not wait for the owner to ask.
