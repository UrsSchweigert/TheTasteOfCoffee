# 0032 The coffee look: espresso accent, cream and dark-roast backgrounds, named colours

- Status: accepted
- Date: 2026-11-26
- Decided by: lead (ADR 0014), on the owner's reaction to the first TestFlight build ("a lot of black and white forms and buttons; it doesn't remind me of coffee yet") and the owner's "the taste looks good" to the proposal below. No cloud cost.

## Context

The app uses the default system look: grey grouped forms, a blue accent. The owner wants it to feel like coffee. The constraints that stay: Dynamic Type and VoiceOver on every control (docs/04, Non-functional), no third-party fonts or SDKs (invariant 7), and every colour reads in light and dark mode.

## Decision

1. **A warm palette, defined once as named colour sets** in `ios/Cupmark/Assets.xcassets`, each with a light and a dark (`appearances`) value. The sets are the only place a colour value is written. Screens use the names (through the generated symbols or one `Theme` file), never a literal.

   | Name | Light | Dark | Used for |
   | --- | --- | --- | --- |
   | `AccentColor` | `#6B4428` espresso | `#E0B27E` caramel | tint of buttons, links, selection, sliders, scores |
   | `OnAccent` | `#FFFBF4` | `#1B120D` | text and icons on a filled accent button |
   | `FormBackground` | `#F4EBDD` cream | `#1B120D` dark roast | behind forms (grouped) |
   | `ListBackground` | `#F7F0E6` | `#1E1510` | behind lists and plain screens |
   | `Surface` | `#FFFBF4` | `#2A1E17` | rows and cards on those backgrounds |
   | `TextPrimary` | `#2B1D14` | `#F3E9DC` | body and headings |
   | `TextSecondary` | `#5E4B3C` | `#BFAE9C` | captions, footers, hints |
   | `SwipeAction` | `#6B4428` | `#8A5A36` | background of a swipe action; the system draws its label in white |
   | `SwipeActionSecondary` | `#5E4B3C` | `#6B5645` | background of a second swipe action next to the first |
   | `SwipeActionDestructive` | `#B3261E` | `#B3382E` | background of a delete swipe action (a plain button, not a destructive role: the list must not animate the row out before the confirmation); added for M2-T57 |
   | `ErrorText` | `#A3261A` | `#FF9B8F` | error and failure text and its icon (the system red is 3.0 to 3.4:1 on cream); the destructive button role keeps the system red |
   | `AverageMarker` | `#005C66` | `#5FD0C8` | the marker of the user's average on a rating slider and its number (M2-T48): a teal diamond, distinct in hue and shape from the espresso thumb and track; drawn beside the track on the row, so its contrast is against the row, not the track |

2. **Contrast was calculated, not judged by eye** (WCAG 2.x relative luminance). Every text and tint pairing passes AA for normal text (4.5:1), with the margin shown:

   | Pairing | Light | Dark |
   | --- | --- | --- |
   | `AccentColor` on `FormBackground` | 7.16 | 9.52 |
   | `AccentColor` on `ListBackground` | 7.48 | 9.26 |
   | `AccentColor` on `Surface` | 8.20 | 8.36 |
   | `TextPrimary` on `FormBackground` | 13.79 | 15.37 |
   | `TextPrimary` on `ListBackground` | 14.40 | 14.96 |
   | `TextPrimary` on `Surface` | 15.80 | 13.50 |
   | `TextSecondary` on `FormBackground` | 6.98 | 8.56 |
   | `TextSecondary` on `ListBackground` | 7.29 | 8.33 |
   | `TextSecondary` on `Surface` | 7.99 | 7.52 |
   | `OnAccent` on `AccentColor` | 8.20 | 9.52 |
   | white on `SwipeAction` | 8.46 | 5.84 |
   | white on `SwipeActionSecondary` | 8.24 | 6.90 |
   | white on `SwipeActionDestructive` | 6.54 | 5.96 |
   | `ErrorText` on `FormBackground` | 6.24 | 9.08 |
   | `ErrorText` on `ListBackground` | 6.51 | 8.84 |
   | `ErrorText` on `Surface` | 7.14 | 7.97 |
   | `AverageMarker` on `FormBackground` | 6.53 | 9.96 |
   | `AverageMarker` on `ListBackground` | 6.82 | 9.70 |
   | `AverageMarker` on `Surface` | 7.48 | 8.75 |

   A unit test reads the colour set JSON and recomputes every pairing above, in both appearances, so a changed value that fails fails the build.
3. **Secondary text uses `TextSecondary`, not the system's `.secondary`.** The system secondary colour is a 60% alpha grey; on cream it falls close to the 4.5:1 line, which is what the accessibility audit kept reporting as "Contrast nearly passed". Footers, hints and captions use the named colour.
4. **Typography stays on system fonts.** Titles and large headings use the `.rounded` design and a heavier weight, which reads warmer, and nothing is bundled or downloaded, so Dynamic Type works unchanged.
5. **The app icon stays the placeholder bean** and is redrawn in a later task; it is not part of the look.
6. **A static check** (`scripts/`, run with the other script checks) fails on a colour literal (`Color(red:`, `Color(white:`, `UIColor(red:`, a hex string, a system colour used as a brand colour) in `ios/Cupmark` outside the `Theme` file, with a test that shows it failing.

## Consequences

- One edit to a colour set restyles the app; the contrast test says whether the edit is allowed.
- The macOS accessibility audits keep reporting only (M2-T33); this change should reduce their contrast findings, which is part of how it is judged. The owner judges the look on a device (M2-T34).
- `Color.secondary` and `.tint(.indigo)`-style literals are removed from screens as part of the task.

## Addendum 2026-12-09: one tint per icon family (M14-T41)

Decided by the lead (ADR 0014; no cloud cost), on the owner's feedback of 2026-12-09: "the iconography is not uniform in color/tint style etc." The audit and the full rules are `docs/design/icon-system.md`.

1. **Every icon belongs to one of seven families: row, inline, control, plate, hero, source and brand.** One view, `ThemeIcon`, draws it and gives it its tint and size. A call site never colours or sizes an icon itself.
2. **The tints by family:**
   - row and hero: `AccentColor` on `Surface`.
   - inline: the colour of its line of text.
   - control: the control's content colour.
   - plate: `Cream` on `Espresso`, including the gear, the header discs and the badges, which are no longer amber.
   - source: the cream roaster drum or the coffeeDB mark on an espresso tile.
   - brand: never recoloured.

   All of these are pairings already in this ADR or in `scripts/check-ios-colours.mjs`.
3. **Amber is no longer an icon colour.** It stays for the main action (the amber pill), the score (the rating beans, now a template in a new colour set `Amber`: light `#94560F`, dark `#E8942A`, 5.66 and 6.71 on `Surface`) and the app's own mark.
4. **The asset decides the rendering:**
   - `Icon*` sets are templates, with one drawing per concept and no colour copies.
   - `Brand*` sets keep their own colours: the app bean, and coffeeDB's mark, unchanged from the supplied file.
5. **One meaning per icon, one icon per meaning** (table in the design doc).
6. **The drawing style: our own set, redrawn (owner, 2026-12-09, option A of the design doc; not SF Symbols for system concepts).** Every `Icon*` drawing is redrawn on one grid: 24 pt artboard, 1.5 pt stroke, round caps and joins, one optical size, outline style. Each is one-colour SVG in its image set, with preserved vector data and the template intent (supported since iOS 13; the app's minimum is iOS 17). The PNGs go. The SF Symbols stay only where the design doc keeps them. The owner approves a contact sheet (`docs/design/icon-set-preview.html`) before any asset is replaced. Brand marks (`Brand*`: the app bean, coffeeDB's mark) are never redrawn. The delete icons keep the system red (owner, M2-T80) until the owner says otherwise.

## Amendment (owner, 2026-12-11, M14-T62): `Busy`, the one teal for loading or waiting

- A colour set `Busy` (`#008287`, the same in both appearances) is added to the palette. Its only meaning is **loading or
  waiting**: the ghost outline and shimmer of a bag whose look is still being made (`docs/design/bag-pop-in.md`).
- It is never decoration. A new use needs an owner decision, and a second accent is not added to the palette.
- Contrast: a non-text graphic, 3:1 lower bound (WCAG 1.4.11), checked on espresso and on cream in both appearances
  (`scripts/check-ios-colours.mjs`, `busyGraphics`; `ThemeColourTests`). It is not checked on kraft (about 1.7:1): a
  light teal cannot reach 3:1 on espresso and on cream at once, so the ghost is drawn over a dark fill.
- Other spinners and loading indicators keep their colours for now; moving them to `Busy` is a follow-up.

## Addendum 2026-12-13 (M14-T69): the brew drawer, dark roast wood

- The Add Brew form is a wooden drawer that slides up (`Theme/ThemeDrawer.swift`). Its background is the dark roast wood `DrawerWood` (Assets `DrawerWood.imageset`, 1024x1024, a seamless oak tile made with fal.ai `fal-ai/flux/dev`: three candidates at 0.03 USD each at the list price, about 0.09 USD in all; the chosen one is cross-faded at its edges so that it tiles without a seam), in a frame of the same wood darkened with `Theme.espresso` (`Theme.Drawer.frameShade`), with a cream hairline where the panel meets the frame.
- The sheet's detent is 90 % of the screen; the band above it is transparent and the title screen shows through it. Reduce Transparency changes nothing in the drawer: its picture and plates are opaque, as before.
- Text on the wood sits on the espresso note plate of `marblePlate` (Espresso at `marblePlateOpacity` over the wood). Cream on it, at the wood's lightest pixel, and cream on the bare wood are both checked at 4.5:1 or more in both appearances (`scripts/check-ios-colours.mjs`, `IMAGES.drawerWood` and the two pairings in `imagePairings`). The drawer's navigation bar is solid espresso with light text.
- The rating after the save keeps its sheet; the number and countdown sheets on top keep the marble. No colour or art name outside `Theme`.

### Note 2026-12-13 (M14-T79): the dark wood was replaced by a light wood at the owner's request

The owner found the dark roast wood of the drawer too dark ("let's try a light wood"). `DrawerWood` is now a light birch plank tile, chosen by the owner (fal.ai `fal-ai/flux/dev`, three candidates, birch, maple and ash, about 0.09 USD; maple and ash were the alternatives; one plank is cut out, repeated three times and joined sideways so the plank joints repeat evenly; `scripts/art/README.md`). Everything above about the dark wood is superseded where it names the wood's colour. The cream text still sits on the espresso note plate (cream on that plate over the lightest pixel is 6.37:1), the bare wood carries no text and is checked with espresso text on its darkest pixel (5.27:1 at the plank joint, the darkest pixel), both appearances; the frame is still the wood darkened with `Theme.espresso`, and the hairline between panel and frame is now espresso at low strength instead of cream, since a cream line does not show on light wood. The drawer's navigation bar stays solid espresso.

## Addendum 2026-12-20 (M14-T89): the brew drawer is marble only, and opens to the top

- Owner request: "remove the wood from the add brew drawer. just marble in the back and open all the way to the top of the screen."
- The drawer's sheet background is the title screen's dark marble (`MarbleBackground`, flat espresso with Reduce Transparency), edge to edge: no wooden frame, no hairline. The sheet has one `.large` detent, so there is no 0.9 detent and no transparent band at the top; the corner radius is the system's.
- Removed: `DrawerWoodBackground`, `Theme.Drawer`, `Theme.Art.drawerWood`, the `DrawerWood` asset, `scripts/art/drawer/make-drawer-wood.sh` and the wood's pairings in `scripts/check-ios-colours.mjs`. The marble pairings (cream on the espresso note plate over the darkest and lightest marble pixel, and the opaque plate with Reduce Transparency) stay. `drawerScreen()` and `drawerBarButton()` stay. The notes of 2026-12-13 about the wood are history.
