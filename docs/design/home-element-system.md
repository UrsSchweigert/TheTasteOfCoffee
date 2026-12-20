# The title screen's element system (M14-T39)

Design review of the title screen as built by M14-T20 (ADR 0089), on the owner's feedback of 2026-12-09 with a phone screenshot (375 pt wide, German): "on the new title page you are now using a variety of different elements and a few of them are buttons; the elements have a different width and some buttons are wider than section heads."

This document is the spec for M14-T40. It changes how the blocks are drawn and aligned. It does not change the order of the blocks (ADR 0089 point 1), what a tap opens, any identifier, any string except one optional new heading (point 7 of "What each thing becomes"), the store, sync or the contract. The look stays: marble, espresso plates, `Surface` cards, cream and amber, the title pills.

Sources read: `ShelfScreen.swift`, `Home/HomeLinkRow.swift`, `Home/YourWeekSection.swift`, `Home/HomeViews.swift`, `Shelf/ExploreSection.swift`, `Shelf/NewTodaySection.swift`, `Nearby/NearbyViews.swift`, `Explore/CommunityShelf.swift`, `Theme/Theme.swift`, `Theme/ThemeBlocks.swift`. Numbers marked "about" are measured on the screenshot (pixels divided by 2); the others are read from the code.

## 1. Audit: what is on the page today

Why the edges differ: the list is `.insetGrouped`, so the system adds its own side margin (16 pt on the owner's phone; the system picks it, and it is wider on the widest phones, so it is not a number of ours). A row then adds its own inset on top: `marbleRow(horizontal: 0)` lands on the system margin, `marbleRow(horizontal: 16)` lands 16 pt further in, and a `cardRow()` is a system cell on the system margin with the system's corner radius (which also differs between iOS versions). Three ways to place a row and six corner radii are in use.

| # | Element (identifier) | Kind today | Outer left and right edge | Corner radius | Fill | Height | What is inconsistent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Title plate: bean and signature, then the status word (`shelf-title`, M14-T51, M7-T129) | heading | 16 pt, as wide as its text | 20 (a capsule at 40 pt) | espresso plate 0.75 | 40 | capsule shape, reads like a pill button |
| 2 | Gear (`shelf-settings`) | icon button | right edge 16 pt | circle | espresso plate, cream hairline | 40 (44 target) | fine |
| 3 | Sync issues, bags to check (`shelf-sync-issues`, `shelf-pending-beans`) | navigation rows | system margin | system | `Surface`, no hairline | system row | system cell; grey system chevron or none |
| 4 | Trial banner (`trial-banner`) | card | system margin | system | `Surface`, no hairline | by content | system cell |
| 5 | Shelf scene | picture | system margin | none | art | at most 20 % of the screen | fine; arrows 16 pt inside the row |
| 6 | Add Brew, Brew Shot (`home-add-brew`, `home-cup-shot`) | action buttons | system margin | capsule | pill art, cream hairline | at least 56 | fine: these are the real buttons |
| 7 | Brew Shot notes (`home-cup-shot-saved` and others) | note cards | system margin | 16 | `Surface`, accent hairline | by text | fine |
| 8 | Section heads: "Your week", "Roasters near you", "Coffee shops", "Highlight of the day", "Community" | heading | system margin; text starts 16 pt inside | 22 (nearly a capsule at about 39 pt) | espresso plate 0.75, no hairline | about 39 | the widest thing on the page and pill-shaped, so it reads like a wide dark button |
| 9 | "Your week" card (`home-your-week`) | navigation card | system margin + 16 (32 pt) | 16 | `Surface`, accent hairline | by content | 16 pt narrower on each side than its own head |
| 10 | Nearby tiles (`nearby-tile`) | tile strip | first tile at 32 pt; the strip is cut at the system margin on both sides | 14 | photo at full colour, no plate, no scrim; cream text with a soft dark shadow; bean icon at 70 % (M14-T65) | equal per strip | tiles vanish 16 pt before the screen's edge; gap 8 |
| 11 | Nearby state cards (`nearby-searching`, permission tile) | cards | 32 pt | 16 | `Surface`, accent hairline | at least 44 | narrower than the head |
| 12 | "More Artisans" with the globe (`home-explore-near`, `home-explore-browse`) | two navigation targets in one bar | system margin (as wide as the heads) | system (large on the owner's phone) | `Surface`, no hairline | about 49 | looks like a pill; no chevron; `.body` text; its own radius and height |
| 13 | Highlight cards (`home-new-today-card`) | three tiles | 32 pt to 32 pt | 14 | `Surface`, accent hairline | about 177 | a third width (narrower than the head, same as the outlined rows); gap 10 |
| 14 | Community shelf (`home-community-bag`) | tile strip | first tile at 32 pt; cut at the system margin | as the cards | `Surface` | by content | as row 10; gap 10 |
| 15 | "Rankings and community numbers" (`home-explore-community`) | navigation row | system margin | system | `Surface`, no hairline | about 71 (two lines) | system cell: grey small chevron, `.body` regular text, 24 pt outline icon |
| 16 | "Your Brew Shots", "All bags" (`shelf-photo-gallery`, `shelf-all-bags`) | navigation rows | 32 pt to 32 pt | 16 | `Surface`, accent hairline | 44 | narrower than the heads and than row 15; rounded bold text like a head; amber chevron; 28 pt full-colour icon; the hairline makes them look like outlined buttons |

Summed up: two outer widths (system margin, and 16 pt inside it) plus a strip that is cut at a third place; radii system, 14, 16, 20, 22 and capsule; three fills (plate, `Surface`, `Surface` with hairline); four heights for things that do the same job; three navigation rows that look like three different controls (rows 12, 15, 16); and heads that are the widest, most button-like shape on the page.

## 2. The element system

### One column

Everything on the title screen sits in one column. New tokens, in one enum `HomeColumn` (`ios/Cupmark/Home/`), pinned by a unit test:

| Token | Value | Use |
| --- | --- | --- |
| `HomeColumn.inset` | 16 pt | from the screen's safe-area edge to the outer edge of every head, row, card, pill and first tile; on every phone |
| `HomeColumn.contentPadding` | 16 pt | from an element's outer edge to its content: head text, row icon, card content |
| `HomeColumn.cornerRadius` | 16 pt, `.continuous` | every plate, row, card and tile |
| `HomeColumn.itemGap` | 8 pt | between a head and its content, and between two rows of one block |
| `HomeColumn.blockGap` | 24 pt | above a head, and above a block that has none |
| `HomeColumn.tileGap` | 8 pt | between tiles |
| `HomeColumn.rowMinHeight` | 52 pt, `@ScaledMetric(relativeTo: .body)` | least height of a navigation row |

**How the gaps are applied (M14-T45).** The list's section spacing is 0 and no row has a bottom inset: every row carries the gap above it (`homeRow(above:)`, `.block` or `.item`, a row inset), so the distance between two rows is exactly one token and nothing is stacked. A head, and a block that has none (the sync-issues row, the trial banner, the permission tile, "More Artisans", a failed shelf), is `blockGap` below what is above it; the first row under a head, the second row of one block (the globe row at accessibility sizes, the community row under its shelf) and the Add Brew pills under the shelf scene are `itemGap` below. The scene stands directly under the gear row with no gap of its own; when a row is above it (the sync issues, the pending beans, the trial banner) the scene has `blockGap` above it (`HomeSceneLayout.carouselTop(rowAbove:)`), measured by `HomeGapUITests.testTheSceneIsABlockOfItsOwnUnderTheTrialBanner`. The shelf scene and the pills are one block, so the pills stand 8 pt under the scene's controls: Add Brew stays as high as before or higher on the small phone. The list ends with one `blockGap`. `HomeGapUITests` measures the distances on the 375 pt phone.

Two vertical lines result: outer edges at 16 pt, content at 32 pt (head text, row icons, card text). Nothing on the page starts anywhere else, except the tiles of a strip while it is scrolled.

The system margin must stop taking part: the list's own side margin is set to 0 (for example `.contentMargins(.horizontal, 0, for: .scrollContent)`, or a plain list; the builder picks what works on iOS 17 to 26 and keeps the top gap of M2-T64), and every row places itself with `marbleRow(horizontal: HomeColumn.inset)`, or `marbleRow(horizontal: 0)` for a strip. No `cardRow()` and no `surfaceRow()` on this screen any more: a system cell brings the system's margin and radius back. The spacing tokens are fixed (they do not grow with the text); heights and icons grow (`@ScaledMetric`).

### Four kinds of element

**A. Section head** (`ThemeSectionHeader`, `.title3`, as today). Column width. `marblePlate(cornerRadius: HomeColumn.cornerRadius)`: `Theme.espresso` at `Theme.marblePlateOpacity`, no hairline. Text `Theme.titleFont(.title3)` in `Theme.cream`, the 1 pt cream rule, an optional trailing value (the radius). Padding `HomeColumn.contentPadding` at the sides, 8 pt above and below. Never tappable, never a chevron, never an icon at its start. `ThemeSectionHeader` gets a `cornerRadius` parameter whose default stays 22, so other screens do not change. A head is told from a row by three things, not by colour alone: translucent plate without an edge, the rule, no chevron.

**B. Navigation row** (new: one view, `HomeNavigationRow`, for every row that opens a screen). Column width. `themeCard(cornerRadius: HomeColumn.cornerRadius)`: `Theme.surface` with the `Theme.accent` hairline at 35 %. Inside, from the left: `ThemeIcon(..., family: .row)` (24 pt in a 28 pt slot, scales with `.body`, template in `Theme.accent`, capped at 44 pt; M14-T42) at `HomeColumn.contentPadding`; 12 pt; the title in `.headline` (system design, not rounded: rounded bold is for heads) in `Theme.textPrimary`, leading aligned; an optional value in `.body`, `Theme.textSecondary` (the count of sync issues); the chevron `chevron.right`, `.body.weight(.semibold)`, `Theme.accent`, 16 pt from the right edge. Least height `HomeColumn.rowMinHeight`, 10 pt above and below the text. The title is one line where it fits, shrinks to 85 % (`minimumScaleFactor(0.85)`), then wraps to a second line and the row grows. The whole row is one target (`contentShape`). Always a chevron; never a capsule.

Two variants, same plate, same edges, same chevron:
- *Navigation card*: the "Your week" card. The three figures stand where the icon and title stand.
- *Row with a second target*: "More Artisans" with the globe (the owner's 80 to 20 split of 2026-12-07, M7-T97, stays). The main part is a normal row with its chevron; after a 1 pt divider the globe has its own slot of `max(44 pt, 20 %)` (`ExploreRowParts`, unchanged). One plate around both.

**C. Action button** (the title pills, as today): `.titlePill(.amber)` for the main action, `.titlePill(.dark)` for others; capsule; at least `TitlePillMetrics.minimumHeight` (56 pt); column width, or two halves with a 12 pt gap. A pill does something now (starts a brew, opens the camera, asks for the position, tries again). **A pill never only opens a screen, and nothing else on this page is a capsule.**

**D. Tile** (content cards). `Theme.surface` with the accent hairline, or the photo at full colour with its cream text under a soft shadow (M14-T65, the lead's choice of 2026-12-12: no plate, so legibility on bright photos relies on the shadow); `HomeColumn.cornerRadius`; `HomeColumn.tileGap` between tiles; no chevron (a tile is its picture). Two layouts:
- *Tile row* (Highlight of the day): the tiles share the column exactly; the first tile's left edge and the last tile's right edge are the column's edges. Width of one of three: `(column width - 2 x tileGap) / 3`.
- *Tile strip* (nearby roasters, coffee shops, community shelf): the scroll view is as wide as the screen, with a content margin of `HomeColumn.inset` on both sides. At rest the first tile starts on the column; scrolled, tiles run to the screen's edge on both sides and are not cut at the column. The last tile can be scrolled until its right edge is on the column. A tile that is cut by the screen's edge is the sign that the strip scrolls.

State cards (searching, a note, the trial banner, the permission tile) are kind D at column width: same plate, same radius. Controls inside them keep their own kind (a pill for an action).

*Shelf board* (M14-T49, `home-shelf-boards.md`; it replaces the Highlight's tile row and the community strip): the title shelf's board with bags on it, laid out like a tile strip (full-width scroll view, the board starting on the column at rest, scrolled to the screen's edge when its bags need more than the column), as high as its bags and the wood. Three bags on the Highlight's board, four on the community's.

**Loading (M14-T48).** A section that a read fills in after the first draw is held behind an empty place of its final height (no spinner) and the held sections below the top appear together, once (`HomeLoadGate`). The gaps above are unchanged: a held place carries the same `homeRow(above:)` gaps as its content.

**Highlight of the day while it loads (M14-T78, ADR 0095 addendum 2026-12-13).** The Highlight is not held back by the gate: its head and a board-high place are there from the first draw. The place holds the kept list of the last start (shown at once), or a skeleton of three bag shapes while the day's coffees are fetched, or, when four tries failed and nothing is kept, the calm line "Highlights will appear shortly" over the same shapes. The place always has the board's height, so the coffees replace the skeleton or the line with no jump and nothing below moves. Identifiers: `home-new-today-skeleton`, `home-new-today-waiting`.

### What each thing becomes

| # | Today | Becomes | Change |
| --- | --- | --- | --- |
| 1 | Title plate (bean and signature) | A (a heading plate, as wide as its text) | radius 20 to 16, so it is not a pill |
| 2 | Gear | icon button, unchanged | none; its right edge is already on the column |
| 3 | Sync issues, bags to check | B, with the count as the value | drawn by `HomeNavigationRow`, amber chevron |
| 4 | Trial banner, offer slot, "shelf could not be read" note | D state card | column width, radius 16, hairline; inside unchanged |
| 5 | Shelf scene | unchanged | column width (as on the owner's phone today); arrows stay 16 pt inside |
| 6 | Add Brew, Brew Shot | C, unchanged | none |
| 7 | Brew Shot notes | D state card | none (already column width, radius 16) |
| 8 | Section heads | A | radius 22 to 16; nothing else |
| 9 | "Your week" card | B, navigation card | 16 pt wider on each side: as wide as its head |
| 10, 14 | Nearby strips, community shelf | D, tile strip | first tile on the column (16 pt, was 32); scrolls to the screen's edge; radius 14 to 16; gap 8 |
| 11 | Nearby state cards, permission tile | D state card | 16 pt wider on each side; the "allow" and "try again" pills stay pills (C) |
| 12 | "More Artisans" with the globe | B, row with a second target | same plate, radius, height, text style and chevron as every row; stops looking like a pill |
| 13 | Highlight cards | D, tile row | spans the column: each card about 109 pt wide on the owner's phone instead of 97, so names break less; radius 14 to 16; gap 10 to 8 |
| 15 | "Rankings and community numbers" | B | drawn by `HomeNavigationRow`: hairline, amber chevron, `.headline` |
| 16 | "Your Brew Shots", "All bags" | B | 16 pt wider on each side; `.headline` instead of rounded bold; the row family's 24 pt icon in a 28 pt slot instead of the 28 pt colour icon; least height 52 instead of 44 |

What stops being a button, and what stays one:
- Stay buttons (kind C, capsule): Add Brew, Brew Shot, "Allow" on the permission tile, "Try again", "Open Settings". The gear stays a round icon button.
- Stop looking like buttons: "Your Brew Shots", "All bags" and "More Artisans". They open screens, so they are navigation rows, and all rows look the same.
- Stop looking like wide buttons: the section heads and the "Cupmark" plate (no capsule ends any more). They never took taps and still do not.
- Nothing loses its tap, its destination or its identifier.

Optional point 7 (recommended, the lead may drop it without touching the rest): the two last rows get a head of their own, "Your collection" / "Deine Sammlung" (one new string in the catalogue, identifier `home-collection-header`), so that every row stands under a head and VoiceOver's heading rotor does not file "Your Brew Shots" and "All bags" under "Community". Without it the two rows stand as a block of their own, `blockGap` under the community row.

### Largest text and smallest phone

- Smallest phone (375 by 667, and 320 pt wide with Display Zoom): the column is 343 pt (288 pt). A tile of three is about 109 pt (91 pt). A row title that does not fit shrinks to 85 %, then takes a second line; the row grows, nothing is cut and nothing scrolls sideways except the strips.
- Accessibility text sizes (`dynamicTypeSize.isAccessibilitySize`), up to the largest:
  - A: the head stacks as today (trailing value under the title, no rule, up to two lines).
  - B: the title has no line limit and no shrinking; the icon stays at the left (capped at 44 pt), the chevron at the right, both centred on the row. The "Your week" figures stack (as today). The row with the globe becomes two rows of the column's width: "More Artisans", then the globe's row with its text ("Explore all", the string the globe already has as its label); identifiers unchanged.
  - C: pills stack (as today).
  - D: the tile row stacks to one tile per line at column width (as today); the community shelf stacks (as today); the nearby strip stays a strip with the tile width capped at 240 pt (as today).
- Reduce Transparency: plates opaque (as today). Nothing here adds motion.

## 3. Before and after

Before (375 pt wide; `|` is the screen's edge; the three widths are marked):

```
|  (Cupmark)                               (o)  |
| (  Weitere Artisan Röstereien     |   globe ) |   bar, system radius, no chevron
|                                               |
| ( Highlight des Tages  ------------------- )  |   head: widest, capsule ends
|   [ bag  ] [ bag  ] [ bag  ]                  |   tiles: 16 pt further in
|   [ name ] [ name ] [ name ]                  |
|                                               |
| ( Community  ----------------------------- )  |   head
|                                               |
| ( oo  Ranglisten und Community-          > )  |   system cell, grey chevron, 71 pt
| (     Zahlen                               )  |
|                                               |
|   [ cup  Deine Brew Shots              > ]    |   outlined, 16 pt further in, 44 pt
|                                               |
|   [ bean Alle Packungen                > ]    |   outlined, 16 pt further in, 44 pt
  ^ ^
  | +-- 32 pt: tiles and outlined rows
  +---- 16 pt: heads, bar, community row
```

After (one outer edge at 16 pt, one content line at 32 pt, one radius):

```
|  [Cupmark]                               (o)  |
|                                               |
|  [ Röstereien in deiner Nähe  -------  25 km ]|   A  head
|  [tile  ] [tile  ] [tile  ] [tile  ] [tile  ] |   D  strip: starts on the column,
|                                               |      runs to the screen's edge
|  [ o  Weitere Artisan Röstereien   >  | globe]|   B  row with a second target
|                                               |
|  [ Highlight des Tages  -------------------- ]|   A  head
|  [  bag    ]  [  bag    ]  [  bag    ]        |   D  tile row: spans the column
|  [  name   ]  [  name   ]  [  name   ]        |
|                                               |
|  [ Community  ------------------------------ ]|   A  head
|  [ o  Ranglisten und Community-Zahlen      > ]|   B  row
|                                               |
|  [ Deine Sammlung  ------------------------- ]|   A  head (optional point 7)
|  [ o  Deine Brew Shots                     > ]|   B  row
|  [ o  Alle Packungen                       > ]|   B  row
   ^ ^
   | +-- 32 pt: head text, row icons, card content
   +---- 16 pt: every outer edge
```

Above these, unchanged in kind: the shelf scene, then `( Add Brew )` as the one capsule (C), then the "Your week" head (A) with its navigation card (B).

## 4. Accessibility

- **Headings.** Every kind A element has the heading trait, and only those: "Cupmark", "Your week", "Roasters near you" (read with its radius, as today), "Coffee shops", "Highlight of the day", "Community", and "Your collection" if point 7 is built. Rows, tiles and pills are never headings. A head's accessibility frame is its plate (one element, `children: .combine` or `.ignore` with the label), so a UI test can compare its edges with the rows'.
- **Targets.** Navigation rows are at least 52 pt high and as wide as the column; the whole row is the target. The globe's slot is at least 44 by 44 pt. Pills at least 56 pt. Tiles at least 44 by 44 pt (`minimumTapTarget()`). The gear keeps its 44 pt target. Targets of two rows never touch: `itemGap` is between them.
- **Traits and labels.** A navigation row is a button whose label is its visible title (Voice Control: "Tap All bags"); the `.isLink` trait that `HomeLinkRowSection` adds today goes, so every row reads the same way ("All bags, button"). The count of a row with a value is its accessibility value. The chevron and the icon are hidden from VoiceOver. "Your week" keeps its one-sentence label and its hint. The globe keeps its own label. A tile keeps the label it has.
- **Order.** VoiceOver reads top to bottom in the order of ADR 0089: title, gear, notes, shelf, Add Brew, "Your week" head then card, nearby head then tiles in strip order, "More Artisans" then the globe, Highlight head then its tiles left to right, Community head, community tiles, the rankings row, the collection head, "Your Brew Shots", "All bags". No sort priorities are needed; the list's order is the reading order.
- **Not by colour alone.** A head and a row differ in shape cues (edge, rule, chevron, icon), not only in fill. Text stays on a plate or on `Surface`, never on the bare marble; the pairings are the ones `scripts/check-ios-colours.mjs` already checks (cream on the plate, `TextPrimary`, `TextSecondary` and `Accent` on `Surface`), so no new contrast work.
- **Dynamic Type.** See "Largest text and smallest phone". No text is cut at any size; nothing but a strip scrolls sideways.

## 5. How it is checked (M14-T40)

- Unit test `HomeColumnTests`: the tokens have the values above; the tile width function gives three tiles that fill the column exactly at 288, 343 and 398 pt.
- Former script test (removed on purpose in M19-T47, because it pinned the spelling of source text; the column is checked by `HomeColumnTests`, `HomeColumnUITests` and `HomeGapUITests`): in the title screen's files (`ShelfScreen.swift`, `Home/`, `NearbySection` and its strip, `ExploreSection.swift`, `NewTodaySection.swift`, `CommunityShelf.swift`, `TrialBannerSection.swift`), `marbleRow(horizontal:` is called only with `HomeColumn.inset` or `0`; `themeCard(cornerRadius:` and `marblePlate(cornerRadius:` only with `HomeColumn.cornerRadius` (the gear's circle is the one named exception); no `.cardRow()` or `.surfaceRow()` in the rows of the title screen.
- UI test (frames against `app.windows.firstMatch.frame`, 0.5 pt tolerance, English and one run in German on the small phone): every head (`home-your-week-header`, `nearby-roasters-header`, `home-new-today-header`, `home-community-header`), every row (`home-your-week`, the plate around `home-explore-near` and `home-explore-browse`, `home-explore-community`, `shelf-photo-gallery`, `shelf-all-bags`) and Add Brew alone have `minX` = window + 16 and `maxX` = window - 16; one-line rows are equally high and at least 44 pt; all heads are equally high; the first `home-new-today-card` starts and the last ends on the column; the first `nearby-tile` starts on the column at rest, and after a swipe a tile's frame reaches past the column to the screen's edge.
- The owner looks at it on the phone (a `human` issue with a checklist: edges line up, heads do not look like buttons, the three kinds of row look alike, strips run to the edge, largest text size once).

## Addendum 2026-12-13 (M14-T69): the Add Brew drawer

- Add Brew opens the form as a wooden drawer that slides up: the wood of ADR 0032 (addendum 2026-12-13) in a frame, a transparent band at the top of the screen (the title screen shows through), and the form's cards on it as before. It is not a title-screen element: the home screen, its pills and its order are unchanged, and no tap count changes.
- Pieces: `DrawerWoodBackground` (the sheet's presentation background), `drawerScreen()` (no list background, espresso bar), `BrewDrawerPresentation` (detent and background, only while the form is open). The text rules of the drawer are the note plates of ADR 0032's addendum.

## Addendum 2026-12-20 (M14-T89): the drawer is marble only

- The wooden frame is gone (owner request): the drawer's sheet background is `MarbleBackground` edge to edge, and the sheet has one `.large` detent, so it opens to the top of the screen with no band. `drawerScreen()` and `drawerBarButton()` are unchanged; the pieces of the 2026-12-13 addendum named `DrawerWoodBackground` and the 0.9 detent no longer exist. No tap count changes.
