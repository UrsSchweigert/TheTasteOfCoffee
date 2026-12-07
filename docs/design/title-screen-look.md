# The mockup look: tokens and per-screen notes (M2-T55, M2-T59, M2-T56)

Reference: `title-screen-mockup.webp` (the owner's German mockup of the title screen). It shows the
mood and the structure, not pixels. This note extends the coffee look of ADR 0032 (named colour
sets, system fonts) and is the list M2-T56 works from. M2-T59 reworked the title screen after the
owner's device test (the art of M2-T58, the layout below). Everything is in
`ios/Cupmark/Theme/Theme.swift` and the asset catalogue; screens use the names, never a literal.

## Appearance rule (M2-T72, ADR 0040)

The app is always dark. The light values of the named colour sets are fallback only: they are not shown, but they stay in the catalogue and in the contrast checks, so a later light mode needs no art or contrast work. Do not design a light variant of a screen.

## Art

Generated from the owner's mockup and finished by script (`scripts/art/README.md`); rights and the open licence check in `art/title-screen/README.md`; preview `title-screen-art-preview.png` (it still shows the amber pill before M2-T59 flattened it). Nineteen image sets, about 706 KB, no text in any picture; names in `Theme.Art` (`ThemeArt.swift`). M2-T59 put them on the title screen and removed the first-round `Marble` (a cream marble multiplied to brown at run time) and `Crema` (a texture under pills and the bottom bar) sets.

| Token | Image set | Pixels | Use |
| --- | --- | --- | --- |
| Marble B | `TitleMarble` | 860x1864 JPEG | page background of the title screen, dark already: no runtime tint, no scrim; both appearances |
| Shelf back / front | `TitleShelfBack`, `TitleShelfFront` | 1200x60, 1200x50 | the board, in two layers |
| Bags | `TitleBagKraft`, `TitleBagBlack`, `TitleBagCream` | 250x340 each | the label area is plain: the app draws the name |
| Bag shadow | `TitleBagShadow` | 340x70 | under each bag |
| Pills | `TitlePillDark` (mid), `TitlePillAmber` | 700x180 | cream text on the dark pill, dark espresso text on the amber pill; the amber one is flattened (below) |
| Icons | `IconSettings`, `IconStatistics`, `IconStatisticsCream`, `IconScan`, `IconScanDark`, `IconBeanAmber`, `IconBeanCream`, `IconGallery`, `IconCupShot`, `IconAddBrew`, and the 21 function icons of M2-T80 (`IconShare`, `IconSignOut`, `IconDeleteAccount`, `IconWarning`, `IconLock`, `IconGroup`, `IconPlay`, `IconStop`, `IconReset`, `IconList`, `IconStar`, `IconStarFill`, `IconBookmarkFill`, `IconTrash`, `IconCloudIssue`, `IconCloudSlash`, `IconClock`, `IconSeal`, `IconHourglass`, `IconHand`, `IconClear`) | 256x256 | replace the SF Symbols (chevrons and the few functional symbols stay system symbols, see "Icons that stay system symbols (M2-T80)" below). Used: gear (`IconSettings`), Statistics row of Settings (`IconStatistics`, drawn as a template in `AccentColor`), scan tile (`IconScanDark` on the light card, `IconScan` on the dark one), "Dein Regal" header (`IconBeanAmber`), gallery link (`IconCupShot` since M2-T86; `IconGallery` stays in the viewer's header disc and the empty gallery card), pills (`IconCupShot`, `IconAddBrew`, as templates in the pill's text colour). `IconStatisticsCream` and `IconBeanCream` are not used yet. |

## Layers and layout of the title screen (M2-T59)

Everything is a row of one `List` on the marble; nothing floats over it. Top to bottom:

1. **No navigation bar on the title screen (M2-T60).** No "Cupmark" title and no bar at all (`.toolbar(.hidden, for: .navigationBar)`), so a drawn title is impossible by construction; the marble shows through. The name (the bean mark and "Cupmark", one VoiceOver heading, `shelf-title`; invisible before M2-T123) and the gear are a reserved row of at least 44 pt in the top safe-area inset (`safeAreaInset(edge: .top, spacing: 0)`; M2-T64 tried an overlay and dropped it: it covered the third bag and the swipe area); the navigation title remains only as the back button label of pushed screens. The gear (`IconSettings`, `shelf-settings`, 26 pt picture on a 40 pt circular espresso plate with a cream hairline, in a 44 pt target) is at the top right of that row, inside the safe area; the picture takes no touches; the title is clear and not hit-testable. There is no icon at the top left and no bottom bar.
2. **Shelf scene**, at most 20 % of the screen's height. Layers, bottom to top: shelf back, the tiles each with its shadow, shelf front. Standing line (pixels at 1200 px wide, scaled by `scale = min(rowWidth / 1200, 0.20 * screenHeight / 497.3)`): back at y 0 (60 high), front at y 50 (50 high, 10 px overlap), bag base at y 56 (0.933 of the back layer), shadow centred on the bag with its top at y 19, first tile 60 px from the end and the last 60 px from the other end (M2-T107; M2-T100 had 55 on the left; was 110), tile gap 40 px, three tiles per page, each 333.3x453.3 px (the 250x340 bag art drawn a third larger; the shadow as wide as the tile, as high as before), the scan tile with a bag's footprint (it was 88 % as high), standing on the same line; the scene is 497.3 px high (tile height + 44; it was 384). About 150 pt high (18 %) on a 361 pt row of a 393 by 852 pt phone, 133 pt (20 %) on a 375 by 667 pt iPhone SE, where the height limit decides and the scene is a little narrower than the row; on a wide or low screen the height limit decides. Under the shelf: previous arrow, page dots (cream on an espresso plate), next arrow.
3. **Pills** side by side (stacked at accessibility sizes): Brew Shot on `TitlePillDark`, Add Brew on `TitlePillAmber`; icon left, text right next to it, as one centred group; two lines, then scaled down to 60 %; at least 56 pt high.
4. Notes: why Brew Shot is dimmed ("Add a brew first (within the last 20 minutes)", `home-cup-shot-note`), the photo's result, the denied-access note. There is no brew menu: **Brew Shot opens the camera first.** Only brews brewed in the last 20 minutes are candidates (exactly 20 minutes counts, a brew in the future does not). After "Use Photo" one candidate gets the photo at once; several candidates show a confirmation dialog ("Which brew is the photo of?", one button per brew, newest first, labelled time and the gallery's label, Cancel) and Cancel saves nothing. The 6-photo limit, metadata stripping and device-only store of M2-T42b are unchanged.
4a. **Explore section (M7-T85, ADR 0070 point 2)**, between the nearby strips and "Deine Packungen": a `ThemeSectionHeader` "Entdecken" / "Explore" (`.title3`, on the espresso plate like the other title-screen headers, `home-explore-header`), then card rows (`cardRow()`, `ThemeRowIcon`, at least 44 pt): one row for the free lookup (M7-T97) with two buttons side by side, "Roasters near me" (`home-explore-near`, icon and text as before, about 80% of the width, once its screen exists, M7-T88) and a globe button "Explore all" (`home-explore-browse`, SF Symbol `globe` in the accent colour, about 20%, at least 44 x 44 pt, a thin divider on its leading edge, VoiceOver "Explore all, browse roasters by country"), then "Rankings and community numbers" (`home-explore-community`, a navigation link with its chevron). The two parts are plain buttons that push their routes on the root path, so the row has no chevron of its own; at the largest Dynamic Type sizes the near-me text wraps and the globe keeps its 44 pt. The lookup row shows only while `GET /roaster_countries` answered `ok` with a country; the community row is always there. No new colour pairing: the header and rows reuse the existing plate and card pairings.
5. **"Deine Packungen"** header (plate with the bean icon and a chevron; M2-T82: a 44 pt button that shows or hides the cards, collapsed at every launch, value "Expanded"/"Collapsed", `shelf-bags-header`) and, when open, one card per bag (today's content and navigation, swipe actions kept). The empty and error notes are always shown.
6. **Photo section**: header "Deine Brew Shots" (M2-T82 "Deine Tassen", renamed by M2-T86; was "Letzte Fotos") with the "Galerie" link (`IconCupShot`, M2-T86), then the last photos as cards with a caption (method and day) under the thumbnail, or a note while there is none. **M2-T90: at most two rows.** The tiles are a grid (it was one horizontal strip of at most four), with as many columns as fit the row's width at the tile's scaled side (`HomeRecentPhotosLayout`: 4 columns, 8 tiles, on a 393 pt phone at the default size; fewer at larger sizes, more on an iPad); at accessibility sizes one row per photo, at most two. More photos are only in the gallery (the header's link). **The Finished group is a subsection of "Your bags"** (M2-T173; M2-T90 had it as the last section under the cup shots, M2-T68 between the bags and the cup shots).

German wording is the mockup's: "Packung scannen", "Deine Packungen", "Kein Röstdatum", "Zubereitungen", "Statistik", "Einstellungen"; new: "Deine Brew Shots", "Galerie". Statistics is a row of Settings.

Standing rules held: identifiers and routes (`shelf-scan`, `home-bag-tile`, `home-carousel-*`, `home-add-brew`, `home-cup-shot`, `home-cup-shot-note`, `home-recent-photo`, `shelf-entry-row`, `shelf-settings`, `shelf-statistics`, `shelf-photo-gallery`, `shelf-entry-brew`, `shelf-entry-repeat`, `shelf-sync-issues`, `shelf-pending-beans`; `StatisticsRoute` and `SettingsRoute`), 44 pt targets, Dynamic Type up to the accessibility sizes, VoiceOver order top to bottom, Reduce Motion, Reduce Transparency, nothing typed.

## Finished bags and the bag choice (M2-T68, M2-T70)

- The shelf scene shows only bags that are not finished, after the scan tile; with none, the scan tile stands alone (no arrows, no dots). Add Brew is for the selected current bag; when the selected bag is finished the selection moves to the bag now at its place, else the last bag, else the scan tile.
- "Deine Packungen": current bags as before; then (M2-T173, owner 2026-12-07: a subsection of "Your bags", right under the last current bag and above the photo section; it shows only while "Your bags" is open and a bag is finished) a sub-header "Aufgebraucht" / "Finished" with the count (`FinishedSubheader`, `shelf-finished-header`) and the finished bags as cards. The sub-header is lighter than the section headers: no marble plate, a `Surface` card row, indented 16 pt, a small chevron in `Accent`, the title in `TextPrimary` (rounded headline) and the count in `TextSecondary`, all ADR 0032 pairings on `Surface` (no new pairing). It is one button of at least 44 pt, collapsed by default; VoiceOver reads "Finished, 2", the header trait, and the value "Expanded" or "Collapsed". The finished cards are dimmed by `TextSecondary` on `Surface` (7.99 light, 7.52 dark: an ADR 0032 pairing, pinned for this group in `scripts/check-ios-colours.mjs`), not by opacity; the score, the chevron and the navigation are the same. Swipe action "Mark as finished" / "Put back on the shelf" on the trailing edge (`SwipeActionSecondary`, white label 8.24 light and 6.9 dark, already pinned); the switch "Finished" on the bag screen.
- Add Brew's bag row is a `Surface` form row (bean summary and the word "Change" in `Accent`, both ADR 0032 pairings); the bag choice is a list of `Surface` cards with the bag picture (decorative, no touches), the name in `TextPrimary` and the score in `Accent`. New identifiers: `shelf-finished-row`, `shelf-entry-finish`, `shelf-entry-put-back` (swipe buttons), `shelf-entry-finished`, `brew-bag-choice` (`brew-bean` stays and is now a link while another bag exists). No new colour pairing.

## Bag order and the default bag (M2-T78, ADR 0041)

- The scene shows the current bags in the user's order; the first one is the default for Add Brew (used while the scan tile is selected, as at every launch). It carries a small mark: a cream star (the art icon `IconStarFill`, 12 pt, M2-T80) on a 20 pt round marble plate (`marblePlate(cornerRadius: 10)`, the 0.75 espresso plate) at the bag's top trailing corner, over the bag picture; decorative and without touches, and the tile's VoiceOver hint says "The default bag for Add Brew. Opens this bag." Contrast: cream on that plate over the lightest bag-art pixel (the cream bag's, [251, 244, 218]) is 6.2:1, over the kraft bag 7.2:1, over the lightest marble pixel 8.7:1; pinned in `scripts/check-ios-colours.mjs` (`bagArt`) and `ThemeColourTests`. No new art.
- The reliable path is the bag screen: a stored, current bag with another current bag on the shelf has a section "Order on the shelf" / "Reihenfolge im Regal" (the `ThemeBeanFormHeader` plate) after the bag details, with two `Surface` card-row buttons "Move up" and "Move down" (`shelf-entry-move-up`, `shelf-entry-move-down`; label in `TextPrimary`, arrow in `Accent`, no blue; a button that cannot move, the first bag up or the last one down, is disabled and drawn in `TextSecondary`, both ADR 0032 pairings on `Surface`, no opacity). They write at once through the same move as the scene (`ShelfModel.moveBag`, `ShelfOrder.place` for the enabled rule); the VoiceOver hint says Add Brew opens with the first bag. Drag and drop below is an extra, to be verified on a device.
- Reordering on the bag tiles: a long press lifts a bag and dropping it on another bag puts it at that bag's place (drag and drop); "Move up" / "Move down" ("Nach vorne" / "Nach hinten") are the tile's accessibility actions (VoiceOver, Full Keyboard Access), so no move needs a drag. There is no long-press context menu: three macOS runs showed it unreliable next to the drag gesture (a stuck overlay, the other bag's menu, no menu), so it was dropped. The shelf list ("Dein Regal") keeps its order. Identifiers unchanged (`home-bag-tile`). (Superseded by M2-T85: no drag, a long press makes the bag the default.)
- M2-T85 (owner, 2026-11-30): the drag is gone. A long press (0.5 s) on a bag tile makes it the default (the star) and moves it first; "Move up", "Move down" and "Make default bag" are accessibility actions. The carousel no longer swipes and has no scroll view: the tiles are a row clipped to the scene and moved by an offset, one page at a time, by the arrows, VoiceOver users page with the arrows, the adjustable page dots and the tiles' actions. The arrows and the dots work in pages: a page is three tiles at every width since M2-T107 (`HomeSceneLayout.tilesPerPage`, the scan tile counts as one; it was as many as fit, four), one dot per page, an arrow moves one page (to its first tile); with one page neither arrows nor dots are shown; "Shelf pages, 1 of 2" counts pages. The list rows' swipe actions are unchanged. The carousel is a row of tiles clipped to the scene and moved by whole pages (no scroll view); tiles of another page are hidden from VoiceOver (M2-T107: and not built (a clear placeholder keeps its place), so none peeks in at the shelf's edge; the tiles are a third larger than the art's own size, three tiles with 60 px end insets and 40 px gaps fill the 1200 px shelf, the scan tile has a bag's footprint).
- The drag payload is the bag's local id as plain text (`.draggable(String)`); the drop refuses anything that is not the id of a current bag, so text dragged in from another app changes nothing. A custom `Transferable` type would need an exported type declaration in the app's Info.plist, which could not be checked on Linux; restricting the payload to the app (`NSItemProvider` with `.ownProcess` visibility) is left for the device check. (Superseded by M2-T85: no drag, a long press makes the bag the default.)
- Device check of M2-T85 (superseded by M2-T123): a long press on a tile makes it first with the star; a tap opens the bag; the arrows page the carousel (a swipe on it does nothing); a long press held long and released does not open the bag.
- M2-T123 (owner, 2026-12-03; ADR 0041): a horizontal swipe on the scene pages again, the long press is gone, and a tap on a bag opens a small popover at the tile ("Set as primary", "More"; the first bag only "More"). The top row shows the amber bean mark (`IconBeanAmber`) and "Cupmark" in cream on an espresso plate (`marblePlate`) at the left, the gear at the right; this replaces the invisible heading of M2-T60. Device check: swipe both ways, scroll the list starting on a bag, the menu at the tile, VoiceOver.

## Space above the scene (M2-T64)

Owner, after M2-T60: "pull everything up by a bit, there is now too much empty space on top". Read from the code (nothing runs on Linux; the list's first-section gap G is a system value and is **not measured yet**), 393 by 852 pt phone (iPhone 16):

| What | Before | After |
| --- | --- | --- |
| Safe area top (status bar and Dynamic Island) | 59 | 59 |
| Gear row (`safeAreaInset`, reserved, 44 pt target) | 44 | 44 (kept: nothing may be under the gear) |
| The list's own first-section top gap G (system) | G | 0 expected (`.contentMargins(.top, 0, for: .scrollContent)`, an independent review puts it at about 75-80 % on iOS 17/18 and 90 % on iOS 26; with the style set explicitly to `.insetGrouped`) |
| Scene row's top inset (`marbleRow` default) | 6 | 0 (`HomeSceneLayout.carouselTopInset`) |
| **Top of the scene** | **109 + G** | **103 if G is gone, else 103 + G** |

The first version drew the gear as an overlay and saved the 44 pt row; the review found it covered the third bag's corner and the swipe area of the carousel (on a 361 pt row the third bag ends at 361 and the gear spans 317 to 361), so the gear row is reserved again and the saving is G + 6, not 50. G is to be measured by the macOS run: the UI test `testTheGearOpensSettings...` prints the gap between the gear's bottom and the scan tile's top and both frames in its failure message (the UI test computes G from the bag tile's top and fails above 4 pt, printing G, both frames and the iOS version on every run.. If G stays, the fallback is `.environment(\.defaultMinListHeaderHeight, 0)` (it may also close the gaps between the cards) or a plain list style with explicit insets. No negative offsets, no overlap: the gear is under the status bar and above the list, so no tile, arrow or swipe can reach it.

## Tokens

Colour sets added in M2-T59 (opaque, the same value in light and dark): `Cream` (`#F3E3C8`) and `Espresso` (`#2A1810`), read as `Theme.cream` and `Theme.espresso`. `MarbleTint` and `MarbleScrim` are gone. Everything else reuses ADR 0032 sets.

| Token | Definition | Notes |
| --- | --- | --- |
| Marble background (`marbleBackground()`) | `TitleMarble` as it is, scaled to fill; with Reduce Transparency flat `Espresso` | decorative, no hit-testing |
| Marble plate (`marblePlate()`) | `Espresso` at `marblePlateOpacity` (0.75), rounded; opaque with Reduce Transparency | behind cream text that sits over the marble: section headers, page dots |
| Gear (M2-T60) | `IconSettings` 26 pt on a 40 pt circle: `marblePlate(cornerRadius: 20)` (`Espresso` at 0.75, opaque with Reduce Transparency) and a cream hairline at 35 %, 44 pt target, in the top inset row | cream glyph on the plate: 8.7:1 worst pixel, 14.0 on the darkest. The circle's edge against the bare marble is only 1.1:1 (darkest veins) to 4.0:1 (lightest), so the circle is not what identifies the control: the gear glyph is, and its contrast is the measured one (`scripts/check-ios-colours.mjs`, "Cream gear on its marble plate") |
| Title pill (`.titlePill(.dark / .amber)`, `TitlePillLabel`) | pill art scaled by its straight middle and clipped to a `Capsule`, hairline of cream at 35 %, at least 56 pt, `Cream` text on dark, `Espresso` on amber | art not stretched with cap insets (below) |
| Card (`themeCard()`, `cardRow()`) | `Surface`, 20 pt corners, accent hairline at 35 %; a list card is a section of its own so the system rounds it and keeps a gap | unchanged |
| Section header (`ThemeSectionHeader`) | title in the rounded heading font (`Theme.titleFont(.title2)`) in `Cream`, a 1 pt rule, a trailing view (bean icon, gallery link), on a marble plate; one line at normal sizes only where `singleLine` is set (opt-in: the collapsible headers and the photos header; other headers wrap to two lines; `.title3` on screens with `bagTypeHierarchy()` (M2-T155); `lineLimit(1)`, `minimumScaleFactor(0.7)`, `layoutPriority(1)`: the rule gives way first), the finished header in `.title3` (M2-T86); stacked without the rule, up to two lines, at accessibility sizes | |
| Bag tile | bag art with the name in `Espresso` on the label area (fractions of the bag in `Theme.Art.Scene`), M2-T90: the name is 12 pt (it was 10) scaled with Dynamic Type relative to `caption2`, capped at 16 pt (it was 14) (`HomeSceneLayout.bagNameSize`), same colour, so the 9.9:1 pairing is unchanged, `lineLimit(4)`, `minimumScaleFactor(0.6)` (M2-T90, was 0.7: four lines of 16 pt x 0.6 fit the label) | M2-T65: with a score the name takes 2 lines at 0.6 and the score (one decimal in the locale's format, 11 pt bold rounded, `Espresso`, the number of the card's 'Overall x') is a line of its own at the bottom of the same label frame, not scaled; no score and no placeholder for a bag without rated brews. The label is about 39.7 by 46.9 pt on a 393 pt phone (361 pt row), so the name is small there; it is also in the VoiceOver label ('Name, Overall 6.9', `HomeBagScore`). Contrast: the same `Espresso` on the label as the name, 9.9:1 (`check-ios-colours.mjs`, 'Espresso bag score on a bag label') |
| Scan tile | `Surface` card, `TextPrimary` label centred under a small icon (at most 40 % of the tile's width) | |
| Arrows | 44 pt `Surface` circles with an accent hairline drawn inside the frame (`strokeBorder`), 16 pt from the ends of the row (`HomeSceneLayout.controlsInset`) | The row takes its width from a `GeometryReader`, never from its own content. Cause of the clipped outline (M2-T60, inferred, device-confirmed pending): the first version measured a `VStack.frame(maxWidth: .infinity)`; before the first measurement the scene was drawn at the screen's width, a flexible frame grows to a wider child, so the measured width was the screen's, the row (narrower by the list's margins) was wider than its list cell and the cell clipped both ends, cutting the arrows. `HomeSceneLayoutTests` checks the arrow frames, outline included, lie inside the row at 320 to 834 pt |
| Message card (`ThemeMessageCard`, M2-T56a) | a full-screen state on the marble: symbol (`Accent`), title (rounded `title2`, `TextPrimary`), message (`TextSecondary`) and the buttons, as one `themeCard()` at most 520 pt wide, padded 20 pt; scrolls (`FitsOrScrolls`) at large text | the card, not the marble, carries the text |
| Marble screen (`marbleScreen()`) | `marbleBackground()` and a solid `ListBackground` navigation bar | title and back button never sit on the veins; the bar keeps the system's tint |
| Bean glyph header (`ThemeBeanBadge`) | `IconBeanAmber` 56 pt (at most 96 pt) on a `marblePlate(28)` | decorative; sign in, onboarding and the deletion progress screen only (M2-T81) |
| Pill label (`ThemePillLabel`) | `TitlePillLabel` with an optional icon and an optional spinner (`showsProgress`), the same two-line, 60 % rule | amber for the main action of a screen, dark for the others |
| Form header (`ThemeFormHeader`) | `ThemeSectionHeader` with `textCase(nil)`, in a `Section` header of a form or list that stays plain | cream on the plate over the plain background (contrast below) |
| Card panel (`themeCardPanel()`) | `themeCard()` with 20 pt padding | a step of onboarding, the sign-in |
| Chip (`themeChip(isSelected:)`, `ThemeChipButton`, `ThemeChipFlow`) | `Surface` capsule, accent hairline at 35 % (2 pt, full accent and a check mark when chosen, plus the selected trait), at least 44 pt high, `TextPrimary` text wrapping to two lines then scaling to 70 % (`chipLineLimit`, `chipMinimumScaleFactor`, the pill rule); `ThemeChipFlow` lays chips in rows and wraps, a chip never wider than its row (`ThemeChipFlowRows`, pure and unit-tested) | M2-T56b: the method switcher of the bag screen; M2-T56c: the gallery's filters (two menus and "Clear") |
| Bean form header (`ThemeBeanFormHeader`, M2-T56b) | `ThemeFormHeader`'s style with the amber bean glyph at the end (28 pt, grows with the text up to 44 pt) on a disc of opaque `Espresso` of its own; decorative, no touches | was the brew form's section headers; the brew form has no headers since M2-T119. The disc, not the translucent plate: amber on the plate over cream is only 3.2:1 |
| Pill row (`themePillRow()`) | a form row with no background and no separator, holding one title pill | Save of the brew form |
| Text on the marble | cream on a plate or the bar only; never on the bare marble (its veins reach 2.3:1 with cream). `TextSecondary` and accent text only on `Surface` | |

Reduce Transparency: the marble becomes flat `Espresso` and the plates opaque. Reduce Motion: carousel arrows and the adjustable action change the page without animation. Dynamic Type: pills stack and headers stack at accessibility sizes, labels wrap and scale down, the photo grid becomes a vertical list of at most two photos, the scene itself keeps its size (it is limited to a fifth of the screen); the scan icon scales up to 40 % of the tile. Targets: 44 pt or more everywhere.

## Contrast

Text sits on pictures, so the check uses the most extreme pixel of each (measured over the committed files by `scripts/art/measure.py`, one step on the conservative side) and the opacity `Theme.swift` declares; `scripts/check-ios-colours.mjs` and `ThemeColourTests` recompute it, so a changed image or opacity must be measured again.

| Pairing (worst pixel) | Ratio (both appearances) |
| --- | --- |
| `Cream` on the marble plate (`Espresso` at 0.75 over the lightest marble pixel) | 8.7 |
| `Cream` on `TitlePillDark` (text zone) | 10.5 |
| `Espresso` on `TitlePillAmber` (every opaque pixel, after flattening) | 5.2 |
| `Espresso` on a bag label (the three label areas) | 9.9 |
| `Cream` gear on its plate over the marble (M2-T60, same plate as the header) | 8.7 lightest marble pixel, 14.0 darkest |
| `Cream` on `Espresso` (opaque plate) | 13.5 |
| `Cream` on the header plate over `FormBackground` (`Espresso` at 0.75) | 6.4 light, 13.8 dark |
| `Cream` on the header plate over `ListBackground` | 6.3 light, 13.7 dark |
| `Cream` on the header plate over `Surface` | 6.0 light, 13.3 dark |
| Amber bean glyph (`IconBeanAmber`, one flat colour `#E8942A`) on its opaque `Espresso` disc (M2-T56b) | 7.0 (both appearances; on the translucent plate over cream it would be 3.2, so the disc is opaque) |

The amber pill as generated was 2.4:1 with `Espresso` on its darkest edge pixel (3.3:1 in the text zone), which fails 4.5:1. `scripts/art/flatten_amber.py` blends each pixel 50 % towards a lighter amber (`#FABE5A`), keeping the alpha, and the flattened PNG is the catalogue image: still an amber pill with a softer shading. M2-T56b adds one pairing (the amber bean glyph, above); everything else on the bag screen, brew form, rating screen and brew list is text on `Surface` or the plain backgrounds, which ADR 0032 already checks: chip text and card text `TextPrimary` on `Surface` (15.8 light, 13.5 dark), the days since roast, the overall score and the score header number `Accent` on `Surface` (8.2, 8.4), the chosen chip's edge and check mark `Accent` on `Surface` (8.2, 8.4; the chip sits in a `Surface` row), secondary text `TextSecondary` on `Surface` (8.0, 7.5), the section headers cream on the plate over `FormBackground` (6.4, 13.8), the Save pill the amber pill (5.2), the slider marker `AverageMarker` on `Surface` (7.5, 8.8, unchanged). All other pairings are those of ADR 0032 (`Surface` cards). M2-T56a adds no other pairing: the text of a message card and of the sign-in and onboarding cards is `TextPrimary`, `TextSecondary`, `Accent` and `ErrorText` on `Surface` (15.8, 8.0, 8.2 and 7.1 light; 13.5, 7.5, 8.4 and 8.0 dark), the labels of the pills are the pairings above, the step counter of onboarding is cream on the marble plate (8.7), and the bars of the screens are solid `ListBackground` with the system's title and the accent.

M2-T56c adds no colour pairing. Every text on its screens is one of the pairings above, on `Surface` (cards, chips) or on the header plate: chip, card and viewer text `TextPrimary` (15.8 light, 13.5 dark), secondary text and the filter name in a chip `TextSecondary` (8.0, 7.5), the gallery count, the chip's chevron and the statistics numbers `Accent` (8.2, 8.4), the sync issue and pending bean error notes `ErrorText` (7.1, 8.0), the headers cream on the plate over `ListBackground` (6.3, 13.7) and `Surface` (6.0, 13.3), the pills' labels the pill pairings (10.5 on the dark pill, 5.2 on the amber one). Nothing is text on the bare marble: the gallery's count and notes are cards and its states `ThemeMessageCard`s, so the marble's 2.3:1 with cream never applies. Chip edges are not text; the chip's identity is its words and the check mark or thicker edge, not the edge's contrast. `scripts/check-ios-colours.mjs` and `ThemeColourTests` were rerun (the counts of their pairings are unchanged: 20 colour pairings, 34 image pairings).

Notes for the owner's device check (M2-T56c): headers use `ThemeFormHeader` except the method name above a starting point's numbers, which is a vocabulary label (plain secondary text, not a key). The sync issues' "Discard" is a dark pill, so the red cue is gone (the destructive role and the confirmation stay). Card rows have no separators, so the rows of recipes, the statistics weeks and notes and the settings account section run together. The gallery tiles' shadow will hardly show on the dark marble. The gallery filter chip's value (a bag's text and date) is user data: it wraps without a line limit, and the name sits above it at accessibility sizes.

## Pills: drawing

`TitlePillDark` and `TitlePillAmber` are 700x180 px with round ends of 90 px and carry no slicing information. They are **not** drawn with `resizable(capInsets:)`: at a 56 pt height the art is about three times too tall, so 90 pt end caps would stretch the round ends three times too wide. `TitlePillArt` scales the straight middle (pixels 90 to 610, 520 wide) by one factor, `max(width / 520, height / 180)`, centres it behind the label and clips it with a `Capsule`, so the ends are the clip's own, nothing distorts at any size and no transparent corner of the art shows. The image is larger than the button, so it is `Image(decorative:)` with `.allowsHitTesting(false)` and the button has an explicit `.contentShape(Capsule())`.

## Every screen and what changes (M2-T56)

**Since M2-T79 (ADR 0042) the marble is behind every screen** (`marbleScreen()`; the old rule "forms and
long lists stay plain" is superseded, and `formBackground()`, `listBackground()` and `screenBackground()`
are gone). Forms and long lists keep `Surface` rows (`surfaceRow()`/`cardRow()`), so their text sits on a
card, never on the veins; the text of a section header or footer is cream on a plate (`ThemeFormHeader`,
`sectionNotePlate()`); the navigation bar is solid `ListBackground`. Rows in the table below that say
"stays plain" or "on `listBackground()`" now mean "on the marble". Since M2-T59 the
building blocks are: `marbleBackground()` (dark marble, no tint), cream text only on `marblePlate()`
or a solid `Espresso` bar (never on the bare marble), `.titlePill(.dark / .amber)` with
`TitlePillLabel` for pill buttons (the old `cremaPill` is gone), `ThemeSectionHeader(title:) { trailing }`
for headers (the bean glyph is now the `IconBeanAmber` picture), `themeCard()`/`cardRow()` for cards,
and the art icons instead of SF Symbols where the set has one. Pictures are `Image(decorative:)` with
`.allowsHitTesting(false)`; a button around one has an explicit `.contentShape`.

| Screen | Source | Change |
| --- | --- | --- |
| Not configured, vocabulary error | `Configuration/`, `RootView` | marble behind the message, card for the text (M2-T56a) |
| Sign in, sign in again | `Auth/` | marble, pill for the main action (Apple's own button unchanged) |
| Onboarding and consent | `Onboarding/` | marble header with bean glyph, card per step, pill "continue" |
| Scanner | `Scanner/` | camera stays full screen; fallback and denied-access states on marble with cards and pills |
| Lookup, confirm, bean detail, sync of a found bean | `Lookup/` | card for the bean, pill for Confirm/Reject, header style; Open Food Facts text still verbatim |
| Bean entry (pick lists) | `BeanEntry/` | plain list stays; header style, pill for Save |
| Label photo section and uploads | `LabelPhoto/` | cards and pill buttons inside the form |
| Bag screen (shelf entry editor, averages section, method switcher, brew list link) (M2-T56b, done in code, `needs-mac-verification`) | `Shelf/ShelfEntryEditorScreen`, `Statistics/CoffeeAveragesSection`, `Brew/` | summary card on top (`CoffeeSummaryRow`: days since roast as a large number, "Overall 7.4, rated brews 3", the product line), then Log a Brew and Brews, repeats, the averages card (header, method switcher as chips, count, rows); the form below stays plain on `formBackground()` with `ThemeFormHeader` headers |
| Brew form (M2-T56b, done in code, `needs-mac-verification`) | `Brew/BrewFormScreen`, `BrewTimerRow` | form stays plain; no section headers, the groups in the order of a brew and set apart by spacing (M2-T119); the timer is a roomy card row with a rounded large readout; Save is an amber pill at the end of the form (`brew-save-pill`) while the bar's Save (`brew-save`) stays |
| Rating screen (sliders, markers, photos section) (M2-T56b, done in code, `needs-mac-verification`) | `Rating/`, `BrewPhoto/BrewPhotosSection` | form stays plain; the first card has the overall score as a large number (it follows the slider, "Not set" until set; `rating-header-score`), bean, method and time; `ThemeFormHeader` headers incl. the photos section; sliders (unchanged except a 44-point minimum frame), slider tint, `AverageMarker` and the delete button unchanged |
| Brew list (M2-T56b, done in code, `needs-mac-verification`) | `Brew/BrewListScreen` | one card (`cardRow()` in a section of its own) per brew on `listBackground`; the swipe actions and the delete confirmation unchanged |
| Recipes, starting points, recipe detail (M2-T56c, done in code, `needs-mac-verification`) | `Brew/RecipeViews`, `StartingPointViews`, `RecipeDetail` | one card section per block (`cardRow()`) on `listBackground()`, `ThemeFormHeader` headers; "Brew from this recipe" is an amber pill (`themePillRow()`, `recipe-detail-brew`) under the values card, "Copy to My Recipes" a dark pill; the swipe delete of the recipe rows is untouched |
| Photo gallery (M2-T56c, done in code, `needs-mac-verification`) | `BrewPhoto/BrewPhotoGalleryScreen`, `BrewPhotoGalleryLayout` | `marbleScreen()` behind the grid; the two filter menus and "Clear" are `Surface` chips in a `ThemeChipFlow` (the menu's face is `themeChip`, thicker edge while a filter is set); the count and the "nothing matches" note are small cards (never text on the bare marble); tiles are 12 pt rounded with a soft dark shadow (SwiftUI `shadow`, an approximation of the title screen's bag shadow, no new picture); the empty and failed states are `ThemeMessageCard`s; one column at accessibility sizes; still a value route pushed from the root path by the "Galerie" link; device-only, no network |
| Photo viewer (M2-T56c, done in code, `needs-mac-verification`) | `BrewPhoto/BrewPhotoViewerScreen` | a list of cards on `listBackground()`: the photo, the details (`ThemeFormHeader`) and one card per link (value links, as before); delete stays a destructive button in a card with its confirmation |
| Statistics (M2-T56c, done in code, `needs-mac-verification`) | `Statistics/` | one card section per block (`cardRow()`) on `listBackground()` with `ThemeFormHeader` headers; the numbers, the thresholds (`StatisticsRules`) and the exclusion of removed brews are untouched; the app has no chart, the accent numbers keep `Accent` |
| Settings, export, account deletion, local data (M2-T56c, done in code, `needs-mac-verification`) | `Settings/`, `Export/`, `AccountDeletion/` | plain list with card sections and `ThemeFormHeader` headers; the Statistics row stays first (M2-T59); destructive actions keep the system red and the role; Export's start is an amber pill and "Done" a dark pill (the share link stays a plain row); the progress screen of a running deletion is unchanged |
| Sync issues, pending beans (M2-T56c, done in code, `needs-mac-verification`) | `Shelf/SyncIssuesScreen`, `Lookup/PendingBeanConfirmation` | a card per issue; "Try again" is an amber pill, "Discard" (destructive role and confirmation kept) and "OK" dark pills; the pending beans' "all answered" state is a `ThemeMessageCard`, its save-failed note a card instead of a material strip |

M2-T56a covers the rows from "Not configured" to "Label photo" (the first seven); M2-T56b the
bag screen, brew form, rating screen and brew list; M2-T56c the rest. **With M2-T56c the table is marked done for every row** (in code; the macOS run and the owner's device check are pending). Their states: not configured, vocabulary error, sign in again, the scanner's
fallback and denied states, a lookup that found nothing and the pending bean are `ThemeMessageCard`s
with pills; sign in and onboarding are a bean glyph header over a card on the marble; the confirm
form, the bean detail, the bean entry form and the label photo sections keep their plain
background and take `ThemeFormHeader`, pills for Confirm, Reject, Save and the camera buttons, and
`cardRow()` for the bean's verified state. The camera itself, the progress states and the bottom
"Add to Shelf" bar are unchanged.

Standing rules for each: strings only through the catalogue (en and de), no typed input, existing
identifiers and routes unchanged, contrast recomputed by the scripts, VoiceOver order top to bottom,
Dynamic Type up to the accessibility sizes without clipping, Reduce Motion and Reduce Transparency
honoured.

## Pushed screens and the navigation bar (M2-T56b)

The title screen hides its bar (M2-T60) and the root content had lost its `.inline` title with it (`RootView` sets it again), so every pushed screen says its own `navigationBarTitleDisplayMode(.inline)` where the old inline look matters: Settings, Statistics, Export and Account deletion were the four that did not (a static test in `scripts/ios-scripts.test.mjs` requires it). The root content (sign in, onboarding, not configured) sets `.inline` again.

## The marble behind every screen (M2-T79, ADR 0042)

Owner, 2026-11-30: no screen but the title screen had the marble, the brown or the iconography. `marbleScreen()` (marble plus a solid `ListBackground` navigation bar) is now the only background modifier of a screen; `scripts/ios-scripts.test.mjs` fails when a screen file has none and no recorded reason (`MARBLE_EXEMPT`: the camera, `AuthGate`'s restoring spinner, `Lookup/PendingBeanConfirmation.swift` which only wraps screens that carry the marble, test support; the title screen passes by `marbleBackground()`). The shelf's loading spinner and `AuthGate`'s restoring spinner briefly show the system background. Text never sits on the bare marble: rows are `Surface` cards, headers `ThemeFormHeader`, footers and plain headers `sectionNotePlate()` (cream on the marble plate, 8.7:1 worst pixel, pinned in `check-ios-colours.mjs` and `ThemeColourTests`), the store-error and lookup states cards. The A to Z index of a pick list is cream on a plate. Split of the work: T79a this shared change and every screen that inherits it; T79b and T79c add the Theme.Art icons and hand work (backlog).

## Icons and pills on the account-side screens (M2-T79b)

`ThemeBeanBadge(icon:)` (default the amber bean; only sign in, onboarding and the deletion progress screen use it since M2-T81), `ThemeBeanFormHeader(icon:)` (the amber bean, or the amber statistics glyph on the Statistics header) and `ThemeRowIcon` (a one-colour art icon in `Accent` on a `Surface` row, 8.2:1 light and 8.4:1 dark; the amber of the art is too pale on cream) bring the title screen's pictures to Settings, Statistics, Export, Account deletion (list and progress), Sync issues, Onboarding and Sign in. Main actions are title pills (amber for the main or safe action, dark for the others, including Skip and "Continue to Deletion"); the progress screen of a deletion has no system `.bordered` buttons left. New pairings (both in `check-ios-colours.mjs` and `ThemeColourTests`): the cream gear on its espresso disc in the Settings header (M2-T81; before it was a badge row) and the amber statistics glyph on its opaque espresso disc (7.0:1). Art gaps of T79b (export/share, sign out, delete account, warning, lock and group) were closed by M2-T80.

Notes for the owner's device check (M2-T79b): the Skip pill of onboarding is 56 pt or more high, so check the bottom bar at accessibility sizes on a small phone; Settings and Export have a section header with text and the picture at its end (M2-T81 replaced the badge rows, which looked like buttons; Sync issues has none), hidden from VoiceOver because the navigation title says the same; the destructive actions of the deletion screens are dark pills while Settings keeps the system red for Delete Account, and the owner decides whether to unify them. The bean badge of the deletion progress screen sits on the marble above the card, not inside it (amber on the plate over the cream card is 3.2:1).

## Icons and pills on the brew-side screens (M2-T79c)

The brew-side screens get the same treatment as T79b. What changed, by area:

- Bag screen and averages: "Brew" is the amber pill with the brew picture (`IconAddBrew`, `shelf-entry-brew`), the list of brews is a card row under it; section headers and the averages header (with the statistics glyph) are `ThemeBeanFormHeader`; the choose-bean list's tint is `TextPrimary`, not the system's `.primary`.
- Taste reference (M2-T92, ADR 0050, `needs-mac-verification`): on the bag screen a card at the top of the averages section (`TasteReferenceCard`: "Reference", what matched, the note that these are graders' quality scores and not ratings, the roast scale with the bag's roast level marked by a triangle and its name, then, apart under a divider and its own heading, the acidity and bitterness tendency rows as three segments with an estimate label) and a band on each criterion's own bar: `TextSecondary` at `Theme.referenceBandOpacity` (0.28; `referenceBandStrongOpacity` 0.5 with Reduce Transparency or Increase Contrast) from p10 to p90, 14 pt tall over the 8 pt bar as an overlay (the row keeps its height), a 1 pt `TextSecondary` edge and a 2 pt median tick. It is a graphic, not text; its edge and tick are `TextSecondary` on `Surface` (7.99 light, 7.52 dark, an existing pairing), and all card text is `TextPrimary` or `TextSecondary` on `Surface`, so no new pairing is needed. The roast swatches come from the data file (`Theme.swatch`), outlined in `TextSecondary` so the dark ones stay visible on dark `Surface`; they are graphics with the level named in words. A row with a community value shows that and no band. The confirm-a-bag screen (`OpenFoodFactsConfirmView`) shows the same card with the ranges as plain rows (the same track and band, no own bar) under the pick lists, read from the picks so it follows them.
- Brew form: the timer's Start and Stop are amber pills and Reset a dark pill (SF Symbols play, stop, counter-clockwise in the pill colour, `ThemePillLabel(systemImage:)`), replacing the system's bordered and flat buttons. The form's headers, Save pill and toggles were already in the brown (T56b).
- Rating: the headers carry the bean glyph, "use last rating" is a dark pill, the flavour notes list's tint is `TextPrimary`.
- Brew list and recipes: bean headers on the recipe and starting-point sections (the badge rows were removed in M2-T81).
- Bean entry and bean detail: bean headers (also in the Open Food Facts confirmation); the badge row was removed in M2-T81.
- Gallery and viewer: the empty state is a card with the gallery picture; the viewer's three links have a leading art icon (cup, bean, brew) in `Accent`, its details header has the gallery picture.
- Scanner, lookup: the scanner's three states use the scan picture on the card (`ThemeMessageCard(icon:)`, a template in `Accent`), the camera bar is an opaque `Surface` card with a dark pill (it was a grey material and a system bordered button); "no product" and "kept for later" use the bean; "Add to Shelf" is an amber pill with the bean.
- Segmented controls (intensity, buy again, roast level) have no SwiftUI colour hook: `Theme.applyControlAppearanceOnce()` (`Theme/ThemeControls.swift`, called once from the root's `onAppear` after launch, a precaution and not a proven cause of the blue, M2-T81) sets the chosen segment to `Accent` with `OnAccent` text and the others to `TextPrimary` on `FormBackground`, all existing pairings (8.2 and 9.5, 13.8 and 15.4). The same call sets `UIDatePicker.appearance().tintColor` to `AccentColor`, so the opened calendar of the two date pickers is not system blue (a fallback next to `.tint(Theme.accent)` on each `DatePicker`; colours only). The check is by reading only; the look of the UIKit control is for the device check.
- `ThemeBeanBadge` is now an opaque `Espresso` rounded square, not the translucent plate: the amber bean on the plate over the lightest marble pixel was 4.53:1 (under the 5:1 margin the colour test asks for), on `Espresso` it is 7.0:1 (the same pairing as the header disc). The cream badges are 13.4:1.

Icon gaps of T79c: closed by M2-T80 (next section), except the symbols named there as kept.

Notes for the owner's device check (M2-T79c): the brew form's timer row is a card with two pills side by side (stacked at accessibility sizes), check that Start, Stop and Reset are separate taps in the row; the segmented controls (rating intensity, buy again, bean entry roast level) take their colours from UIKit's appearance, check both appearances; the camera bar over the live picture (opaque card). Screenshots: no CI path exists, the owner's device check replaces them.

Screenshots (decided by the lead, 2026-11-30): no CI screenshot path exists, and adding one is a CI change that needs the owner's approval, so the owner's device check replaces the screenshots for M2-T79; a CI screenshot path stays an option the owner may ask for.

## The function icons (M2-T80)

Owner, 2026-11-30: "if you need art rendered, use fal.ai". 21 more icons in the same cream line style (six Kontext sheets cut out with
Pillow, and the geometric ones drawn by script; prompts, seeds and costs in `scripts/art/README.md`, contact sheet
`docs/design/icons-t80-preview.png`). They are always templates: `ThemeGlyph(_:side:relativeTo:)` (22 pt at body size, at most twice that
with Dynamic Type, decorative, no touches) takes the colour of the control it sits in, so one picture serves the dark pill (cream),
the amber pill (espresso) and the cards (accent, secondary text or error text on `Surface`). Contrast: the accent, secondary and error text colours on `Surface` and the error colour on the form background are pinned
in `scripts/check-ios-colours.mjs` and `ThemeColourTests` (the pairings called "function icon", at least 4.5:1 in both appearances); on the pills
the icon is the pill's text colour, so the existing pill pairings apply. **Exception, not pinned at 4.5:1:** the delete icons (`IconTrash` in the
destructive buttons of the rating, viewer, brew photos, label photos and Settings, and `IconDeleteAccount` under `.foregroundStyle(.red)`)
keep the system red on `Surface`, as the SF Symbols and the buttons' words did: 3.44:1 light (`#FF3B30`), 4.75:1 dark (`#FF453A`). The checks hold them to a documented lower
bound of 3:1 for non-text graphics, nothing more. The red is the destructive cue the owner wants kept; the owner can change it.
No identifier, accessibility label, tap target or string changed; each was an `Image(systemName:)` that is now a `ThemeGlyph`, a
`ThemePillLabel(icon:)` or a `ThemeCardSymbol.art`.

| Icon | Where it replaced an SF Symbol |
| --- | --- |
| `IconShare` | Settings export row, the export share link |
| `IconSignOut`, `IconDeleteAccount` | Settings sign out and delete account rows; the "sign-in goes" row of the deletion list |
| `IconWarning` | every error line (forms, rating, photos, settings, statistics, sync issues, onboarding), the vocabulary error card, the gallery's store error, the lookup card "failed", the bean entry's rejected error, the deletion progress warning |
| `IconLock` | the rating's read-only line; onboarding page 2 |
| `IconGroup` | onboarding page 3 |
| `IconPlay`, `IconStop`, `IconReset` | the brew timer's three pills |
| `IconList` | the scanner's "pick from list" pill, the bag screen's brew list link |
| `IconStar`, `IconStarFill` | rated and not rated line of a brew in the list |
| `IconBookmarkFill` | the "recipe" line of a brew in the list |
| `IconTrash` | delete buttons of the label photo, the brew photos, the viewer, the rating and "forget other accounts" |
| `IconCloudIssue` | the sync issue lines (shelf rows, brew list, recipes, the shelf's issue link) |
| `IconCloudSlash`, `IconHand`, `IconHourglass` | the lookup reasons "unavailable", "rejected" and "limit reached"; the cloud also in the bean entry's offline error |
| `IconClock` | a bean saved offline (card, shelf row), the label photo daily limit |
| `IconSeal` | the verified bean on the detail |
| `IconClear` | the clear cross of the rating sliders and of the brew form's optional fields |

### Icons that stay system symbols (M2-T80)

Decided per icon; the pull request lists the same.

| Symbol | Where | Reason |
| --- | --- | --- |
| `checkmark`, `checkmark.circle` | a chosen row, a chip, "no more photos", "all answered" | a two-stroke mark that must match the text weight and size at 12 to 17 pt; a rendered 256 px picture would be one weight; the selected state is the trait, the mark is only a cue |
| `camera`, `photo`, `photo.on.rectangle`, `info.circle` | the brew and label photo sections | they sit beside the system camera and photo picker, whose own symbols these are; a second drawing of the camera would suggest a different control |
| `bookmark`, `trash` in the brew list's swipe actions | `Brew/BrewListScreen.swift` | a swipe action draws only a system image (a picture of the art set is not resized there, device-only behaviour); the outline bookmark was therefore not shipped |
| `arrow.clockwise`, `arrow.uturn.backward` | the retry buttons, "use last rating" and the finished toggle | a retry and an undo, not the reset arrow; the art reset is a counterclockwise arrow for the timer |
| `questionmark.circle` | "asks the user" on a pending bean, the unverified bean | not rendered (a question mark is clearest as the system draws it at this size); a plain circle with a question mark is clearest as the system's |
| `chevron.left`, `chevron.right`, `chevron.up.chevron.down`, `chevron.down` | carousel arrows, menus | chevrons stay system symbols (title screen rule) |
| `barcode.viewfinder`, `cup.and.saucer`, `apple.logo`, `wrench.and.screwdriver`, `externaldrive.badge.exclamationmark`, `person.crop.circle.badge.exclamationmark`, `gear` | the scanner button, empty list, Apple's button, three message cards, the photo settings link | not on the gap lists; the scan and cup pictures of the title set could replace the first two later |

Dynamic Type: `ThemeGlyph` scales with the text style of its place (body by default, `.subheadline` and `.footnote` in the brew list, shelf rows, notes and the label photo notice). The tiny hole inside the palm of `IconHand` is a flaw of the model drawing, invisible at 24 pt, to look at in the device check.

The contact sheet shows every icon large and at 24 pt in the three tints; the weakest at 24 pt are the seal (fine ribbon edge) and the
group (three outlines), both still readable; the reset arrow's head is the least refined drawing.

Bottom bars that keep `.regularMaterial` (a gap, M2-T79c): the "Add to Shelf" bar (`Shelf/AddToShelf.swift`), the bean entry's save bar (`BeanEntry/BeanEntryScreen.swift`) and the Open Food Facts confirmation's bar (`Lookup/OpenFoodFactsViews.swift`) are still a translucent system material behind an amber or dark pill. The pills carry the colour; the owner decides whether the bars should be an espresso plate.

## Compact action buttons on the roaster page (owner, 2026-12-07)

The two buttons of a coffee row ("Learn more", "Add to shelf") are small capsules: footnote semibold text with a decorative leading SF Symbol (`info.circle`, `plus.circle`), about 30 pt high to look at, a 44 pt frame with a rectangular hit shape to touch. "Learn more" is an outline in `Accent`, "Add to shelf" is `Accent` filled with `OnAccent` text (both ADR 0032 pairings, no new colour). They sit side by side and stack only at accessibility text sizes. The coffee page's full-width "Add to shelf" stays the prominent button at its normal size, with the same icon. The coffee page's facts carry a small leading icon in `TextSecondary` (globe, drop, flame), hidden from VoiceOver.
