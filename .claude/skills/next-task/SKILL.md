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
