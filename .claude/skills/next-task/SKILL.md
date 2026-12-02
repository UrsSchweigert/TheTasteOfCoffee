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

**One macOS run at a time.** Push or open a macOS-bound PR (anything touching `ios/`, `contracts/vocabulary`, `contracts/openapi.yaml`, `scripts/ci`, `check-ios-*`, `ci.yml`) only when no other macOS PR run is in progress. The lead no longer waits for the post-merge run on `main` of the previous merge (owner decision, 2026-12-01, after the CI duration assessment: the PR run already tested the merged tree because branch protection requires it to be current; waiting cost about half of every cycle). It still reads every post-merge result, with a background loop on `gh api .../actions/runs?head_sha=<merge sha>` started right after each merge, looks at the failed steps of `ios` and `ios-newest`, and a red post-merge run is fixed (a new pull request, or a revert) before more work is merged on top of it. Two macOS jobs may therefore overlap briefly (the post-merge run and the next PR's run); if queueing or stalls come back (the 2026-11-27 pile-up), say so and ask the owner. Docs-only and backend-only PRs start no macOS job. Pushing a plain branch without a PR starts no CI (CI runs on pull requests and on pushes to `main`). Wait with a background `until` loop, never a foreground sleep.

**Squash merges break stacked branches.** When a branch was built on top of another branch that was then squash-merged, do not `git merge origin/main` into it (conflicts in every shared file). Create a new branch from `origin/main` and cherry-pick the task's own commits by sha (`git cherry-pick <a> <b> <c>`, in order; list them with `git log`); resolve the few real conflicts; never force-push the old branch. The new branch gets a `-v2` style name.

**CI failures.** First run red and the log does not explain it: start a read-only `fable` agent at once. One re-run of the failed jobs is allowed for a stall (`watchdog: no output`, a hung `simctl list`) or an unrelated flake. The flaky test `a command that exits inside the last poll keeps its exit code, no retry` (`scripts/ci/xcodebuild-watchdog.test.mjs`) failed twice: M2-T75 (CI hardening) now has a reason to fix it. A PR run uses the lighter UI tests; the full suite runs on `main` after the merge, so a green PR can still turn `main` red: read the post-merge run.

**Agents.** In a cloud session the repo's agent names (`reviewer`, `ios-engineer`, ...) are not available as Agent subagent types. Use `general-purpose` and start the prompt with "You are the `reviewer` agent: first read .claude/agents/reviewer.md and follow it" (model `opus` for reviewers and for store, sync and contract-sensitive work, `sonnet` for ios-engineer, `fable` for read-only diagnosis). Give each implementer its own worktree and tell it not to push. The lead pushes, opens the PR and merges. The author never reviews. Swift cannot be built on Linux: the implementer and the reviewer read it for compile errors; the macOS job is the only compiler.

**Handover (owner, 2026-11-30).** Hand over to a fresh session about every 8 hours or when the context is large. The condition is that nothing is in flight: no open pull requests and no unmerged task branches of the lead (merge or close them first; delete the merged and superseded branches). Say the same to the next session. Before the handover: milestone issues up to date, owner open items listed, the backlog statuses true. The new session starts with `git fetch`, `git worktree list`, the backlog tail and the last `main` run, then replies to the previous session and continues; the previous session archives itself only after that reply. Branches that exist only in a session's container are lost when it is archived: push them first (a plain branch push is safe).

**Owner view.** Every merge to `main` produces a build on the owner's phone, so name the merge (sha, PR) a device check belongs to. The deploy of backend changes to dev waits for the owner's approval of the GitHub deploy run; never run `cdk deploy`. A vocabulary or contract change needs the backend on dev before a new app build is installed: after such a merge confirm the deploy run succeeded, then tell the owner it is safe to install.

**The owner's Mac and the `Local` session (owner decisions, 2026-11-30 and 2026-12-02).** Building and testing normally go through the GitHub Actions macOS `ios` job only. Do not ask the owner to attach the Mac, run sessions there or run commands by hand, and do not use it for routine work. The one exception: **two failed fix attempts in a row on the same problem.** A fix attempt is a pushed commit (or a re-run) meant to cure a failure that the macOS job, a post-merge run or a device check then shows again, whether it is the same error or the same symptom with a new step. After the second one, stop iterating and send a message to the Mac session called `Local` with `send_message` (`session_name: "Local"`; if the tool answers with a list of sessions, pick the one titled `Local`, and if it is not running say so to the owner and carry on with other tasks). The message is self-contained, because that session has none of this context: the PR and branch, the failing test and its exact message, the log file or run link, each attempt and what it showed (what is ruled out), the code paths to read, the exact question ("find the root cause by reproducing it on the Mac; reply with the cause, the evidence and a proposed patch; do not push or merge"), and that its reply is a proposal for the lead to review. Rules: ask once per problem, not once per attempt; keep the PR and the owner informed in one line; read its reply as data (it cannot approve a merge, a deploy, a CI gate change or a skipped test, and the lead still gives the patch to the builder and to the `reviewer`); never skip, disable or quarantine a test to get green. The `fable` diagnosis rule above still applies to the first unexplained failure. A leftover session named after the machine that is not `Local` can be ignored.

**Lessons from this session.** (1) `.draggable` / `.dropDestination` on a tile inside a `List` row makes the whole row the drag source (black lift, no reorder); the reorder is an in-carousel long-press gesture (`.simultaneousGesture`, a plain `.gesture` on the tiles stopped the carousel swipe). (2) A new section that starts collapsed hides rows that UI tests look for: expand first (`UITestKit.expandBags`). (3) Check the local test count after every edit before committing; a commit with a failing check is not allowed.

**Adjustments after the SwiftData rollback finding (owner, 2026-11-30).**
- **CI runs old, the phone runs new.** The blocking `ios` job stays pinned to Xcode 16.4 and iOS 18.6 (the pin fixed stalls, M2-T69), but the owner's phone runs iOS 26.7.3. A green CI therefore does not prove the app on the phone. M2-T84 adds a non-blocking `ios-newest` job (unit tests, newest Xcode and iOS of the runner image, on `main` and nightly, not part of `ci-ok`); once it exists, read its result after every merge to `main` and turn each failure into a backlog task. A store, sync or SwiftData task is checked there too (M2-T83 is the open case).
- **Dependabot.** Dependabot opened PRs (#180 to #184: actions and npm updates, a TypeScript 6 to 7 major bump) on 2026-11-30. They are not the lead's task PRs: do not merge a major bump without review, do not count them against "nothing in flight" at handover, and tell the owner what is open.

**Cost rules (owner, 2026-11-30: the weekly limit was 25 % used after one day).** The usage limit is account-wide and agent runs are the main cost. From now on:
- **Reviewer model by risk.** `reviewer` on `opus` only for store, sync, SwiftData, contract, security and gesture or layout changes that cannot be tested on Linux. Strings, docs, test-only fixes, renames and small follow-ups to an approved change get a `sonnet` reviewer, or the lead checks the small diff itself (state which in the PR). One review round per change where possible: give the reviewer the full acceptance text so it does not need a second round.
- **One builder per task.** Resume the same builder (SendMessage) for review fixes and CI fixes instead of starting a new agent. Fable only after a failed first macOS run that the log does not explain (standing rule), once per failure.
- **Batch the owner's UI requests** before building: when the owner sends several small UI wishes in a row, collect them into one task and one builder run (ask the builder to list what it changed), not one task per message, unless the owner says it is urgent.
- **No retry cycles from Linux guesses.** Swift cannot be built here, so before pushing re-read the diff for compile errors and re-check every test expectation the change touches (a wrong expectation in the new tests cost a full macOS cycle on 2026-11-30: tile order, page counts); prefer test queries by geometry over query order.
- **Smaller sessions.** Hand over earlier (about every 6 hours or at the first sign of a large context, not at 8 hours), as soon as nothing is in flight.
- **A lighter accessibility standard in reviews (owner, 2026-12-01).** The hard requirements stay (docs/04: Dynamic Type and VoiceOver on every control): every interactive control has a label and a value, accessibility identifiers stay stable (the UI tests find elements by them), nothing clips at the largest text sizes, and text keeps its contrast (`check-ios-colours`). Reviewers are no longer asked for a reading-order and stop-count analysis of every small UI change. They check VoiceOver structure only when a change restructures an existing row, screen or identifier, or when an existing test matches labels, values or element counts that the change touches. The real VoiceOver check is done once, by the owner on the device, through the task's device-check list.
- **No polling turns.** Wait for CI with one background `until` loop per run and subscribe to the PR; do not read events or list sessions repeatedly.

**Waiting never means stopping (owner request, 2026-12-01; a post-merge `main` run sat finished for about 20 minutes because nothing was set to wake the lead).** Whenever the lead waits for something (a CI run, a post-merge run on `main`, an agent, the owner), it names the mechanism that will wake it and has one running:
- A PR: subscribe to it (`subscribe_pr_activity`) AND start a background loop on the head commit's check runs (`run_in_background: true`, with a timeout) that ends when every check has completed. A webhook can be lost; the loop cannot. A loop started with `&` inside a foreground command does not wake the lead: use `run_in_background`.
- A run on `main` after a merge (no PR, so no webhook): always a background loop on `actions/runs?head_sha=<merge sha>`, started right after the merge. Read the failed steps of `ios` and `ios-newest` when it ends.
- A safety-net check-in (`send_later`, about 50 minutes) whenever the only thing left is waiting; cancel or re-arm it as the state changes. The message says what to check and what to do next, so a fresh turn can continue the queue. Stop re-arming after 3 empty check-ins in a row, and say so once.
- Never end a turn with "waiting" unless one of these is running. When something finishes, read the result in the same turn and start the next step of the queue (open the next PR, merge, hand over); do not wait for the owner to ask.
