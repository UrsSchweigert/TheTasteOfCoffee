# The mockup look: tokens and per-screen notes (M2-T55, M2-T56)

Reference: `title-screen-mockup.webp` (the owner's German mockup of the title screen). It shows the
mood and the structure, not pixels. This note extends the coffee look of ADR 0032 (named colour
sets, system fonts) and is the list M2-T56 works from. Everything below is in
`ios/Cupmark/Theme/Theme.swift` and the asset catalogue; screens use the names, never a literal.

## Art

| Asset | Source | Size in the app | Use |
| --- | --- | --- | --- |
| `Marble.imageset/marble.jpg` | `site/assets/promo/marble.jpg`, metadata stripped, quality 82 | 1536 x 1024, 124 KB | page background of the title screen |
| `Crema.imageset/crema.jpg` | `site/assets/promo/crema.jpg`, same | 512 x 512, 49 KB | texture under pills and the bottom bar |

About 173 KB in total, one universal image set each, JPEG, no text in either picture. The marble is
a light cream marble in the source; the dark brown of the mockup is made at run time (below), so one
image serves both appearances. Rights: `site/assets/promo/README.md` (AI-generated for Cupmark).

## Tokens

New colour sets (opaque, light and dark, like all sets): `MarbleTint` (`#FFFFFF` light, `#6E3F25`
dark) and `MarbleScrim` (`#F4EBDD` light, `#1B120D` dark). Everything else reuses ADR 0032 sets.

| Token | Definition | Light | Dark |
| --- | --- | --- | --- |
| Marble background (`marbleBackground()`) | `Marble` image, multiplied by `MarbleTint`, covered by `MarbleScrim` at `marbleScrimOpacity*` | cream marble, scrim 0.60 | dark brown marble with veins, scrim 0.10 |
| Crema pill, neutral (`.cremaPill(.neutral)`) | `Crema` texture under `Surface` at 0.88, capsule, accent hairline, at least 56 pt, `TextPrimary` | cream pill | dark roast pill |
| Crema pill, accent (`.cremaPill(.accent)`) | `Crema` texture under `AccentColor` at 0.90, capsule, `OnAccent` | espresso pill | caramel (amber) pill |
| Card (`themeCard()`, `cardRow()`) | `Surface`, 20 pt corners, accent hairline at 35%; a list card is a section of its own so the system rounds it and keeps a gap | cream | dark roast |
| Section header (`ThemeSectionHeader`) | title in the rounded heading font (`Theme.titleFont(.title2)`), 1 pt rule, bean glyph (`BeanGlyph`, accent) | | |
| Shelf carousel tile | scan tile: `Surface` card, accent glyph, `TextPrimary` label; bag tile: `BagShape` in `AccentColor` with a `Surface` label plate; a 10 pt accent board under the tiles; arrows: 44 pt `Surface` circles; page dots: `TextPrimary`, at most 7 | | |
| Bottom bar (`ThemeBottomBar`) | `Crema` under `Surface` at 0.88, 28 pt corners, two destinations with a rule between; stacked at accessibility sizes | | |
| Text on the marble | `TextPrimary` only. `TextSecondary` and accent text only on `Surface` | | |

Bottom inset: the last-photos strip (tiles 72 pt, at most 88, no text) and the bottom bar sit on the opaque `ListBackground` above the list. At accessibility text sizes the strip is left out (the gallery stays in the toolbar) and the bar stacks its two destinations, so the inset is at most about 200 pt and the list keeps its height on a small iPhone.

Reduce Transparency: the marble and the crema are dropped and the opaque `ListBackground` or plate
shows. Reduce Motion: carousel arrows and the adjustable action change the page without animation.
Dynamic Type: pills and bars switch from side by side to stacked at accessibility sizes, labels wrap,
tiles scale with `@ScaledMetric`. Targets: 44 pt or more everywhere.

## Contrast

Text sits on two pictures, so the check uses the most extreme pixel of each (measured over the
committed JPEGs) and the opacities `Theme.swift` declares; `scripts/check-ios-colours.mjs` and
`ThemeColourTests` recompute it, so a changed image or opacity must be measured again.

| Pairing (worst pixel) | Light | Dark |
| --- | --- | --- |
| `TextPrimary` on the marble | 8.59 | 8.03 |
| `TextPrimary` on a neutral pill | 12.04 | 9.34 |
| `OnAccent` on an accent pill | 6.28 | 7.73 |

All other pairings are those of ADR 0032 (`Surface` cards).

## Title screen (done in M2-T55)

Top to bottom: the title "Cupmark" (an inline principal toolbar item in `TextPrimary`, so the marble contrast check covers it) and the gallery button; sync
issues and pending-bean rows when there are any; shelf carousel (scan tile first, then the bags;
arrows beside the tiles, page dots; swipe reaches every tile (empty space after the last one), or VoiceOver's adjustable action on the dots); "Cup Shot" and "Brew
hinzufügen" pills; the brew the Cup Shot is for (a menu); "Dein Regal" with one card per bag (today's
content and navigation, swipe actions kept); the last four brew photos (above the bottom bar, outside the list); bottom bar Statistik |
Einstellungen. German wording is the mockup's; "Packung scannen", "Dein Regal", "Kein Röstdatum",
"Zubereitungen", "Statistik" and "Einstellungen" were already the catalogue's strings.

## Every screen and what changes (M2-T56)

The marble goes behind a screen only where it holds large controls or short text. Forms and long
lists keep `formBackground()`/`listBackground()` and `Surface` rows (readable); they take the new
header typography, pill buttons for primary actions and cards for grouped summaries.

| Screen | Source | Change |
| --- | --- | --- |
| Not configured, vocabulary error | `Configuration/`, `RootView` | marble behind the message, card for the text |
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
| Photo gallery | `BrewPhoto/BrewPhotoGalleryScreen` | marble behind the grid, filter menus as `Surface` chips, rounded tiles with the title screen's shadow |
| Photo viewer | `BrewPhoto/BrewPhotoViewerScreen` | details in a card, links as cards, delete stays a destructive button |
| Statistics | `Statistics/` | cards per block on `listBackground`; charts keep their colours |
| Settings, export, account deletion, local data | `Settings/`, `Export/`, `AccountDeletion/` | plain form; header style; destructive actions keep the system red |
| Sync issues, pending beans | `Shelf/SyncIssuesScreen`, `PendingBeansScreen` | cards; pills for the actions |

Standing rules for each: strings only through the catalogue (en and de), no typed input, existing
identifiers and routes unchanged, contrast recomputed by the scripts, VoiceOver order top to bottom,
Dynamic Type up to the accessibility sizes without clipping, Reduce Motion and Reduce Transparency
honoured.
