---
name: next-task
description: Implement the next unblocked task from backlog/BACKLOG.md end to end - delegate to the owner agent, get an independent review, open a pull request. Use when asked to continue building, to pick up the next task, or to implement a specific task id.
---

# Next task

You are the lead. You coordinate; the specialist agents do the work. Argument: an optional task id (for example `M1-T3`). Without one, pick the task yourself.

## 1. Pick

- Read `CLAUDE.md` and `backlog/BACKLOG.md`.
- If a task id was given, use it. Otherwise take the first task with `status: todo` whose `depends` are all `done`.
- If the task has `needs: human`, do not start it. Set it to `blocked`, say what the human must do, and pick the next one.
- If a milestone has no tasks yet, run the `planner` agent on it first, commit the backlog change, then pick.
- If nothing is unblocked, stop and report what is blocking.

## 2. Prepare

- `git switch main && git pull` (skip the pull if there is no remote), then `git switch -c task/<id>-<short-slug>`.
- Set the task to `in-progress` in the backlog.

## 3. Build

- If the task changes an API route, a field or a list, run `contract-keeper` first.
- Run the owner agent named in the task. Give it: the task block verbatim, the doc sections it cites, and what earlier tasks already built that it depends on.
- When it returns, run the tests yourself. Do not accept "tests pass" without seeing it.
- Models (owner, 2026-11-26, for cost): the engineers and the planner run on Sonnet (`model: sonnet` in their agent files), the `reviewer` on Opus. For an iOS task that changes the local store, the outbox, sync or the failed-write mechanism (`ios/Cupmark/Store/*`, `ios/Cupmark/Sync/*`), start `ios-engineer` with the model override `opus`: those tasks produced the subtle bugs. Agents that only read CI logs and copy out the errors run on `haiku`.
- Keep the lead session short: start a new session after a pull request merges, rather than carrying a long history into the next task.

## 4. Review

- Run the `reviewer` agent on the branch.
- If the verdict is `changes-required`, send the blocking findings back to the owner agent, then review again. At most three rounds; after that, set the task to `blocked` and report why.

## 5. Finish

- Set the task status: `done`, or `needs-mac-verification` for iOS work that could not be built here.
- Commit with a message that says what changed and why. Push the branch and open a pull request whose body lists: the task id, the acceptance criteria with how each was verified, the reviewer verdict, and anything a human must do.
- The pull request description is never left empty or generic (owner request, 2026-11-30). It is written in plain words for the owner and has these parts: **Task** (id, and what comes next in the same chain); **What changed** (in plain language, grouped by area or screen, not a file list; why it was done); **Verification** (which checks ran and passed, the reviewer verdict and rounds, what only the macOS run or the owner's device can show); **For the owner** (decisions, policy changes, open risks, icon or art gaps, what to check on the phone). Keep it true: when review rounds or later commits change what the pull request does, update the description before merging (`update_pull_request`), and say the same in the final report.
- Keep the milestone issue up to date (owner request, 2026-11-30). Each milestone has an issue named "<milestone>: progress" (for example #52 for M2, #133 for M3) with a checklist of its tasks. Whenever a task's pull request merges, or a task changes status (a device check passed, a task is blocked, a task is added), update the checklist in that issue body in the same working session: tick the box with the pull request number, add new tasks, keep the "Your items" list (what only the owner can do) true, and note anything that still needs the owner's device check. Do not leave the issue behind the backlog: check it at the start of every session and before every handover. Close a milestone issue only when every task of the milestone is done.
- Merge the pull request yourself (squash) when the work needs it to progress, as the owner decided on 2026-11-25. Merge only when all of these hold:
  - `reviewer` approved with no open blocking findings;
  - every CI check on the head commit is green, and `ci-ok` concluded `success`. A skipped `ci-ok` means the run was cancelled: wait for a full run;
  - there is no merge conflict;
  - nothing is left that a human must do first.
  Otherwise leave it open and say what is missing. Never merge a pull request that needs a human decision, spends money or touches a real account (for example a deploy). Never push to `main` directly.

## GitHub issues (owner, 2026-11-25)

`backlog/BACKLOG.md` stays the master queue for agent work. GitHub issues are for the owner's view:

- **Milestone issue (label `milestone`):** one per active milestone, with a checklist of its open tasks. When a task's pull request merges, tick its box and link the pull request. When a milestone is planned, open its issue.
- **Owner action items (label `human`):** one issue each, with what to do and why. Create one only when the item becomes actionable. Close it when the owner reports it done, and record the result in `docs/07` and the backlog as before.
- **Owner input (labels `idea`, `bug`):** at step 1, check open `idea` and `bug` issues. Turn each into a backlog task or decision (ADR 0014), comment with where it went, and close it.
- Do not create issues for work already done.

## Decisions and pushing

- **Decisions (ADR 0014):** when a task raises an open product or design question, decide it on your own recommendation and record it as an ADR, or as an answered row in `docs/07` that references one, marked "decided by: lead (ADR 0014)". Ask the owner first only when the decision is likely to add cloud costs, and say the expected cost. Actions in real accounts, credentials, deletes, history rewrites, licences and invariants still go to the owner, as CLAUDE.md lists them.
- **Pushing while CI runs (owner, 2026-11-25):** do not push to a branch whose pull request has CI in progress unless the push is needed now, for example to fix a failing check. A new push cancels the running jobs: the macOS `ios` job takes several minutes and is lost. Commit follow-ups locally and push them together once the run has finished.
- **A CI failure the log does not explain (owner, 2026-11-29):** if the first CI run on a task fails and the cause is not clear from the log, do not iterate on guesses with the owner agent (each macOS run is about 25 minutes; M2-T55 lost seven). Start a `fable` agent (Agent tool, `model: fable`, read-only) at once with the full evidence: the failing test and its message, the tree or log, what was already tried and ruled out, and the code paths to trace. Ask for a ranked root cause with code evidence, a proposed patch and, if it is not certain, one experiment that settles it in a single run. Then give the owner agent the patch. A cheap `haiku` agent may extract the log first. Fable runs once per failure, not once per attempt.

## 6. Report

Reply with three lines: what was built, the pull request link, and the next task in the queue (or what is blocking it).

## 7. Continue

If the pull request was merged and the next task in the queue is unblocked, start it right away at step 1 without waiting to be asked (the owner decided this on 2026-11-25). Stop only when one of these holds:

- the next task is blocked or needs a human;
- a pull request cannot be merged under the rules in step 5;
- the owner says stop.

When you stop, report what is blocking.

## Batching tasks in one pull request (owner, 2026-11-29)

A pull request may carry up to three related tasks (CLAUDE.md, "How work happens"), so one macOS run covers them. Take the next unblocked tasks in queue order and batch them only when they are in one area or touch different files, none needs a human decision, and none changes the store, sync or the contract (those stay alone). Delegate each task to its owner agent, run the `reviewer` over the whole branch (it checks each task's acceptance criteria), update every task's status in the same pull request and list each task id in the body. If the first macOS run fails, fix the whole batch at once; if one task cannot be fixed quickly, take it out of the batch (a new branch from the last good commit, not a rewrite of history) and merge the rest.

## Process rules from the 2026-11-30 sessions (owner decisions; read before working)

**Tools in the cloud session.** The GitHub MCP server is retired. Use `gh api` (REST) for everything: create a PR with `gh api -X POST repos/UrsSchweigert/TheTasteOfCoffee/pulls -F title=@file -f head=<branch> -f base=main -F body=@file`; update a body with `-X PATCH .../pulls/N -F body=@file`; merge with `-X PUT .../pulls/N/merge -f merge_method=squash -f sha=<head sha> -F commit_title=@file -F commit_message=@file` (the message file holds the two trailer lines); CI with `.../commits/<sha>/check-runs`, a job log with `.../actions/jobs/<id>/logs`, a re-run with `-X POST .../actions/runs/<id>/rerun-failed-jobs` (only when the run has completed). Write texts to files in the scratchpad and pass them with capital `-F`. `gh pr` and GraphQL do not work. Subscribe to every PR you open (`subscribe_pr_activity`). A fresh session starts with an empty container: call `add_repo` (access push) for the repo, clone it, and work in one git worktree per branch.

**One macOS run at a time.** Push or open a macOS-bound PR (anything touching `ios/`, `contracts/vocabulary`, `contracts/openapi.yaml`, `scripts/ci`, `check-ios-*`, `ci.yml`) only when no other macOS run is in progress and the post-merge run on `main` of the previous merge has finished (`gh api .../actions/runs?head_sha=<merge sha>`). Docs-only and backend-only PRs start no macOS job. Pushing a plain branch without a PR starts no CI (CI runs on pull requests and on pushes to `main`). Wait with a background `until` loop, never a foreground sleep.

**Squash merges break stacked branches.** When a branch was built on top of another branch that was then squash-merged, do not `git merge origin/main` into it (conflicts in every shared file). Create a new branch from `origin/main` and cherry-pick the task's own commits by sha (`git cherry-pick <a> <b> <c>`, in order; list them with `git log`); resolve the few real conflicts; never force-push the old branch. The new branch gets a `-v2` style name.

**CI failures.** First run red and the log does not explain it: start a read-only `fable` agent at once. One re-run of the failed jobs is allowed for a stall (`watchdog: no output`, a hung `simctl list`) or an unrelated flake. The flaky test `a command that exits inside the last poll keeps its exit code, no retry` (`scripts/ci/xcodebuild-watchdog.test.mjs`) failed twice: M2-T75 (CI hardening) now has a reason to fix it. A PR run uses the lighter UI tests; the full suite runs on `main` after the merge, so a green PR can still turn `main` red: read the post-merge run.

**Agents.** In a cloud session the repo's agent names (`reviewer`, `ios-engineer`, ...) are not available as Agent subagent types. Use `general-purpose` and start the prompt with "You are the `reviewer` agent: first read .claude/agents/reviewer.md and follow it" (model `opus` for reviewers and for store, sync and contract-sensitive work, `sonnet` for ios-engineer, `fable` for read-only diagnosis). Give each implementer its own worktree and tell it not to push. The lead pushes, opens the PR and merges. The author never reviews. Swift cannot be built on Linux: the implementer and the reviewer read it for compile errors; the macOS job is the only compiler.

**Handover (owner, 2026-11-30).** Hand over to a fresh session about every 8 hours or when the context is large. The condition is that nothing is in flight: no open pull requests and no unmerged task branches of the lead (merge or close them first; delete the merged and superseded branches). Say the same to the next session. Before the handover: milestone issues up to date, owner open items listed, the backlog statuses true. The new session starts with `git fetch`, `git worktree list`, the backlog tail and the last `main` run, then replies to the previous session and continues; the previous session archives itself only after that reply. Branches that exist only in a session's container are lost when it is archived: push them first (a plain branch push is safe).

**Owner view.** Every merge to `main` produces a build on the owner's phone, so name the merge (sha, PR) a device check belongs to. The deploy of backend changes to dev waits for the owner's approval of the GitHub deploy run; never run `cdk deploy`. A vocabulary or contract change needs the backend on dev before a new app build is installed: after such a merge confirm the deploy run succeeded, then tell the owner it is safe to install.

**The owner's Mac (set up 2026-11-30).** The desktop app did not offer the repo folder to cloud sessions. The owner started a session in the repo with `claude remote-control` (terminal route); it appears in `list_sessions` as an `origin: claude_code_cli` row named after the machine. A message into it needs `confirm_repository_trust` once per session (the owner answers a card; after that the session is limited to the owner's trusted devices for good, so a new lead session asks again if it wants the Mac). Use it for what the cloud cannot do: build and run unit and UI tests in the simulator, reproduce crashes, install on the phone. Ask for read-only reports first; it does not push, merge or deploy unless the lead says so and never force-pushes; everything reaches `main` through a PR and CI. Note the Mac may have newer Xcode and simulators than CI (CI: Xcode 16.4, iPhone 16, iOS 18.6): say which a result came from. The crash seen on Xcode 27.2 (`FailedWriteTests.testABrewAddedInsideAFailedWriteLeavesTheOuterChangesAsTheyWere`, a SwiftData dynamic cast failure in `AccountStore.repairAfterRollback`) may be an OS-version difference or a real risk for a save that fails on iOS 26: investigate (backlog follow-up).

**Lessons from this session.** (1) `.draggable` / `.dropDestination` on a tile inside a `List` row makes the whole row the drag source (black lift, no reorder); the reorder is an in-carousel long-press gesture (`.simultaneousGesture`, a plain `.gesture` on the tiles stopped the carousel swipe). (2) A new section that starts collapsed hides rows that UI tests look for: expand first (`UITestKit.expandBags`). (3) Check the local test count after every edit before committing; a commit with a failing check is not allowed.

**Adjustments after the SwiftData rollback finding (owner, 2026-11-30).**
- **CI runs old, the phone runs new.** The blocking `ios` job stays pinned to Xcode 16.4 and iOS 18.6 (the pin fixed stalls, M2-T69), but the owner's phone runs iOS 26.7.3 and the owner's Mac has only Xcode 27.2 / iOS 27.2. A green CI therefore does not prove the app on the phone. Plan: M2-T84 adds a non-blocking `ios-newest` job (unit tests, newest Xcode and iOS, on `main` and nightly, not part of `ci-ok`); read its result after every merge to `main` and turn each failure into a backlog task.
- **Until then, store, sync and SwiftData work gets a Mac check.** A task that changes the store, sync or the failed-write path (`AccountStore*.swift`, schema, `FailedWriteTests`) is not done on CI alone: ask the owner's Mac session (see "The owner's Mac") to run the unit tests on the newest simulator (and an iOS 26 runtime if installed) and say which Xcode and iOS the result came from. Known open item: M2-T83 (failed-write rollback crash).
- **Reading the Mac session.** It cannot send messages to the lead session (the send is refused); the lead reads its answers with `list_events` (kinds `assistant` and `user`, newest first) and sends it follow-ups with `send_message`. For a long task set a recurring check-in with `send_later` (every 5 minutes if the owner wants updates) and say in each update what it is doing now. Keep one `xcodebuild` at a time on the Mac: a second session running tests on the same simulator makes both slow; ask the owner to close it. The Mac session's own approval prompts (its commands) are separate from the trust card: the owner can allow routine commands (git read-only, xcodebuild, simctl, node, npm ci) in the repo's `.claude/settings.local.json` on the Mac, never push, merge, rm or deploy.
- **A long command blocks the Mac session's queue** (messages wait behind it): tell the owner to wait for the command's timeout or use "Run in background" / "Send now"; give long tests an explicit timeout.
- **Dependabot.** Dependabot opened PRs (#180 to #184: actions and npm updates, a TypeScript 6 to 7 major bump) on 2026-11-30. They are not the lead's task PRs: do not merge a major bump without review, do not count them against "nothing in flight" at handover, and tell the owner what is open.
