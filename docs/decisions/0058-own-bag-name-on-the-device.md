# 0058 A person can give a bag their own name, kept on the phone only

- Date: 2026-12-03
- Status: accepted
- Decided by: owner

## Context
A scanned or catalogued name can be wrong or unhelpful, and invariant 1 allows typed text only for feedback and private notes. The owner asked to edit a package's name.

## Decision
A third exception to invariant 1: the person's own name for a bag, typed in one place, kept only in the app's local store, never sent to the API, synced, exported, aggregated or shown to anyone else. Free for everyone. The shared catalogue and its names do not change (ADR 0006). Nothing else changes.

## Alternatives
A synced name (the API would accept an arbitrary string: not chosen). No renaming (the earlier state).

## Consequences
The name is lost on reinstall and does not appear on a second device. `CLAUDE.md` and the no-free-text check change with the implementation (M2-T128).
