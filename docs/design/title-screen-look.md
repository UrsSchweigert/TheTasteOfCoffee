# The mockup look: tokens and per-screen notes (M2-T55, M2-T59, M2-T56)

Reference: `title-screen-mockup.webp` (the owner's German mockup of the title screen). It shows the
mood and the structure, not pixels. This note extends the coffee look of ADR 0032 (named colour
sets, system fonts) and is the list M2-T56 works from. M2-T59 reworked the title screen after the
owner's device test (the art of M2-T58, the layout below). Everything is in
`ios/Cupmark/Theme/Theme.swift` and the asset catalogue; screens use the names, never a literal.

## Art

Generated from the owner's mockup and finished by script (`scripts/art/README.md`); rights and the open licence check in `art/title-screen/README.md`; preview `title-screen-art-preview.png` (it still shows the amber pill before M2-T59 flattened it). Nineteen image sets, about 706 KB, no text in any picture; names in `Theme.Art` (`ThemeArt.swift`). M2-T59 put them on the title screen and removed the first-round `Marble` (a cream marble multiplied to brown at run time) and `Crema` (a texture under pills and the bottom bar) sets.

| Token | Image set | Pixels | Use |
| --- | --- | --- | --- |
| Marble B | `TitleMarble` | 860x1864 JPEG | page background of the title screen, dark already: no runtime tint, no scrim; both appearances |
| Shelf back / front | `TitleShelfBack`, `TitleShelfFront` | 1200x60, 1200x50 | the board, in two layers |
| Bags | `TitleBagKraft`, `TitleBagBlack`, `TitleBagCream` | 250x340 each | the label area is plain: the app draws the name |
| Bag shadow | `TitleBagShadow` | 340x70 | under each bag |
| Pills | `TitlePillDark` (mid), `TitlePillAmber` | 700x180 | cream text on the dark pill, dark espresso text on the amber pill; the amber one is flattened (below) |
| Icons | `IconSettings`, `IconStatistics`, `IconStatisticsCream`, `IconScan`, `IconScanDark`, `IconBeanAmber`, `IconBeanCream`, `IconGallery`, `IconCupShot`, `IconAddBrew` | 256x256 | replace the SF Symbols (chevrons and the few functional symbols stay system symbols). Used: gear (`IconSettings`), Statistics row of Settings (`IconStatistics`, drawn as a template in `AccentColor`), scan tile (`IconScanDark` on the light card, `IconScan` on the dark one), "Dein Regal" header (`IconBeanAmber`), gallery link (`IconGallery`), pills (`IconCupShot`, `IconAddBrew`, as templates in the pill's text colour). `IconStatisticsCream` and `IconBeanCream` are not used yet. |

## Layers and layout of the title screen (M2-T59)

Everything is a row of one `List` on the marble; nothing floats over it. Top to bottom:

1. **The bar is only for the gear (M2-T60).** No "Cupmark" title and no solid bar any more: the navigation bar's background is hidden (`toolbarBackground(.hidden)`), so the marble shows through, and `toolbarColorScheme(.dark)` keeps the status bar light. The bar's title is replaced by an empty 44 pt heading that carries the screen's title for VoiceOver ("Cupmark", the navigation title stays for the back button of pushed screens). The gear (`IconSettings`, `shelf-settings`, 26 pt picture on a 40 pt circular espresso plate with a cream hairline, in a 44 pt target) is a toolbar item at the top right, inside the safe area, and the only thing in the bar; the picture takes no touches. There is no icon at the top left and no bottom bar. The list starts under the bar, so the strip the bar needs (the gear's 44 pt) is the same as before; what is gone is the solid bar and its title.
2. **Shelf scene**, at most 20 % of the screen's height. Layers, bottom to top: shelf back, the tiles each with its shadow, shelf front. Standing line (pixels at 1200 px wide, scaled by `scale = min(rowWidth / 1200, 0.20 * screenHeight / 384)`): back at y 0 (60 high), front at y 50 (50 high, 10 px overlap), bag base at y 56 (0.933 of the back layer), shadow centred on the bag with its top at y 19, first bag base at least 110 px from the end (the leading margin), tile gap 30 px, bag 250x340 px, scan tile 250 px wide and 88 % as high, standing on the same line. 126 pt high (15 %) on a 393 by 852 pt phone, 120 pt (18 %) on a 375 by 667 pt iPhone SE; on a wide or low screen the height limit decides. Under the shelf: previous arrow, page dots (cream on an espresso plate), next arrow.
3. **Pills** side by side (stacked at accessibility sizes): Cup Shot on `TitlePillDark`, Add Brew on `TitlePillAmber`; icon left, text right next to it, as one centred group; two lines, then scaled down to 60 %; at least 56 pt high.
4. Notes: why Cup Shot is dimmed ("Add a brew first (within the last 20 minutes)", `home-cup-shot-note`), the photo's result, the denied-access note. There is no brew menu: **Cup Shot opens the camera first.** Only brews brewed in the last 20 minutes are candidates (exactly 20 minutes counts, a brew in the future does not). After "Use Photo" one candidate gets the photo at once; several candidates show a confirmation dialog ("Which brew is the photo of?", one button per brew, newest first, labelled time and the gallery's label, Cancel) and Cancel saves nothing. The 6-photo limit, metadata stripping and device-only store of M2-T42b are unchanged.
5. **"Dein Regal"** header (plate with the bean icon) and one card per bag (today's content and navigation, swipe actions kept).
6. **Photo section**: header "Letzte Fotos" with the "Galerie" link (`IconGallery`), then the last four photos as cards with a caption (method and day) under the thumbnail, or one row per photo at accessibility sizes, or a note while there is none.

German wording is the mockup's: "Packung scannen", "Dein Regal", "Kein Röstdatum", "Zubereitungen", "Statistik", "Einstellungen"; new: "Letzte Fotos", "Galerie". Statistics is a row of Settings.

Standing rules held: identifiers and routes (`shelf-scan`, `home-bag-tile`, `home-carousel-*`, `home-add-brew`, `home-cup-shot`, `home-cup-shot-note`, `home-recent-photo`, `shelf-entry-row`, `shelf-settings`, `shelf-statistics`, `shelf-photo-gallery`, `shelf-entry-brew`, `shelf-entry-repeat`, `shelf-sync-issues`, `shelf-pending-beans`; `StatisticsRoute` and `SettingsRoute`), 44 pt targets, Dynamic Type up to the accessibility sizes, VoiceOver order top to bottom, Reduce Motion, Reduce Transparency, nothing typed.

## Tokens

Colour sets added in M2-T59 (opaque, the same value in light and dark): `Cream` (`#F3E3C8`) and `Espresso` (`#2A1810`), read as `Theme.cream` and `Theme.espresso`. `MarbleTint` and `MarbleScrim` are gone. Everything else reuses ADR 0032 sets.

| Token | Definition | Notes |
| --- | --- | --- |
| Marble background (`marbleBackground()`) | `TitleMarble` as it is, scaled to fill; with Reduce Transparency flat `Espresso` | decorative, no hit-testing |
| Marble plate (`marblePlate()`) | `Espresso` at `marblePlateOpacity` (0.75), rounded; opaque with Reduce Transparency | behind cream text that sits over the marble: section headers, page dots |
| Gear (M2-T60) | `IconSettings` 26 pt on a 40 pt circle: `marblePlate(cornerRadius: 20)` (`Espresso` at 0.75, opaque with Reduce Transparency) and a cream hairline at 35 %, 44 pt target, in a transparent bar | cream glyph on the plate: 8.7:1 worst pixel, 14.0 on the darkest. The circle's edge against the bare marble is only 1.1:1 (darkest veins) to 4.0:1 (lightest), so the circle is not what identifies the control: the gear glyph is, and its contrast is the measured one (`scripts/check-ios-colours.mjs`, "Cream gear on its marble plate") |
| Title pill (`.titlePill(.dark / .amber)`, `TitlePillLabel`) | pill art scaled by its straight middle and clipped to a `Capsule`, hairline of cream at 35 %, at least 56 pt, `Cream` text on dark, `Espresso` on amber | art not stretched with cap insets (below) |
| Card (`themeCard()`, `cardRow()`) | `Surface`, 20 pt corners, accent hairline at 35 %; a list card is a section of its own so the system rounds it and keeps a gap | unchanged |
| Section header (`ThemeSectionHeader`) | title in the rounded heading font (`Theme.titleFont(.title2)`) in `Cream`, a 1 pt rule, a trailing view (bean icon, gallery link), on a marble plate; stacked without the rule at accessibility sizes | |
| Bag tile | bag art with the name in `Espresso` on the label area (fractions of the bag in `Theme.Art.Scene`), `lineLimit(4)`, `minimumScaleFactor(0.7)` | |
| Scan tile | `Surface` card, `TextPrimary` label centred under a small icon (at most 40 % of the tile's width) | |
| Arrows | 44 pt `Surface` circles with an accent hairline drawn inside the frame (`strokeBorder`), 16 pt from the ends of the row (`HomeSceneLayout.controlsInset`) | The row takes its width from a `GeometryReader`, never from its own content. Cause of the clipped outline (M2-T60, inferred, device-confirmed pending): the first version measured a `VStack.frame(maxWidth: .infinity)`; before the first measurement the scene was drawn at the screen's width, a flexible frame grows to a wider child, so the measured width was the screen's, the row (narrower by the list's margins) was wider than its list cell and the cell clipped both ends, cutting the arrows. `HomeSceneLayoutTests` checks the arrow frames, outline included, lie inside the row at 320 to 834 pt |
| Message card (`ThemeMessageCard`, M2-T56a) | a full-screen state on the marble: symbol (`Accent`), title (rounded `title2`, `TextPrimary`), message (`TextSecondary`) and the buttons, as one `themeCard()` at most 520 pt wide, padded 20 pt; scrolls (`FitsOrScrolls`) at large text | the card, not the marble, carries the text |
| Marble screen (`marbleScreen()`) | `marbleBackground()` and a solid `ListBackground` navigation bar | title and back button never sit on the veins; the bar keeps the system's tint |
| Bean glyph header (`ThemeBeanBadge`) | `IconBeanAmber` 56 pt (at most 96 pt) on a `marblePlate(28)` | decorative; sign in and onboarding |
| Pill label (`ThemePillLabel`) | `TitlePillLabel` with an optional icon and an optional spinner (`showsProgress`), the same two-line, 60 % rule | amber for the main action of a screen, dark for the others |
| Form header (`ThemeFormHeader`) | `ThemeSectionHeader` with `textCase(nil)`, in a `Section` header of a form or list that stays plain | cream on the plate over the plain background (contrast below) |
| Card panel (`themeCardPanel()`) | `themeCard()` with 20 pt padding | a step of onboarding, the sign-in |
| Chip (`themeChip(isSelected:)`) | `Surface` capsule, accent hairline at 35 % (2 pt and full accent when chosen), at least 44 pt high; the caller sets the text colour | added for M2-T56b and c, unused in M2-T56a |
| Text on the marble | cream on a plate or the bar only; never on the bare marble (its veins reach 2.3:1 with cream). `TextSecondary` and accent text only on `Surface` | |

Reduce Transparency: the marble becomes flat `Espresso` and the plates opaque. Reduce Motion: carousel arrows and the adjustable action change the page without animation. Dynamic Type: pills stack and headers stack at accessibility sizes, labels wrap and scale down, the photo strip becomes a vertical list, the scene itself keeps its size (it is limited to a fifth of the screen); the scan icon scales up to 40 % of the tile. Targets: 44 pt or more everywhere.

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

The amber pill as generated was 2.4:1 with `Espresso` on its darkest edge pixel (3.3:1 in the text zone), which fails 4.5:1. `scripts/art/flatten_amber.py` blends each pixel 50 % towards a lighter amber (`#FABE5A`), keeping the alpha, and the flattened PNG is the catalogue image: still an amber pill with a softer shading. All other pairings are those of ADR 0032 (`Surface` cards). M2-T56a adds no other pairing: the text of a message card and of the sign-in and onboarding cards is `TextPrimary`, `TextSecondary`, `Accent` and `ErrorText` on `Surface` (15.8, 8.0, 8.2 and 7.1 light; 13.5, 7.5, 8.4 and 8.0 dark), the labels of the pills are the pairings above, the step counter of onboarding is cream on the marble plate (8.7), and the bars of the screens are solid `ListBackground` with the system's title and the accent.

## Pills: drawing

`TitlePillDark` and `TitlePillAmber` are 700x180 px with round ends of 90 px and carry no slicing information. They are **not** drawn with `resizable(capInsets:)`: at a 56 pt height the art is about three times too tall, so 90 pt end caps would stretch the round ends three times too wide. `TitlePillArt` scales the straight middle (pixels 90 to 610, 520 wide) by one factor, `max(width / 520, height / 180)`, centres it behind the label and clips it with a `Capsule`, so the ends are the clip's own, nothing distorts at any size and no transparent corner of the art shows. The image is larger than the button, so it is `Image(decorative:)` with `.allowsHitTesting(false)` and the button has an explicit `.contentShape(Capsule())`.

## Every screen and what changes (M2-T56)

The marble goes behind a screen only where it holds large controls or short text. Forms and long
lists keep `formBackground()`/`listBackground()` and `Surface` rows (readable); they take the new
header typography, pill buttons for primary actions and cards for grouped summaries. Since M2-T59 the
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
| Bag screen (shelf entry editor, averages section, method switcher, brew list link) | `Shelf/ShelfEntryEditorScreen`, `Brew/` | card summary on top (days since roast, averages), method switcher as chips on `Surface`; form below stays plain |
| Brew form | `Brew/BrewFormScreen` | form stays plain; section headers with bean glyph; timer as a card; Save as a pill |
| Rating screen (sliders, markers, photos section) | `Rating/`, `BrewPhoto/BrewPhotosSection` | form stays plain; score header card; slider tint and `AverageMarker` unchanged |
| Brew list | `Brew/BrewListScreen` | cards per brew on `listBackground` |
| Recipes, starting points, recipe detail | `Brew/RecipeViews`, `StartingPointViews`, `RecipeDetail` | cards; "Brew from this recipe" as a pill |
| Photo gallery | `BrewPhoto/BrewPhotoGalleryScreen` | marble behind the grid, filter menus as `Surface` chips, rounded tiles with the title screen's shadow; reached from the "Galerie" link of the title screen's photo section |
| Photo viewer | `BrewPhoto/BrewPhotoViewerScreen` | details in a card, links as cards, delete stays a destructive button |
| Statistics | `Statistics/` | cards per block on `listBackground`; charts keep their colours |
| Settings, export, account deletion, local data | `Settings/`, `Export/`, `AccountDeletion/` | plain form; header style; destructive actions keep the system red; Settings now starts with the Statistics row (M2-T59, done) |
| Sync issues, pending beans | `Shelf/SyncIssuesScreen`, `PendingBeansScreen` | cards; pills for the actions |

M2-T56a covers the rows from "Not configured" to "Label photo" (the first seven); M2-T56b and
M2-T56c the rest. Their states: not configured, vocabulary error, sign in again, the scanner's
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
