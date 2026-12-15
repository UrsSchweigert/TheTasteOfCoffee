# 0042 The marble behind every screen

- Status: accepted
- Date: 2026-11-30
- Decided by: lead (ADR 0014); no cloud cost
- Supersedes: the rule in `docs/design/title-screen-look.md` (M2-T56) that forms and long lists keep a plain background

## Context

M2-T56 put the marble only behind the title screen and short states, and kept forms and long lists on the plain `FormBackground` and `ListBackground` colours so dense text stayed readable. The owner (2026-11-30): "none of the screens other than the main screen has the brown marble background, iconography, colors. no other screen."

## Decision

Every screen has `TitleMarble` behind it through one modifier, `marbleScreen()` (flat `Espresso` with Reduce Transparency), with a solid `ListBackground` navigation bar. The readability that the plain background gave is kept by plates: rows and cards stay `Surface` (`surfaceRow()`, `cardRow()`, `themeCard()`), section headers are `ThemeFormHeader`, footers and plain headers are cream footnote text on a marble plate (`sectionNotePlate()`), states are `ThemeMessageCard`s. Cream text is only on a plate or an espresso bar, never on the bare marble (2.3:1 at the worst pixel). The brown palette and the `Theme.Art` icons spread to the other screens in follow-up changes (backlog M2-T79b, M2-T79c).

`formBackground()`, `listBackground()` and `screenBackground()` are removed. [M19-T47: the source test that listed every screen file and failed when one had no marble and no recorded reason was removed on purpose, with its hand-kept screen registry; a registry of names pinned formatting. The marble is now covered by the UI tests, the accessibility audit and `ThemeScreensTests`; the rule that header and footer text never uses `.secondaryText()` stays in `scripts/ios-source-rules.test.mjs`, and the plate colours stay in `check-ios-colours.mjs` and `ThemeColourTests`.]

## Alternatives

- Keep forms plain, as before: rejected, it is what the owner objected to.
- A tint or scrim over the marble behind forms: rejected, it would dull the look and still not guarantee 4.5:1; plates do.

## Consequences

- Dense screens show less marble (the card rows cover most of it); that is the intended look.
- One new pairing, cream section note on the marble plate, is the existing plate pairing (8.7:1 worst); `check-ios-colours.mjs` and `ThemeColourTests` list it.
- `FormBackground` and `ListBackground` stay in the catalogue (the navigation bar, placeholders, contrast checks).
