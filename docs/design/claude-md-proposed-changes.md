# Proposed CLAUDE.md changes (M19-T8; M19-T20 adds invariant 1)

Status: applied by the lead on 2026-12-14 (changes 1 to 3). CLAUDE.md is edited only by the lead; the moves below were approved by the owner on 2026-12-14 (moving the handover notes to docs and fixing stale lines). The invariants stay exactly as they are; the invariant 1 wording belongs to M19-T20 and is not part of this file yet. Line numbers are those of CLAUDE.md on 2026-12-14.

The current "Lead working notes" section is kept word for word in [lead-handover-notes.md](lead-handover-notes.md).

## 1. Remove a stale line (line 33)

Before:

```
`backend/`, `infra/` and `ios/` do not exist yet. Milestone M0 creates them.
```

After: the line and the blank line after it are deleted. All three folders exist (the layout block above it stays).

## 2. Replace the notes section by a link (lines 81 to 122)

Before: the whole section from `## Lead working notes (handover, 2026-12-10)` to the end of the file.

After:

```
## Lead working notes

The lead's habits, deploy steps and handover facts are in `docs/design/lead-handover-notes.md`. Read that page after the invariants at the start of a session. If it disagrees with this file, this file wins.
```

Note for the lead: the moved section holds standing owner rules that apply to every session (never `--admin`, never edit `.claude/settings.json`, the `cupmark-operator` profile only, the deploy approvals). They stay in force when read from the new page; if you want them to be impossible to miss, keep only the "Standing owner rules" block in CLAUDE.md and link the rest.

## 3. Replace the model rule (line 91, now inside the moved page)

Before (line 91 of CLAUDE.md, and the same line in `docs/design/lead-handover-notes.md`):

```
- Decisions go to the owner one at a time (AskUserQuestion). Agents run on Opus, never Fable (Haiku only when the owner asks). Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
```

After (apply in `docs/design/lead-handover-notes.md`; CLAUDE.md no longer holds the line once change 2 is applied):

```
- Decisions go to the owner one at a time (AskUserQuestion). Agents use the model named in their file under `.claude/agents/` (`sonnet` for backend-engineer, infra-engineer, contract-keeper, ios-engineer and planner; `opus` for reviewer). Ask the owner before using Opus where the file says Sonnet, and before using Fable or Haiku. Legal questions go to `docs/design/privacy-lawyer-checklist.md`.
```

Why: the agent files do not say "Opus for everything", and the owner's new rule (2026-12-14) is default models, ask before Opus or Fable. The old line also conflicts with the memory note "Opus, not Fable"; the lead may want to update that note too (it is outside the repo).

## 4. Other stale statements found in the notes (for the lead to refresh when moving)

- "Where things stood on 2026-12-10" is a dated snapshot; the lead may replace it with the current state or drop it. It is moved as it is.
- "The app is called Mokiva (owner, 2026-12-13)" is current.

## 5. Invariant 1 wording

Not proposed here. M19-T20 adds the exact text to this file.
