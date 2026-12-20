# The icon system (M14-T41)

**Status (2026-12-09):** M14-T42 is built (`ios/Cupmark/Theme/ThemeIcon.swift`, `Theme.Icon`, `Theme.Brand`, the asset renames and intents, `Amber`, the checks of section 8), waiting for the owner's phone check. Decided on the way and not in the text below: the rating bean is `ThemeRatingBean` in the same file (a data mark, not an eighth family); `control` takes its size (`pill`, `tile`, `compact`); the source family keeps the roaster drum on the nearby strip's coffeeDB tiles and on the roaster page header, and the bean for an Apple Maps place, until the lead confirms that the licence note of `ios/README.md` covers those two places (`CatalogueRowSource.markCoversStripTilesAndPageHeader`, one value); the scan tiles use the row family's 24 pt icon.

**M14-T43 part 1 (2026-12-10):** the set is drawn (`art/icons/`, 29 SVGs; 30 since M14-T53 added `IconCoffeeHouse`) and the preview sheet is `docs/design/icon-set-preview.html` (PNG beside it), waiting for the owner's approval in M14-T44. Format chosen: plain SVG; the Bold Text gap is named on the sheet.

Design review of the app's iconography, written for the owner's feedback of 2026-12-09, given with a phone screenshot of the title screen (375 pt wide, German): "the iconography is not uniform in color/tint style etc."

This document is the spec for M14-T42 (one icon view, one tint per family, no new art) and M14-T43 (one drawing style: the owner chose option A on 2026-12-09, our own set redrawn; section 6). It changes how icons are tinted, sized and drawn. It does not change what a control does, any identifier, any accessibility label, any string, the store, sync or the contract. The look stays: marble, espresso plates, `Surface` cards, cream and caramel. M14-T40 (`home-element-system.md`) already decides the layout of the title screen's rows. This document decides only the icons in those rows.

Sources read: every Swift file that draws an `Image`, `ThemeGlyph`, `ThemeRowIcon`, `ThemeBeanBadge`, `ThemeBeanFormHeader`, `ThemeMessageCard`, `TitlePillLabel`, `ThemePillLabel`, `CatalogueSourceMark` or `CatalogueRowSourceMark` (grep of `ios/Cupmark`), `Theme/ThemeArt.swift`, `Theme/ThemeBlocks.swift`, every `Icon*` and `Logo*` image set in `Assets.xcassets` (its `Contents.json` and its pixels), `scripts/check-ios-colours.mjs`, `title-screen-look.md`, `home-element-system.md` and ADR 0032 and ADR 0040.

**What was not checked.** Nothing here was seen running. The simulator and the phone were not used. The tints of the title screen were read from the code and compared with the owner's screenshot. Stroke weights and padding were measured on the PNG files by a script (alpha above 50 %, stroke = 2 x area / edge length, scaled to a 24 pt drawing). They are about ±30 %, which is enough to show the spread but not enough to tune against. Two things are known only from the code and still need the phone: which colour SwiftUI gives a `ThemeGlyph` that has no `foregroundStyle` inside a `NavigationLink` (the sync-issues row), and how heavy SF Symbols look next to the art icons.

## 1. Audit: what is in the app today

### Where it goes wrong, in short

1. **Rendering is decided at the call site, not in the asset.** One image set has a template intent (`IconRoasterMark`). The other 33 `Icon*` sets have none. Each call either adds `.renderingMode(.template)` or leaves it out. Where it is left out, the PNG's own colour shows. On the owner's screenshot, three tints sit on one screen:
   - **cream** `#F3E3C8`, the PNG's own colour: the gear, the "Your Brew Shots" cup.
   - **caramel**, `Accent` dark `#E0B27E`, a template: the seal of "More Artisans", the globe, the group of "Rankings".
   - **amber** `#E8942A`, the PNG's own colour: the bean of "All bags", the bean on the nearby tile.

   Header discs mix amber (bean, statistics) and cream (star, gallery).
2. **Colour lives in the files.** `IconBeanAmber` and `IconBeanCream`, `IconStatistics` (amber) and `IconStatisticsCream`, and `IconScan` (cream) and `IconScanDark` (espresso) are the same drawing in different colours. `IconBeanCream` and `IconStatisticsCream` are not used. Which file is drawn depends on the screen (`colorScheme == .dark ? iconScan : iconScanDark`), not on a token.
3. **Five sizes do the same job.** A leading row icon is 24 pt (`ThemeRowIcon`), 22 pt (`ThemeGlyph` in Settings), 28 pt (`HomeLinkRowSection`), `.title3` (the globe, an SF Symbol) or `.body` (the subscription rows' SF Symbols).
4. **Stroke weight and padding vary.** The 256 px PNGs come from generated sheets and script drawings (M2-T58, M2-T80). The outline icons measure 0.5 to 1.6 pt of stroke at 24 pt:
   - gear 0.5, statistics 0.55, gallery 0.6, seal and clouds 0.7
   - cup shot, warning, trash, star, list about 0.8 to 1.0
   - share, sign out, add brew 1.1
   - hourglass 1.6

   Beside these, others are solid shapes: the bean, stop, play, lock, hand, the filled star and the bookmark. The roaster mark (24 px vector-like, 2.6 pt) is the heaviest outline of all. An SF Symbol at Regular weight and `.body` size has a stroke of about 1.5 pt. That is why the globe looks heavier than the seal beside it and the gear looks thinner than everything else. The drawn area also varies, from 52 % (bookmark) to 91 % (scan, statistics) of the square, so icons with the same frame look different in size.
5. **One concept has several icons, and one icon has several meanings:**
   - The roaster drum means "a coffeeDB roaster" on the nearby strip and the roaster page. In "More Artisans" it means "a place Apple Maps found".
   - The amber bean means "an Apple Maps place" on the nearby strip. It also stands for "the bag", "a coffee", "your coffees" and the rating.
   - `IconReset` means reset (timer), repeat (bag action) and retry (nearby). The retry buttons elsewhere use `arrow.clockwise`.
   - `IconShare` is both "Export" and "Feedback".
   - `IconList` is "Brew methods", "What's new" and "Sources".
   - `IconSeal` is "verified bean" and "More Artisans".
6. **Contrast is not checked for the icons drawn in their own colour.** `scripts/check-ios-colours.mjs` pins the template icons on `Surface` and the amber and cream glyphs on espresso discs. It does not pin the cream cup (12.8:1 dark, **1.2:1 light**) or the amber bean (6.7:1 dark, **2.3:1 light**) on the `Surface` rows of the title screen. The app is always dark (ADR 0040). The light values are a fallback, but the checks keep both appearances so that a light mode needs no new art. These two pairings would fail that rule.

### Inventory

**History (before M14-T43):** the state below, with single-scale 256 px PNGs, is the audit of 2026-12-09; since M14-T43 every `Icon*` is an SVG template (see section 2 "Format").

"Template" means the call site draws it with `.renderingMode(.template)`. "Original" means the PNG's own colours show. Sizes are points at the default text size. Every art file is a single-scale 256 x 256 PNG with no rendering intent, except where noted.

| Icon | Source | Where used | Style (measured) | Tint today | Rendering | Size | What is inconsistent |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `IconSettings` (gear) | art | title screen gear; "Open Settings" pills (nearby permission, camera denied) | outline, 0.5 pt (thinnest) | cream, the PNG's own colour, on the marble plate; pill colour in pills | original on the title screen, template in pills | 26 fixed (title screen), 30 scaled (pill) | thinnest stroke of the set; colour by file, not by token; does not scale with Dynamic Type |
| `IconAppBean` | art (the app icon) | "Cupmark" plate, title screen | full-colour square, two colours | own colours | original | 28 to 40 scaled | correct as it is: a brand mark, but named like a recolourable icon |
| `IconSeal` | art | "More Artisans" row; verified bean line (bean detail) | outline, 0.7 pt | `Accent` | template (`ThemeRowIcon`, `ThemeGlyph`) | 24 / 22 | two meanings (artisan, verified) |
| `globe` | SF Symbol | the globe of the "More Artisans" bar; a website link (catalogue record); origin fact (coffee page) | SF outline, Regular | `Accent` (bar), `TextSecondary` (fact) | system | `.title3` (about 22) | heavier than the art beside it; sized by font, not by the row's slot |
| `IconGroup` | art | "Rankings and community numbers"; welcome sheet; onboarding | outline, 0.85 pt | `Accent` | template | 24 | fine on its own |
| `IconCupShot` | art | "Your Brew Shots" row; Brew Shot pill; viewer link; onboarding; account deletion list | outline, 0.9 pt | **cream (own) on the row**, pill colour in the pill, `Accent` elsewhere | **original on the row**, template elsewhere | **28** on the row, 24 elsewhere | the only cream row icon on `Surface`; unchecked pairing (1.2:1 light) |
| `IconBeanAmber` | art | "All bags" row; nearby tile badge; bean badge (sign in, onboarding, deletion); header disc default (most form headers); collapsible header; Explore headers; Add to Shelf pill; lookup cards; viewer link; rating beans | solid | **amber (own)** on rows, badges, discs and ratings; pill colour in the pill; `Accent` on cards | original almost everywhere, template in pills and cards | 28 (row), 28 (badge on nearby), 28 to 44 (disc), 56 to 96 (badge) | the only solid row icon; amber on `Surface` is unchecked (2.3:1 light); five meanings |
| `IconBeanCream` | art | not used | solid | cream | none | none | dead colour copy |
| `IconStatistics` | art | Statistics header disc; averages, criteria, methods headers (Explore, bag) | outline, 0.55 pt | **amber (own)** | original | 28 to 44 | amber on a disc, while the star and gallery discs are cream |
| `IconStatisticsCream` | art | not used | outline | cream | none | none | dead colour copy |
| `IconScan` / `IconScanDark` | art | scan tile and first-run tile (by colour scheme); scanner message cards; label photo "take" | outline, 0.8 pt | cream or espresso by **file** on the tile; `Accent` on cards | original on the tile, template on cards | 40 % of the tile; 40 to 72 (card) | colour picked by choosing a file in code |
| `IconGallery` | art | photo viewer header disc; empty gallery card | outline, 0.6 pt | cream (own) on the disc, `Accent` on the card | original / template | 28 / 40 | thin |
| `IconAddBrew` | art | Add Brew pill; recipe "Brew" pill; bag action "Brew"; viewer link "recipe" | outline, 1.1 pt | pill colour, `OnAccent`, `Accent` | template | 30 (pill), 22, 24 | fine |
| `IconStar` / `IconStarFill` | art | brew list rated/unrated; Explore rankings header disc; onboarding; default-bag mark on the shelf | outline 0.8 / solid | `Accent`, `TextSecondary`; **cream (own) on the rankings disc**; cream template on the bag mark | template; original on the disc | 18, 24, 28, 12 | fine as a pair; the disc is the only cream original among amber discs |
| `IconBookmarkFill` | art | brew list "recipe" line | solid, narrow (52 % wide) | `TextSecondary` | template | 18 | optically smaller than its neighbours |
| `IconWarning` | art | every error line (about 30 places); error message cards | outline, 0.95 pt | `ErrorText` (inherited) | template | 16 to 22, 36 | fine |
| `IconCloudIssue`, `IconCloudSlash` | art | sync issue lines and row; lookup "unavailable"; offline errors; onboarding | outline, 0.7 pt | `ErrorText`, `Accent`, and **unset** on the title screen's sync row | template | 16 to 22 | the sync row's glyph has no explicit colour (not verifiable without a device) |
| `IconClock`, `IconHourglass`, `IconHand`, `IconLock`, `IconClear` | art | saved offline, daily limit; limit reached, trial banner; rejected; read-only, onboarding, upgrade; clear buttons | outline 1.0 / 1.6 / solid / solid / 0.9 | the colour of the line or control | template | 16 to 22 | hourglass is twice as heavy as the clock; hand and lock are solid among outlines |
| `IconShare`, `IconSignOut`, `IconDeleteAccount`, `IconTrash`, `IconList` | art | Settings rows (export, feedback, methods, what's new, sources, sign out, delete account, remove other accounts); delete buttons | outline, 0.8 to 1.2 pt | `Accent`; system red for delete | template (`ThemeGlyph`) | **22** | 22 pt in Settings, 24 pt elsewhere; share for two things, list for three |
| `IconPlay`, `IconStop`, `IconReset` | art | timer pills; welcome video row; bag "Repeat" tile; nearby "Try again" pill | solid, solid, outline 1.0 | pill colour, `Accent` | template | 30, 24, 22 | reset used for repeat and retry |
| `IconRoasterMark` | art (vector-like PNG, 1x/2x/3x, **template intent**) | nearby strip coffeeDB tile; roaster page header; "More Artisans" Apple Maps rows | outline, 2.6 pt (heaviest) | `Cream` on an espresso badge | template | 20 + 6 padding (badge), 23 in a 42 tile | the only set done right; two meanings by screen; two badge sizes |
| `LogoCoffeeDBMarkWhite` | supplied brand file (3x only) | "More Artisans" and pick-list rows from coffeeDB | white logo | its own white | original (correct, never recoloured) | 14 high in a 42 tile | named `Logo`, not covered by any rule; needs to stay untouched |
| `chevron.right`, `.left`, `.down`, `.up.chevron.down` | SF Symbol | rows, carousel arrows, collapsible headers, menus | SF | `Accent` (own rows), `TextPrimary` (carousel), grey system (system cells such as "Rankings") | system | `.body` semibold, `.headline` | grey system chevron on one title row (fixed by M14-T40) |
| `checkmark`, `checkmark.circle(.fill)`, `circle`, `largecircle.fill.circle` | SF Symbol | chips, pick lists, bag choice, checklists | SF | `Accent` | system | `.footnote` bold to `.title3` | fine (kept system symbols, M2-T80) |
| `camera`, `camera.fill`, `photo`, `photo.on.rectangle` | SF Symbol | photo sections, own-photo button | SF | `Accent`, `OnAccent`, `TextSecondary` | system | `.body` to `.title3` | fine (beside the system camera, M2-T80) |
| `info.circle`, `questionmark.circle` | SF Symbol | info buttons; welcome row in Settings; unverified bean | SF | `Accent`, `TextSecondary` | system | `.body`, `.footnote` | the welcome row is a row icon drawn as an SF Symbol at `.body` |
| `sparkles`, `creditcard`, `arrow.clockwise` | SF Symbol | Settings subscription rows (plans, manage, restore); retry buttons | SF | `Accent` | system | `.body` (about 17) | heavier and smaller than the 22 pt art rows directly above and below |
| `sparkle`, `note.text`, `map`, `square.and.pencil`, `pencil` | SF Symbol | What's new lines; nearby note button; place sheet; note row; bag name edit | SF | `Accent` | system | `.body` | fine as SF; no art equivalent |
| `leaf`, `drop`, `flame`, `globe`, `circle` | SF Symbol | coffee page facts | SF | `TextSecondary` | system | 24 wide | fine (inline family) |
| `cup.and.saucer` | SF Symbol | catalogue picture placeholder; repeat row | SF | `TextSecondary` | system | `.title3` | a second cup drawing next to `IconCupShot` |
| `barcode.viewfinder`, `wrench.and.screwdriver`, `externaldrive.badge.exclamationmark`, `person.crop.circle.badge.exclamationmark` | SF Symbol | scanner button, message cards | SF | `Accent` | system | `.largeTitle` (about 34) | hero icons are 34 pt as SF and 40 pt as art |
| `arrowtriangle.up.fill` | SF Symbol | roast scale and pick-list markers | SF | `TextPrimary` | system | `.caption2` | a data marker, not an icon (out of scope) |
| `bag`, `arrow.backward(.to.line)`, `arrow.forward` | SF Symbol | accessibility actions of a bag tile (never drawn) | SF | none | system | none | out of scope (not drawn) |
| `apple.logo` | SF Symbol | Sign in with Apple button | SF | Apple's | system | Apple's | brand mark (Apple's rules) |
| Rating beans (`BeanGlyph`) | `IconBeanAmber` twice | rating control | solid, empty = grey 35 % | amber (own), grey by `saturation(0)` | original | per row | a data mark, amber on `Surface` unchecked in light |
| Emoji | none | none | none | none | none | none | none in Swift or the string catalogue (checked) |
| Nearby photos, bag art, pills, marble | art | backgrounds and pictures | photographic | none | original | none | pictures, not icons (out of scope) |

## 2. The icon system

### One view, seven families

Every icon is drawn by one view, `ThemeIcon(_ icon: ThemeIcon.Source, family: ThemeIcon.Family)`, in `ios/Cupmark/Theme/ThemeIcon.swift`. The source is `.art(Theme.Icon)`, a typed asset name, or `.system(String)`, an SF Symbol. The family decides the tint, the size, the scaling and the accessibility. A call site never sets an icon's colour or frame itself. `ThemeRowIcon`, `ThemeGlyph`, `ThemeBeanBadge`, the disc of `ThemeBeanFormHeader`, the art of `ThemeMessageCard`, the icons of `TitlePillLabel` and `ThemePillLabel`, `CatalogueSourceMark` and `CatalogueRowSourceMark` become thin wrappers over `ThemeIcon`, or are replaced by it.

| Family | What it is | Tint (light / dark) | Contrast (light / dark) | Size at default text | Scales with | Cap |
| --- | --- | --- | --- | --- | --- | --- |
| **row** | the leading icon of a row or a link on a card (navigation rows, Settings rows, viewer links, welcome and deletion lists, onboarding lines) | `Theme.accent` (`AccentColor` `#6B4428` / `#E0B27E`); disabled `Theme.textSecondary` | on `Surface` 8.20 / 8.36; disabled 7.99 / 7.52 | 24 pt drawing in a 28 pt wide slot, so titles line up whether the drawing is narrow or wide | `.body` | 44 |
| **inline** | an icon inside a line of text: status, warning, offline, rated, recipe, facts | the colour of its line: `Theme.textSecondary`, `Theme.errorText`, `Theme.accent` or `Theme.textPrimary`, never one of its own | the line's text pairing (for example `ErrorText` on `Surface` 7.14 / 7.97) | 16 (`.footnote`), 18 (`.subheadline`), 22 (`.body`) | the line's text style | 2x base |
| **control** | an icon inside a pill, button, chip or action tile | the control's content colour: `Theme.cream` on the dark pill, `Theme.espresso` on the amber pill, `Theme.onAccent` on a filled accent tile, `Theme.accent` on an outlined one | the control's text pairing: 10.5 (dark pill), 5.2 (amber pill), 8.20 / 9.52 (`OnAccent` on `Accent`), 8.20 / 8.36 | 30 (title pill, `TitlePillMetrics`), 22 (action tile), 18 (compact capsule) | `.headline` / `.body` / `.footnote` | as `TitlePillMetrics`; 2x base |
| **plate** | an icon standing on an espresso plate over the marble or a picture: the gear, header discs, bean badges, the default-bag star, the scan tile glyph | `Theme.cream` | on opaque `Espresso` 13.45 / 13.45; on the marble plate 8.67 worst pixel | gear 24 on a 40 circle; disc 28; badge 56; mini 12 on 20 | gear: fixed (the top row is fixed, M2-T64) plus the Large Content Viewer; disc `.title2`; badge `.title` | disc 44; badge 96 |
| **hero** | the picture at the top of a message card | `Theme.accent` | on `Surface` 8.20 / 8.36 | 40 pt for art **and** SF Symbols (SF drawn in the same 40 pt frame, not `.largeTitle`) | `.largeTitle` | 72 |
| **source** | where a record comes from, at the start of a row or a tile | the tile is opaque `Theme.espresso`; the roaster drum is `Theme.cream`; the coffeeDB mark keeps its own white | 13.45; white on `Espresso` 16.98 | one tile: 42 pt (14 x 3, the coffeeDB clear-space rule), glyph 55 % of the tile | `.footnote` | 1.6x |
| **brand** | a mark that is never recoloured, redrawn or stretched: the app's bean (`IconAppBean`), the coffeeDB mark (`LogoCoffeeDBMarkWhite`), Apple's logo in the sign-in button | its own colours | measured per mark (`White coffeeDB mark on its espresso tile`, already pinned) | per mark | per mark | per mark |

One more kind of mark is not an icon family. The **rating beans** are a data mark: the shape is the scale and the fill is the value. They keep amber, as a token. A new colour set `Amber` replaces the amber pixels of the file: light `#94560F` (5.66 on `Surface`, 4.94 on `FormBackground`) and dark `#E8942A`, the amber of today (6.71 on `Surface`, 7.64 on `FormBackground`, 7.04 on `Espresso`). The bean is drawn as a template in `Theme.amber`. The empty bean is `Theme.textSecondary` at 35 %, which is decoration (the value is in the label). After this, amber means only three things: the main action (the amber pill), the score (the rating beans) and the app's own mark. No other icon is amber.

**Why cream on plates and caramel on cards.** Plates sit over the marble or a photo, so their glyph needs the colour with the most room: cream, 8.67 even over the lightest marble pixel. Caramel (`Accent`) on the marble plate falls to 5.65 dark and 1.29 light. Amber falls to 4.53 dark, the margin that M2-T79c already rejected. Cards are `Surface`, where `Accent` is the tint of every link, chevron and score (ADR 0032). Under these rules a person sees cream on dark plates and caramel on cards, and amber only where something is pressed or scored. Today all three appear in one column.

### Chevrons and other kept SF Symbols

Chevrons stay system symbols: `chevron.right`, `.body.weight(.semibold)`, `Theme.accent`, on every row that opens a screen. After M14-T40, no system cell draws its grey chevron on the title screen. The symbols that M2-T80 kept for good reasons stay: the check marks, the camera and photo symbols beside the system camera and photo picker, `info.circle`, `questionmark.circle`, the swipe actions, `apple.logo` and the data markers. They go through `ThemeIcon(.system(...), family:)` wherever they are drawn as an icon, so they get the same tint and slot as the art. The swipe actions and the accessibility actions stay plain `Image(systemName:)`, because the system draws them.

### When art, when an SF Symbol

- **Art (our own drawing)** for a coffee concept that SF Symbols do not have, or show wrongly: the bean, the roaster drum, Add Brew (the pour-over), the Brew Shot (cup and lens), the scan of a bag, statistics as we draw them, and the gallery. In M14-T43 every art icon, not only these, is redrawn in one style (section 6, option A).
- **SF Symbol** for system concepts the person knows from iOS: chevrons, check marks, the camera and photo picker, info, share sheet, the destructive trash in swipe actions, and anything that sits beside a system control.
- **Never** both for the same concept. Today the cup appears as both `cup.and.saucer` and `IconCupShot`. M14-T42 removes `cup.and.saucer` and uses `IconCupShot`. With option A (owner, 2026-12-09) no art icon becomes an SF Symbol: the kept SF Symbols are only those named in this section and in the one-meaning table.
- **One meaning per icon, one icon per meaning.** The table below is binding for M14-T42 and M14-T43. M14-T42 applies it with the icons the app already has; M14-T43 redraws every art icon in it, one drawing per row.

| Meaning | Icon | Replaces |
| --- | --- | --- |
| a bag, your bags, a coffee | `IconBean` (template) | unchanged |
| a roaster: a place Apple Maps found (no catalogue record) | `IconRoasterMark` in a source tile | the amber bean on the nearby tile |
| a coffeeDB record | `LogoCoffeeDBMarkWhite` in a source tile | the roaster drum on the nearby strip and the roaster page header (see "decided by the lead" below) |
| a coffee house (coffee bar) Apple Maps found | `IconCoffeeHouse` in a source tile (M14-T53, owner 2026-12-10: "a cup shall be a coffee house" and "I want an extra icon": a plain cup with a handle, a saucer and two curls of steam, no lens, so `IconCupShot` keeps its one meaning, the Brew Shot) | the amber bean on the nearby coffee shop tile |
| More Artisans (roasters) | `IconRoasterMark` (row family), the same meaning: a roaster | `IconSeal` |
| verified | `IconSeal` | unchanged |
| reset the timer | `IconReset` | unchanged |
| repeat a brew | `arrow.clockwise`, the system symbol already used for repeat and retry | `IconReset` on the bag's "Repeat" tile |
| try again | `arrow.clockwise` | `IconReset` on the nearby "Try again" pill |
| export | `IconShare` | unchanged |
| feedback | `bubble.left` (system) | `IconShare` |
| brew methods | `IconAddBrew` | `IconList` |
| what's new | `sparkle` (system, as the What's new screen) | `IconList` |
| sources (the credits) | `text.book.closed` (system) | `IconList` |
| the brew list, pick from a list | `IconList` | unchanged |

### Asset conventions

- **Two prefixes, two rules.** `Icon*`: a one-colour template, which may be recoloured. Its `Contents.json` has `"properties": { "template-rendering-intent": "template" }`, so the asset itself decides and a forgotten `.renderingMode` can no longer show the file's colour. `Brand*`: never recoloured, with `"template-rendering-intent": "original"`. M14-T42 renames `IconAppBean` to `BrandAppBean` and `LogoCoffeeDBMarkWhite` to `BrandCoffeeDBMarkWhite`. The coffeeDB file itself stays byte for byte as supplied.
- **One drawing per concept.** No colour or appearance in a name (no `Amber`, `Cream`, `Dark`, `White` after `Icon`). M14-T42 merges and deletes:
  - `IconBeanAmber` and `IconBeanCream` become `IconBean`.
  - `IconStatistics` and `IconStatisticsCream` become `IconStatistics`.
  - `IconScan` and `IconScanDark` become `IconScan`.

  The kept file is drawn in one flat colour; its colour does not matter, because the intent is template.
- **Filled twins** take SF's suffix: `IconStarFill` beside `IconStar`. A fill is used only for the selected or "on" state of a pair, and for the rating bean.
- **Format (option A, owner 2026-12-09).** Before M14-T43 every `Icon*` was a single-scale 256 px PNG (history): soft, not vector, one per colour. After M14-T43 every `Icon*` set holds one **SVG** drawing with `"preserves-vector-representation": true` and `"template-rendering-intent": "template"` in `Contents.json`, single scale (`"scale"` absent). The asset catalogue has accepted SVG with preserved vector data since Xcode 12 and iOS 13; the app's minimum is iOS 17 (`IPHONEOS_DEPLOYMENT_TARGET = 17.0`) and the Mac has Xcode 27.2, so no PDF fallback is needed. One colour: every path filled or stroked with one colour (black), no gradients, no opacity, no embedded raster, no text, strokes outlined to fills in the exported file (the asset catalogue renders SVG fills reliably; outlining removes the dependence on stroke rendering). A plain vector image does not follow Bold Text; if the design agent can export the same drawing as a custom symbol (`.symbolset`, SF Symbols template, Regular weight) it may choose that format instead, for all icons or none, decided at the preview stage and stated on the sheet.
- **Grid (option A).** 24 pt artboard (`viewBox="0 0 24 24"`), 2 pt clear on every side (drawing area 20 pt), stroke 1.5 pt with round caps and round joins, corners radius 1.5 pt where a corner is drawn, one optical size (a circle fills the 20 pt area, a square 18 pt, a tall or wide shape is centred on the same visual weight, checked by eye against `chevron.right` and `globe` on the sheet). Outline style throughout; a fill only for the "on" twin of a pair (`IconStarFill`, `IconBookmarkFill`), the media glyphs play and stop, and the rating bean. No interior detail under 1.5 pt (the hole in today's `IconHand` and the seal's ribbon edge are below it). The existing PNGs are only a reference for what each icon means, never traced.
- **Brand marks are never redrawn.** `BrandAppBean` and `BrandCoffeeDBMarkWhite` keep their files and their own colours.
- **Typed names.** `Theme.Icon` is an enum of the `Icon*` assets. A raw `"Icon..."` string appears only in `ThemeArt.swift`.

## 3. What changes, icon by icon

**M14-T42: tint, size and the view. No new art.**

| Icon / place | Today | Becomes |
| --- | --- | --- |
| Gear, title screen | cream from the file, 26 pt, not scaled | plate family: cream token, 24 pt on the 40 pt circle, Large Content Viewer |
| Cup, "Your Brew Shots" | cream from the file, 28 pt | row family: caramel, 24 pt in the 28 pt slot |
| Bean, "All bags" | amber from the file, 28 pt, solid | row family: caramel, 24 pt |
| Seal, "More Artisans" | caramel, 24 pt | roaster drum, row family (one meaning per icon) |
| Globe | SF at `.title3`, caramel | SF through `ThemeIcon(.system("globe"), family: .row)`: same slot as the row icon, caramel |
| Group, "Rankings" | caramel, 24 pt | unchanged (row family) |
| "Cupmark" bean | the app icon | brand family, renamed `BrandAppBean`; unchanged look; on the title plate (bean and signature) |
| Handwritten name, title plate and sign-in header | white signature, 30 to 40 pt on Home, 56 to 84 pt at sign-in | brand family `BrandSignature` (M14-T51, ADR 0096): the picture as it is, never recoloured, only `BrandSignatureView` draws it |
| Nearby tile badge | amber bean on espresso, 28 + 4 | source tile, 42 pt: roaster drum for Apple Maps places, coffeeDB mark for coffeeDB records |
| Roaster page header mark | drum on 20 + 6 badge | source tile, 42 pt, coffeeDB mark (the page is a coffeeDB record) |
| Trial banner hourglass | inherits; capsule at `Accent` 20 % | inline family in the line's `TextPrimary` (unchanged look, made explicit) |
| Sync issues row cloud | `ThemeGlyph`, no colour set | row family, caramel (the count stays the value) |
| Settings rows | `ThemeGlyph` 22 pt caramel; subscription SF at `.body`; some rows without an icon | row family, 24 pt in the 28 pt slot, every row has one (table "Settings" below) |
| Header discs (bean, statistics, gallery, star) | amber and cream from the files | plate family: cream on espresso |
| Bean badges (sign in, onboarding, deletion) | amber from the file | plate family: cream on espresso |
| Scan tile, first-run tile | cream or espresso file by colour scheme | `IconScan`, row family (caramel on `Surface`); the tile is a `Surface` card |
| Message card SF heroes | `.largeTitle` (about 34) | hero family: 40 pt frame like the art |
| Rating beans | amber file, grey by desaturation | `IconBean` template in `Theme.amber`; empty `TextSecondary` at 35 % |
| Delete icons | system red, 3.44:1 light (documented exception) | unchanged in M14-T42; the lead's recommendation is `ErrorText` (7.14 / 7.97), but the owner asked to keep the system red (M2-T80), so it stays until the owner says otherwise |
| `cup.and.saucer` placeholders | SF | `IconCupShot` (inline / hero family) |
| `IconBeanCream`, `IconStatisticsCream`, `IconScanDark` | dead or colour copies | deleted |

**M14-T43 (option A, owner 2026-12-09): one drawing style.** Every art icon is redrawn on the grid above, the six coffee concepts first (bean, roaster drum, Add Brew, Brew Shot, scan, gallery), then the rest. Today's weakest are the gear, statistics, gallery and seal (strokes 0.5 to 0.7 pt) and the hourglass (1.6 pt). Hand and lock become outlines; stop, play, the filled star and the bookmark stay filled (on-state or media glyphs, as in SF). The bookmark gets the common optical size and the roaster drum the 1.5 pt stroke.

## 4. Before and after

### Title screen rows (375 pt wide; `c` cream, `k` caramel, `a` amber; `|` screen edge)

Before (the owner's screenshot):

```
|  [a-bean Cupmark]                       (c gear 26) |   plate: brand bean, cream gear (file colour)
| ( k seal  Weitere Artisan Röstereien  |  k GLOBE  ) |   art 24 + SF .title3: two weights, two sizes
|   ...                                               |
| ( k grp  Ranglisten und Community-Zahlen       > ) |   caramel art 24, grey system chevron
|   [ c CUP  Deine Brew Shots                 k> ]    |   cream file colour, 28 pt
|   [ a BEAN Alle Packungen                   k> ]    |   amber, solid, 28 pt
```

After (M14-T40 layout plus M14-T42 icons):

```
|  [BrandAppBean Cupmark]                 (c gear 24) |   brand unchanged; plate family cream
|  [ k drum Weitere Artisan Röstereien  k> | k globe ] |   row family: one slot, one tint, one weight
|   ...                                               |
|  [ Community  ------------------------------------ ] |
|  [ k grp  Ranglisten und Community-Zahlen       k> ] |   row family
|  [ Deine Sammlung  ------------------------------- ] |
|  [ k cup  Deine Brew Shots                      k> ] |   row family, 24 in a 28 slot
|  [ k bean Alle Packungen                        k> ] |   row family, same bean as a template
       ^ every row icon: caramel, 24 pt, same left edge (32 pt), titles at 72 pt
```

Nearby strip tiles: before, an amber bean (an Apple place) or a cream drum (a coffeeDB place), in two badge sizes. After, one 42 pt espresso source tile: a cream drum for Apple places, the white coffeeDB mark for coffeeDB records.

### Settings

Before (read from `SettingsScreen.swift` and `SubscriptionSettingsSection.swift`):

```
[ Deine Daten -------------------------------- ]
  k list(22)  Brühmethoden                  >
  (none)      Röstereien in der Nähe     [toggle]
  (none)      Foto-Backup                [toggle]
  k share(22) Exportieren               >
  a trash     Andere Konten entfernen        (red)
[ Datenschutz ------------------------------- ]
  (none)      Beitragen                  [toggle]
  (none)      Notizen                       >
  k signout   Abmelden
  red person  Konto löschen                 >
[ Abo --------------------------------------- ]
  k sparkles(SF .body) Pläne
  k creditcard(SF)     Abo verwalten
  k arrow.clockwise    Käufe wiederherstellen
  k info.circle        Willkommen
[ Über -------------------------------------- ]
  k list(22)  Was ist neu                   >
  k play      Erklärvideo
  k list(22)  Quellen                       >
  k share(22) Feedback                      >
```

After (every row has a row-family icon, 24 in a 28 slot, caramel; destructive rows keep the red word and the red icon until the owner decides; titles line up):

```
[ Deine Daten -------------------------------- ]
  k AddBrew   Brühmethoden                  >
  k drum      Röstereien in der Nähe     [toggle]
  k gallery   Foto-Backup                [toggle]
  k share     Exportieren                   >
  r trash     Andere Konten entfernen
[ Datenschutz ------------------------------- ]
  k group     Beitragen                  [toggle]
  k lock      Notizen                       >      (private notes: the lock says "only on this phone")
  k signout   Abmelden
  r person-   Konto löschen                 >
[ Abo --------------------------------------- ]
  k sparkles  Pläne                              (SF through ThemeIcon, row slot)
  k creditcard Abo verwalten
  k arrow.clockwise Käufe wiederherstellen
  k info.circle Willkommen
[ Über -------------------------------------- ]
  k sparkle   Was ist neu                   >
  k play      Erklärvideo
  k book      Quellen                       >
  k bubble    Feedback                      >
```

The toggles keep the system's switch, tinted `Accent` as today. Their row icon is decoration. The switch carries the state.

## 5. Accessibility

- **Decorative by default.** Every `ThemeIcon` is `Image(decorative:)` (art) or `.accessibilityHidden(true)` (SF), and does not take touches. The control around it has the label, which is its visible text. No label or identifier changes.
- **Icon-only controls** have an explicit label on the control, not on the image: the gear ("Settings") and the globe ("Explore all"), as today. They are the only icon-only controls on the title screen. Both get `.accessibilityShowsLargeContentViewer` with their label, so a long press at accessibility sizes shows the large version. The gear's top row does not grow (M2-T64), and the globe's slot is capped.
- **Dynamic Type.** Every family scales with `@ScaledMetric` relative to the text style it sits with, and has a cap, so an icon never outgrows its row. At accessibility sizes a row's icon stays at the leading edge, centred on the first line of the title, which may wrap. The 28 pt slot scales with the icon, so titles still line up.
- **Bold Text.** The art does not follow Bold Text, while the SF Symbols beside it do. Plain SVG images (M14-T43) do not either; only the custom-symbol format would (section 2, "Format"). If the set stays plain SVG, this stays a known gap, named on the preview sheet for the owner.
- **Not by colour alone.** A warning is the warning shape and the words, a rated brew the filled star and the label, a disabled row the trait and `TextSecondary`. No family uses colour as the only signal. Amber appears only on the score and the main action, both of which also say what they are in words.
- **Contrast.** Every family's tint is a pairing checked in both appearances by `scripts/check-ios-colours.mjs` (section 2). The icon pairings that were never checked (cream and amber on `Surface`) disappear. Their replacements are already pinned pairings.
- **Smart Invert.** Brand marks get `accessibilityIgnoresInvertColors()`, so the coffeeDB mark and the app bean are not inverted. Templates invert with the text, which is correct.
- **Reduce Transparency.** Plate glyphs sit on the opaque espresso when the plate turns opaque (as today). Cream on opaque espresso is 13.45.

## 6. One drawing style (M14-T43): option A, decided by the owner on 2026-12-09

M14-T42 fixes colour, tint and size, the larger part of the feedback, with no new art. The remaining difference is the drawing itself: the strokes vary from 0.5 to 2.6 pt, some icons are solid and others outlines. Two options were put to the owner: **A**, our own set, every art icon (about 30) redrawn in one style; **B**, SF Symbols for system concepts and our own symbols only for six coffee concepts (the designer's recommendation). **The owner chose A on 2026-12-09.** The app keeps its own iconography, as asked on 2026-11-30 (M2-T80); the SF Symbols stay only where section 2 keeps them.

What A means:
- **Who and how.** An Opus design agent draws the set as SVG on the grid of section 2 (one stroke weight, one cap and corner style, one optical size, one colour, template rendering), one drawing per row of the one-meaning table. The six coffee concepts come first (bean, roaster drum, Add Brew, Brew Shot, scan, gallery), so the owner sees the character of the set early; then the generic ones. Today's PNGs are a reference for meaning only.
- **Preview before replacement.** The agent first commits a contact sheet, `docs/design/icon-set-preview.html` (self-contained, with the SVGs inline, plus a PNG render for GitHub), showing every new icon at 16, 24 and 32 pt, in each family's tint on its ground in both appearances: caramel on `Surface`, cream on opaque `Espresso` and on the marble plate, the pill colours, `ErrorText` and `TextSecondary` on `Surface`. The sheet also shows the old icon beside each new one, and the SF Symbols that remain (`chevron.right`, `checkmark`, `camera`, `info.circle`, `arrow.clockwise`, `bubble.left`, `sparkle`, `text.book.closed`, `globe`) at the same sizes, so the weights can be compared. **The owner approves the sheet (a `human` issue) before any asset is replaced.** Changes the owner asks for go back to the sheet first.
- **Then the assets.** Each `Icon*` set's PNG is replaced by its SVG (section 2, "Format"), under the same name, so `Theme.Icon`, `ThemeIcon` and the checks of M14-T42 apply unchanged. No call site changes for the redraw.
- **Order.** M14-T42 (view, families, tints, sizes, asset intents, checks) first; M14-T43 draws and the preview goes to the owner, which can run in parallel with T42 because it touches no Swift and no asset (only `art/icons/` and `docs/design/`); the assets are replaced only after the owner approves and T42 is merged.
- **Cost.** No cloud cost; the drawing is agent work, no paid image service (fal.ai is not needed for vector line icons).

## 7. Decided by the lead (ADR 0014, no cloud cost)

Recorded in the addendum of ADR 0032 of 2026-12-09:
- the seven families and their tints
- amber only for the main action, the score and the app's mark
- the `Icon*` / `Brand*` rule
- one meaning per icon
- the source tile

Decided by the owner on 2026-12-09: option A of section 6 (our own set, redrawn in one style, preview approved before assets are replaced).

Two points need a fact checked or are the owner's to veto at the phone check:
1. Using the coffeeDB mark on the nearby strip and the roaster page header. M7-T140 already bundles and shows it on rows. Its licence note in `ios/README.md` must cover these places too; if it does not, the drum stays there and Apple places get the bean as today. Settled by M14-T53 (owner, 2026-12-10: "please use three different icons. Apple and CoffeeDB roasters: you have the icon"): the switch is on, a coffeeDB roaster wears coffeeDB's mark on the rows, the strip and its page header, an Apple Maps roaster the drum and a coffee house its own plain cup (`IconCoffeeHouse`, the 30th drawing of `art/icons/`), all through one view (`PlaceSourceMark`, `Catalogue/CatalogueSourceMark.swift`) in the same source tile. The licence note in `ios/README.md` covers the strip tile and the roaster page header, so `markCoversStripTilesAndPageHeader = true` stays: confirmed by the lead 2026-12-10, reviewer agrees.
2. The delete icons stay system red. The `ErrorText` recommendation is written down, not applied.

## 8. How it is checked (M14-T42)

- Script test (`scripts/ios-art-icons.test.mjs`):
  - Outside `Theme/ThemeIcon.swift`, no Swift file draws an `Icon*` asset itself (`Image(` or `Image(decorative:` with `Theme.Art.icon*`, `Theme.Icon` or an `"Icon` literal), and no `ThemeIcon(` is followed by its own `.foregroundStyle` or `.frame` in the same expression.
  - Every `Icon*.imageset` has `template-rendering-intent` `template`, and every `Brand*.imageset` has `original`. No image set name contains `Amber`, `Cream`, `Dark` or `White` after `Icon`.
  - The list of brand marks in the test equals the `Brand*` sets in the catalogue.
  - In the title screen's files and `Settings/`, `Image(systemName:` appears only for the chevrons (inside `ThemeIcon` or the navigation row view).
- `scripts/check-ios-colours.mjs`:
  - a list `ICON_FAMILIES` with each family's tint and ground, checked at 4.5:1 in both appearances; the test fails when a family in `ThemeIcon.swift` has no entry.
  - new pairings: `Amber` on `Surface` and on `FormBackground`; cream plate glyph on opaque `Espresso` and on the marble plate (existing numbers, new labels).
  - the amber-on-espresso disc and badge pairings are removed, because nothing amber stands on a disc any more.
  - `ThemeColourTests` mirrors this.
- Unit test `ThemeIconTests`: each family's base size, text style, cap and tint token. The slot of the row family is 28 at the default size.
- The owner's phone check (a `human` issue):
  - on the title screen and in Settings, every row icon has the same colour and size and the titles line up;
  - no amber icon is left except the rating beans and the Add Brew pill;
  - the gear and the header discs are cream;
  - the nearby tiles show one tile size;
  - one look at the largest text size and with Bold Text.
