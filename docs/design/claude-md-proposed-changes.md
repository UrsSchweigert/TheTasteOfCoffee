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

## 5. Invariant 1 wording (M19-T20)

Status: proposed, needs the owner's yes. The lead applies it to CLAUDE.md only after that; nothing in CLAUDE.md has been changed by M19-T20.

Why: invariant 1 has grown to one paragraph of nine exceptions. The list now lives in one checked place, `contracts/free-text-exceptions.json` (M19-T19), and `scripts/check-no-free-text.sh` reads the allowed Swift files from it (M19-T20). The proposal keeps the rule, names every exception with its ADR and its essential limit, and says the register is the source. No exception is dropped; `scripts/check-no-free-text.test.mjs` compares the ADR numbers of the current invariant 1 and of the register with this section.

Before: the whole current text of invariant 1 in CLAUDE.md (item 1 of "Invariants"), not repeated here.

After (exact text, replaces item 1):

```
1. **No free text.** No control in the app accepts typed text. No API field accepts an arbitrary string. Every string field is an id from `contracts/vocabulary/` or a server-generated id. `scripts/check-no-free-text.sh` must pass. The only exceptions are the nine decided by the owner, and the full list is `contracts/free-text-exceptions.json` (the register: ADR, limit, direction, contract path and Swift files of each; it is the source and wins over this summary). In short: the feedback message, one write-only field with a length limit, never shown to another user (ADR 0043); private notes in the note editor, local only (ADR 0044); a person's own bag name and maker, local only, 40 characters (ADR 0058); operator-written offer text and coupon codes, response only (ADR 0084); the AI coach's answer, response only, at most 600 characters, labelled as written by AI, never in an aggregate (ADR 0078); the name and maker the capture analysis read off a bag, shown only on the operator's review card, at most 30 days (ADR 0088); the operator's tutorial step texts, response only (ADR 0082); a curated deal's shop name, title and short text, response only (ADR 0093); the "Roasters near you" filter, at most 40 characters, filters the list on the phone and is kept nowhere (ADR 0097). A new exception needs an owner decision, an ADR and a register entry in the same change. Nothing else changes.
```

