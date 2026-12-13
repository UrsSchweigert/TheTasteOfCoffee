# 0097 Nearby search field: a typed filter that stays on the phone

- Status: accepted (owner, 2026-12-13: "add the exception for typing"; the limits below are the lead's proposal under the owner's decision, to be reviewed by the lead before CLAUDE.md changes)
- Date: 2026-12-13
- Decided by: owner (the exception to invariant 1 for typing); lead, under ADR 0014, for the limits
- Task: M14-T72, batch `ios-nearby-1`

## Context

"Roasters near you" (ADR 0045, ADR 0070 point 3) lists CoffeeDB roasters and Apple Maps places, sorted by distance. The owner asked for a way to sort the list by name, and for a search field that filters it. Invariant 1 says no control accepts typed text. The owner decided on 2026-12-13 to allow typing for this one purpose, under the limits below. Nothing else changes: the other typed controls (the feedback message, the private notes, the bag's own name and maker) keep their own exceptions.

## Decision

- **What is typed:** a filter string on the "Roasters near you" screen, one short single line, at most 40 characters (`NearMeListOptions.filterMaximumLength`).
- **What it does:** it only picks the rows already on the phone whose name or town contains it (both folded for case, diacritics and white space). It sends no request, starts no search and reads no list again.
- **Where it lives:** the one file `ios/Cupmark/Nearby/NearMeSearchField.swift` holds the text field; `scripts/check-no-free-text.sh` allows a `TextField` (no `TextEditor`, no secure or search field) in that file only, and `scripts/check-no-free-text.test.mjs` pins it. Only `RoastersNearMeScreen` uses the field.
- **Limits, all required:**
  - kept in memory for the screen only: never persisted, never in a state restoration or scene storage, never in a file, the keychain or `UserDefaults`;
  - never sent to any API, never logged, never in analytics, exports, crash data or a backup;
  - cleared when the screen closes (`onDisappear`);
  - no suggestions, no autocorrection, no autocapitalisation, one line.
- **Sort:** the same screen has a segmented control "By distance" (default) and "By name". It is a pick list, not typing, and is kept for the screen only.
- **Apple Maps attribution:** the "Apple Maps" credit of an Apple place moves to the trailing edge of its row, where the CoffeeDB credit stands; a tap opens the place in Apple Maps.

## Proposed wording for invariant 1 in CLAUDE.md (for the lead to add after review; not edited here)

> A ninth exception (ADR 0097, owner 2026-12-13): a filter string typed on the "Roasters near you" screen (`ios/Cupmark/Nearby/NearMeSearchField.swift`, one short line of at most 40 characters), used only to filter the list already on the phone, never stored, restored, sent to any API, logged, put in analytics or exports, and cleared when the screen closes.

## Consequences

- The free-text check now has three allowed typed-text places in the app (ADR 0043, 0044 and 0058 already had theirs; this adds one file with a TextField only).
- No API, contract or backend change. No cloud cost. No third-party code.
- Privacy: nothing typed leaves the phone, and nothing is kept after the screen closes. The privacy text needs no change for this, as the filter is not data (the lawyer checklist in `docs/design/privacy-lawyer-checklist.md` may list it for the record).
- VoiceOver: the field, its clear button (44 pt) and the sort control have labels and hints; Dynamic Type is supported by the system field.
