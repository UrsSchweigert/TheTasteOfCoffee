# Country map and flags (M7-T133)

Status: built (M7-T133); see "As built" at the end. Mock-up: `country-map-mockup.html` (open in a browser; light and dark side by side).

Today the screen is `RoasterCountryListScreen` (`ios/Cupmark/Catalogue/CataloguePickScreens.swift`): a `List` in letter sections with an A to Z index on the marble background, one `Button` per country (`catalogue-country-<countryID>`). Rows come from `GET /roaster_countries` (`RoasterCountry`: `country_id`, `label`, `country_code` = ISO 3166-1 alpha-2, lower case). No new data, no new endpoint, no contract change.

Paid rule (ADR 0093): the list is a CoffeeDB route. Free and expired people already get only the locked state and never reach this screen, so the map adds no new request and nothing for them to see. The map is drawn only inside the loaded state.

## 1. The map, without an SDK (invariant 7)

- Source: Natural Earth "Admin 0 - Countries", 1:50m scale (owner, 2026-12-18: the finer outline). Public domain (no credit required; we credit it anyway in the app's licence page: "Map outlines: Natural Earth, public domain"). Not MapKit, not a web view: pure SwiftUI `Path`.
- Shipped form: one small JSON file `WorldOutline.json`, made once by a script in `scripts/` (kept in the repo, with the Natural Earth download URL and its checksum) and committed. Not generated at build time, so the build needs no network or tools. Shape: `[{ "cc": "de", "polys": [[[x,y],...], ...] }]`, coordinates already projected (equirectangular, or Natural Earth's own simple Robinson look) into a 0...1000 by 0...500 box, rounded to integers, simplified (Douglas-Peucker) to about 3,000 to 4,000 points in total. Expected size 40 to 70 KB, about 20 KB zipped in the app.
- Loaded once, in a background task, into `[String: Path]` keyed by lower-case alpha-2 (the same form as `country_code`). Paths are scaled to the view by a transform, not rebuilt.
- Colours (existing theme only, no new colour sets): the map sits on a `marblePlate`-style espresso plate (`Theme.espresso`; opaque with Reduce Transparency). Land without roasters: a muted brown, `TextSecondary` at 25 percent. Land with roasters (in the list): `Theme.accent`. Countries on screen in the list right now: `Theme.amber`, with a thin cream outline so it does not rely on colour alone.
- Tap to country: hit test the tap point against the paths of countries that are in the list (`Path.contains`, at most about 80 paths, on the main actor, cheap). Land that is not in the list is not tappable. A hit sets the same `country` state the list uses, so it opens the roasters of that country, exactly like a row tap. Small countries get a minimum tap radius of 22 pt by checking the nearest centroid within that radius if no path was hit.
- Countries in the list but missing from the outline (110m drops small states and islands, for example Singapore, Malta, Maldives, Mauritius): drawn as a dot at a coordinate kept in the same JSON (`"dots": [{ "cc": "sg", "x": ..., "y": ... }]`, a few dozen, from Natural Earth's populated places or centroid data). If a country has neither outline nor dot, it appears only in the list, which is always complete. Countries in the outline but not in the list stay grey.
- Credit: one line in the licence page, and the CoffeeDB credit under the list stays as it is.

## 2. Flags

Emoji regional-indicator flags, built from `country_code`: each letter a-z maps to the scalar U+1F1E6 + (letter - a). Two scalars make the flag, rendered by the system's Apple Color Emoji font. Needs no network and no image assets.

- Licence: the glyphs are part of iOS; we ship nothing, so nothing to credit.
- Look: consistent, good quality, scales with Dynamic Type if the `Text` uses a text style (for example `.title3`). At accessibility sizes it stays on one line left of the name.
- VoiceOver: the flag `Text` is `accessibilityHidden(true)`; the row reads the country name only (the existing label). Without that, VoiceOver reads "flag: Germany" plus the name twice.
- Risks: a code that is not a country (for example `xk` Kosovo, or a made-up code) shows two boxed letters on some versions. Rule: show the flag only when the code is two letters and `UIFont`/`CTFont` can map the pair; otherwise show a neutral globe symbol (SF Symbol `globe`). Taiwan, Hong Kong and similar show whatever Apple does; that is Apple's choice and not ours.
- Acceptable: yes. Recommended over drawing flags.

## 3. Layout

- Map on top, in a fixed-height header above the list inside the same `List`/`ScrollView`: height 200 pt at normal text size (aspect 2:1 of the outline, with the plate padding), scrolls away with the list (no collapsing header, no sticky behaviour: simpler, and the list gets all the room when the person reads). At accessibility Dynamic Type sizes the map shrinks to 140 pt.
- Scrolling highlights the countries that are on screen: the rows report visibility with `onAppear` and `onDisappear` into a `Set<String>` (country ids), rate limited to one update per frame. The map redraws `amber` for that set only. Not a continuous animation: a change of colour, 0.2 s ease; with Reduce Motion none.
- Tap on the map: opens the country (see section 1). Tap is the same as a row tap; the list does not need to scroll. Optional later: long-press scrolls the list to the row; not part of this task.
- Dark mode: the plate is espresso in both appearances, as the marble is dark in both. The list rows follow the theme.
- VoiceOver: the whole map is `accessibilityHidden(true)`; the list is the only path. No custom rotor needed.
- Dynamic Type: the map does not scale with text; the flag and name rows do. Largest sizes: the A to Z index is already hidden, nothing new.
- Loading, failed and empty states: no map (the header is only shown in the loaded state with at least one country).

## 4. Performance, identifiers, tests

- Performance: About 240 country polygons in the outline, drawn in one `Canvas` (not 177 views) in three passes (grey, listed, on screen). Pre-built `Path`s are cached in a `static let` loaded once; scaling is a `CGAffineTransform`. On-screen updates only re-render the amber pass. 110m data keeps this well within one frame on an iPhone 12.
- Accessibility identifiers: `catalogue-country-map` for the map (one element), and `catalogue-country-flag-<countryID>` for each flag. A single `Canvas` cannot carry one identifier per country, so the tap-to-country mapping is a pure function `CountryMapHit.country(at:in:)` tested in unit tests; the UI test checks that the map exists, a flag shows, and a row still opens its country.
- Tests:
  - Unit: flag scalars from `country_code` (de, us, xk, bad input); loader reads the JSON and every `cc` is two lower-case letters; hit test returns the right id for known points, nothing for ocean and for unlisted land; dot fallback and minimum tap radius; visible-set to highlight-set logic; the JSON has no id missing from the ISO list we use.
  - Script test: the build script is repeatable (same output twice) and the file stays under 700 KB.
  - UI (one test): open Explore, then Browse; map exists; a country row shows; tapping the row opens its roasters; with the stub of two countries only those are listed. Runs in the smoke set only if the existing country test is there already; otherwise it is part of the batch's changed-area tests.
  - Existing `scripts/check-no-free-text.sh` must still pass: the map and flags add no text control and no typed string.

## 5. Split

1. T133a, `ios-engineer`: the outline data. Script in `scripts/` that turns Natural Earth 50m into `WorldOutline.json`, the committed JSON, a loader to `[String: Path]` plus dots, the licence page line, and unit tests of the loader. About 300 lines of code plus the data file.
2. T133b, `ios-engineer`, depends on 1: `CountryMapView` (`Canvas`, three passes, hit test, minimum tap radius) and the visible-set highlight, with unit tests of the pure functions. Not yet wired into the screen.
3. T133c, `ios-engineer`, depends on 2: flags in rows (`CountryFlag`), the map as list header in `RoasterCountryListScreen`, accessibility, Reduce Motion, one UI test, a What's new entry. Touches the existing screen, so it carries the UI test run.

All three can share one batch and one macOS run; the data file makes 1 large in bytes but small in reviewed lines.

## Decisions to check

- No ADR needed: Natural Earth is public domain, no SDK, no cost, no new data, no change to the paid gate. If the owner prefers our own hand-drawn outline instead of Natural Earth, that is a look decision, not a licence one.
- Decided by the owner, 2026-12-18: the 50m outline (finer, about 500 KB), system emoji flags, the listed countries coloured and the ones on screen bright.

## As built

- Worldview: German, decided by the owner 2026-12-18 (Crimea in Ukraine, Western Sahara its own outline). Natural Earth has the German edition at 1:10m only (`ne_10m_admin_0_countries_deu.geojson`, tag v5.1.2), so it is simplified to the map's grain; the dots still come from the 50m tiny-countries file.
- Tap rules, in order: listed land; a small listed country's dot within 22 pt; nothing on unlisted land; at sea the nearest listed country within 22 pt.
- Outline: equirectangular, latitude 84 to -57 (no Antarctica), a 2000 by 783 integer box, Douglas-Peucker tolerance 0.6 units, about 450 KB, 231 countries and 119 dots (Natural Earth's tiny-countries file gives the dots of countries that have no land at this scale). Each country is a list of rings filled with the even-odd rule. Source files are pinned by tag `v5.1.2` and SHA-256 in `scripts/world-outline/build.mjs`.
- The map keeps the outline's own shape (about 2.5 to 1), so it is about 140 pt high on a phone, at most 200 pt (140 pt at accessibility sizes), not a fixed 200 pt.
- It draws in the dark colour scheme in both appearances, so the accent and amber are their light-on-dark values on the espresso plate (`scripts/check-ios-colours.mjs`, `mapGraphics`).
- The colour change of the countries on the screen is immediate: a `Canvas` cannot fade one country, so there is no 0.2 s ease (which also satisfies Reduce Motion).
- UI tests cannot see a view hidden from VoiceOver, so a Debug UI-test launch adds marker elements `catalogue-country-map` and `catalogue-country-flag-<countryID>`; a Release build has none.
