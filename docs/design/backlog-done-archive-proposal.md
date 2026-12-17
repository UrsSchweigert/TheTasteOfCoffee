# Proposal: skill and agent text after the DONE.md split (M19-T85)

Finished tasks (status word `done`) now live in `backlog/DONE.md`, unchanged, under the same `##` milestone heading as before. `backlog/BACKLOG.md` keeps the header, the status table, the milestone headings and prose, and every task that is not `done`. Task ids resolve across both files (`scripts/lib/backlog.mjs` reads both; `scripts/backlog.test.mjs` checks `depends:` ids across them and that no `done` task is left in BACKLOG.md).

`.claude/` is the owner's, so this task did not edit it. Proposed edits, for the lead to make after the owner agrees:

| File | Now | Proposed |
| --- | --- | --- |
| `.claude/skills/next-task/SKILL.md`, step 1 | "Read `CLAUDE.md` and `backlog/BACKLOG.md`." and "whose `depends` are all `done`" | Add: "A dependency that is not in BACKLOG.md is `done` and is in `backlog/DONE.md` (search it by id)." When a task becomes `done`, move its block to the end of its milestone group in DONE.md in the same pull request (not just a status edit). |
| `.claude/skills/next-task/SKILL.md`, "GitHub issues" line 108 | "`backlog/BACKLOG.md` stays the master queue" | Unchanged; the queue is BACKLOG.md. |
| `.claude/skills/plan-milestone/SKILL.md`, step 1 | Reads `backlog/BACKLOG.md` | Add "and, for the ids a new task depends on, `backlog/DONE.md`". New tasks go into BACKLOG.md. |
| `.claude/skills/status/SKILL.md`, step 1 | Counts done tasks in BACKLOG.md | Count `done` in `backlog/DONE.md` (`grep -c '^- status: done' backlog/DONE.md`) and the other statuses in BACKLOG.md. |
| `.claude/agents/planner.md`, lines 10, 24, 26 | Reads and writes BACKLOG.md | Also read DONE.md for ids; keep writing new tasks to BACKLOG.md; keep the task format. |
| `.claude/agents/reviewer.md`, line 10 | "the task in `backlog/BACKLOG.md`" | "the task in `backlog/BACKLOG.md` (or `backlog/DONE.md` once done)". |
| `CLAUDE.md`, "How work happens" | "Update the task status in `backlog/BACKLOG.md`" | "...; a `done` task moves to `backlog/DONE.md`." |

## Rules that make this easy to edit

- A new task is added to BACKLOG.md under its milestone heading, as before.
- When a task is `done`, cut its whole block (from `### <id>` to the line before the next `###`, `##` or `---`) and paste it at the end of the same milestone's group in DONE.md. The milestone heading in DONE.md is the same line as in BACKLOG.md; add it if the milestone has no group yet.
- The first word of the status decides: `done`, `done (...)` and `done,` all count. `blocked`, `todo`, `in-progress`, `in-review`, `needs-mac-verification`, `dropped`, `removed`, `superseded`, `split` and `idea` stay in BACKLOG.md.
- `scripts/backlog.test.mjs` fails if a `done` task is left in BACKLOG.md, a non-done task is in DONE.md, an id is duplicated, or a `depends:` id exists in neither file.
