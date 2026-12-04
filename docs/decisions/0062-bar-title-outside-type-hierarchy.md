# 0062 The navigation bar title is outside the screen's type hierarchy

- Status: accepted (the owner confirmed it on the phone, 2026-12-04)
- Date: 2026-12-04
- Decided by: agent (lead), under ADR 0014

## Context

M2-T155 asks for section titles smaller than the screen's name on further screens. On most of them the only name is the system's small navigation bar title (about 17 pt), and the section titles (`.title3`, about 20 pt) are larger than it. The independent review raised this.

## Decision

The rule "section titles smaller than the screen's name" applies to a name in the screen's content (bag screen, confirm screen, photo viewer). The system's bar title does not count. Those screens get the bag screen's section and text sizes and no new large name.

## Consequences

No new design element and no cost. If the owner finds the order wrong on the phone, a follow-up task gives these screens a large name in the content.
