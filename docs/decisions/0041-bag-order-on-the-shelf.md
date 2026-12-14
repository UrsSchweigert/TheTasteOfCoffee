# 0041 The order of the bags on the shelf

- Status: accepted; superseded in part by ADR 0074 (the M2-T70 rule that Add Brew uses the bag the carousel is on; see ADR 0074 point on the home Add Brew pill)
- Date: 2026-11-30
- Decided by: agent (lead), ADR 0014; costs nothing

## Context
The owner wants to order the bags in the shelf scene so that the first bag is the default for Add Brew (M2-T71). The order should survive a new device, and it must not add cloud cost or free text.

## Decision
- Each shelf entry gets an optional integer `position` (lower is earlier). Only current (not finished) bags have one. It is stored in the local store (new schema version) and synced as a number on the existing shelf entry (a minor contract version, contract-keeper first). The backend stores and returns it as given, like `finished` (ADR 0038); it is never used in an aggregate.
- The default bag for Add Brew is the current bag with the lowest position. Bags without a position come after those with one, ordered by the creation time as today.
- A new bag joins at the front (position lower than every current one), because the user is about to brew it.
- A finished bag (ADR 0038) leaves the order: its position is removed. When it is put back it joins at the end.
- A move rewrites the positions of the current bags as 0, 1, 2 ... in one store write, so two devices rarely collide; with a conflict the existing last-write-wins rule of the sync applies per entry, and a duplicate or gap is repaired by sorting on (position, creation time, id) when reading.
- The order does not change the shelf section list; it only drives the carousel and the default bag.
- (Superseded by M2-T85, see the last section: no drag.) The controls are drag and drop plus "Move up" and "Move down" accessibility actions (no drag-only control).

## Alternatives
- Local order only: no contract change, but the order is lost on a new device. Rejected, a bag order is cheap to sync.
- A linked list (previous id): a move touches three items and breaks on conflicts. Rejected.
- Fractional positions: fewer writes per move, but the numbers grow without bound. Rejected for a list of a few dozen bags.

## Consequences
- Needs a contract minor version, a backend pass-through, a store schema version and sync changes; these go in separate pull requests (contract and backend, then the app on the stronger model).
- No new cost, no new vocabulary, no free text (invariant 1 holds: one integer on an existing item).
- Revisit if a user can have hundreds of bags.

## Contract note (2026-11-30, M2-T71a)

- Contract 0.8.0: `position` is an optional integer, minimum 0, maximum 9999, on the shelf entry values (request and response). No vocabulary change; the export gains the column `position` after `finished` (the contract lint requires every shelf field to be a column; an entry without a position exports an empty cell).
- Absent means no position. A PUT is a full replace, so a client always sends the current `position` (an older app build that omits it clears it when it edits the bag).

## Store and sync notes (2026-11-30, M2-T78)

- The local store's schema version 6 adds `position` (optional) to the shelf entry; entries of older stores have none and keep the shelf's existing order.
- Reading order: a position first, lower first; a tie and the bags without a position follow the shelf's existing order (latest purchase date, then latest made on the device, then the local id). The purchase date comes before the creation time so that a store that was never ordered shows the scene exactly as before, and the order is total. Nothing is written to repair a duplicate or a gap; the next move renumbers. This tie-break (position, purchase date newest first, local creation time newest first, local id) supersedes the "(position, creation time, id)" wording of the Decision above and of the contract's `position` description; the creation time is local to each device, so two devices may break a tie differently until the next move renumbers the bags. The contract wording follows in its next patch version (backlog, M2-T71).
- A new bag takes one below the lowest position (0 when no current bag has one), so a new bag usually writes only itself; when the lowest is already 0 (always after a move) the other current bags are renumbered behind it, each queued as an update in the same save. Only the bag form puts a new bag in front; the pull stores a bag made on another device with the position it has.
- A bag put back takes one more than the highest position; when a current bag has none, or the highest is 9999, all current bags are renumbered with it last.
- The body always carries the current `position` (none is left out, which a full replace stores as none). The value comparison of the pull and of the adoption match compares it as it is: absent means none on both sides, so no helper rule like `finished`'s is needed.
- Add Brew uses the default bag while no bag is selected in the scene (the scan tile, as at every launch); a bag the user scrolled to stays the one Add Brew uses (M2-T70's rule). Besides drag and drop and the accessibility actions, each bag's context menu (long press) offers "Move up" and "Move down", a visible way that needs no drag.
- The bag screen's "Move up" / "Move down" buttons (a section "Order on the shelf" on a stored, current bag with another current bag) were added after the macOS job showed that the long-press context menu of a bag tile cannot be relied on; they are the reliable way, and the long-press menu and drag and drop stay as extras (lead, ADR 0014; no cloud cost).
- The long-press context menu of a bag tile was dropped after three macOS runs showed it unreliable next to the drag gesture; the tiles keep drag and drop and the "Move up" / "Move down" accessibility actions, and the bag screen's buttons are the visible path for touch (lead, ADR 0014; no cloud cost).

## Drag gesture note (2026-11-30, M2-T78; superseded by M2-T85, see the last section)

- System drag and drop replaced by an in-carousel gesture: on the owner's device a long press on a bag tile lifted the whole shelf list row (the tile sits inside a `List` row, so the UIKit list cell became the drag source, and the order could not be changed). The tiles no longer use `draggable` or `dropDestination`; a long press (0.35 s) followed by a drag lifts the bag, the bags it passes make room, and lifting the finger commits one move through the same store path as "Move up" / "Move down" (lead, ADR 0014; no cloud cost). The arithmetic is `BagReorder`, unit tested. The accessibility actions and the bag screen's buttons are unchanged.

## Long press replaces the drag (2026-11-30, M2-T85)

- The in-carousel drag (long press, then drag, M2-T78) did not work on the owner's device after three attempts (system drag and drop, the context menu, the in-carousel gesture). Owner decision, after device tests: no drag and no sorting by gesture. A long press (0.5 s) on a bag tile makes that bag the default (the star) and moves it to the first place, through the same store path as "Move up" (`ShelfModel.makeDefault`, `moveShelfEntry(_:to: 0)`); on the bag that is first it does nothing. The tile is a `Button` (opens the bag through the root path) with a button style that tells a tap from a long press itself, so a long press never also opens the bag. The carousel no longer swipes either: its tiles are a row clipped to the scene and moved by pages with the arrows, and the arrows and dots work in pages of the tiles that fit on the screen. "Move up", "Move down" and the new "Make default bag" stay as accessibility actions, and the bag screen's buttons are unchanged (lead, ADR 0014; no cloud cost). `BagReorder` and its tests are removed.

## Swipe and tap menu replace the long press (2026-12-03, M2-T123)

- Decided by the owner on 2026-12-03, from the phone. Costs nothing. It supersedes "the carousel no longer swipes" and the long press of the M2-T85 section above.
- A left or right swipe on the shelf scene turns one page, with the same animation as the arrows. The arrows, the page dots and the VoiceOver adjustable action stay. There is still no drag-sorting.
- The long press is removed. A tap on a bag tile opens a small menu at the tile: "Set as primary" ("Als Hauptpackung") and "More" ("Mehr"). The primary (first) bag shows only "More". A tap outside closes the menu. "More" opens the bag; "Set as primary" writes through the same store path as before (`ShelfModel.makeDefault`). The scan tile keeps its one-tap action. The bag cards of the list below still open with one tap.
- "Primary bag" is the owner's word for the first bag, the one Add Brew uses (called the default bag above).
- Cost in taps: opening a bag from its tile was 1 tap and is 2.
- The row with the gear shows the Cupmark bean mark and the word "Cupmark" at the left; the shelf starts below the row.
- How (lead, ADR 0014): the swipe is a SwiftUI `DragGesture` attached simultaneously, so the list still scrolls from the scene; only a drag at least 40 points across and 1.5 times wider than high pages (`HomeShelfSwipe`). The menu is a popover, not a `Menu`: a `Menu` opens when the finger touches down, so every swipe from a bag would have opened it. The tiles trigger on a tap gesture only, and ignore a tap that ends a drag.
- VoiceOver: a double tap opens the menu, as for touch; "Open bag", "Set as primary", "Move up" and "Move down" are the tile's actions.
- Not proven: gestures that passed in the simulator have failed on the owner's phone before (M2-T78, M2-T85). The task is done only after the owner has tried it on the phone.


## Addendum 2026-12-07 (ADR 0074 c, M14-T6): a tap opens the bag

- The small tap menu of the section "Swipe and tap menu replace the long press" is removed: a tap on a bag tile opens the bag screen. "Set as primary" is on the bag screen (M2-T178) and stays a VoiceOver and Voice Control action on the tile, with "Open bag", "Move up" and "Move down". The swipe, the scan tile and the cost of 1 tap to open a bag (2 since M2-T123) are as stated in ADR 0074. Costs nothing.

## The shelf follows the finger (2026-12-04, M2-T143)

- Owner, 2026-12-04 (issue #310): the slide started only after the gesture ended and felt slow. Costs nothing.
- It supersedes "with the same animation as the arrows" and the 40-point rule above: a drag that starts clearly horizontal moves the row with the finger, the neighbouring page coming in beside it. On release the page turns from 30 % of its width or on a quick flick, quicker than an arrow's slide; else the row springs back. At the first and last page it gives and springs back. With Reduce Motion the row does not follow and the page changes at once on release. The arrows, dots, VoiceOver action and the tap menu are unchanged.

## Addendum 2026-12-13 (M14-T66): Add Brew uses the primary bag, not the scrolled-to one

- The bullet "a bag the user scrolled to stays the one Add Brew uses (M2-T70's rule)" is superseded: Add Brew always uses the primary bag (the first bag of the shelf), whichever page or tile the carousel shows. See ADR 0074 a, addendum 2026-12-13. The default bag and "Set as primary" are unchanged.
