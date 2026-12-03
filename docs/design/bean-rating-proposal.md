# Proposal: rate in beans (1 to 5) instead of sliders (1 to 10)

Status: proposal, 2026-12-03, waiting for the owner. Task M2-T126.

## Today
Eight criteria, each 1 to 10 in half steps (vocabulary v5, `scale`). Intensities (low, medium, high), buy-again and the 1 to 10 grind coarseness are not quality ratings and stay as they are.

## Proposed input
Five beans per criterion, in half-bean steps (1, 1.5 to 5: nine levels). Whole beans only (five levels) would lose too much detail. Tap a bean for a whole value, tap it again for the half; dragging across the row also sets it. VoiceOver: one adjustable control per criterion.

## Converting old ratings
new = old / 2, never below 1. So 8 is 4 beans, 7.5 is 3.75 beans.
Old ratings are **not rewritten**. Each rating already stores its vocabulary version; the app and the nightly rebuild convert on reading. New ratings are made with vocabulary v6 (scale 1 to 5). v5 is not edited.
Averages are shown with one decimal ("3.8"); the beans fill to the nearest half.

## Indicators under each criterion
Same rule as today: shown only after the user has set that criterion, so they do not anchor.

- **Your average for this coffee:** a thin marker on the bean row and the text "Your average 3.8".
- **Community:** a ring marker and "Community 3.6 (12 raters)". Still 5 raters or more. The server converts old ratings before averaging; spread is halved too.
- **Reference (published cupping scores):** divided by 2. These scores sit very close together (about 7 to 8.5 of 10, so about 3.5 to 4.25 beans), so a marker on five beans would barely move between coffees. Show it as text with its range, "Cuppers: 3.8 (3.6 to 4.0)", not as beans. It stays labelled as reference, not community.

## What changes
Contract (vocabulary v6, score ranges), backend (accept v6, convert older ratings in the rebuild and in reads), app (bean control, conversion in own statistics, averages, brew list, home score, export column note, reference card), docs/04.
No new cloud resources and no extra cost.

## Compatibility
An older app build would show community numbers on the wrong scale. The app is only on TestFlight, so the proposal is to switch in one step (backend first, dev), and not to serve two scales.

## Open points for the owner
1. Half beans (proposed) or whole beans only.
2. Reference as text (proposed) or also as a marker.
3. Conversion old / 2 (proposed).
