# 0057 Ratings are given in beans, 1 to 5

- Date: 2026-12-03
- Status: accepted
- Decided by: owner

## Context
The eight criteria are rated with sliders from 1 to 10 in half steps. The owner asked for a star-like rating with beans from 1 to 5 and for a proposal on the indicators (`docs/design/bean-rating-proposal.md`).

## Decision
- Five beans per criterion, in half-bean steps.
- A new vocabulary version (v6) has the scale 1 to 5; v5 is not edited.
- Old ratings are not rewritten; they are converted on reading as old / 2, never below 1.
- Own average and community stay markers with a number, shown after the criterion is set; community still needs 5 raters.
- The published reference scores are shown as text, divided by 2, not as beans.
- Intensities, buy-again and the grind scale do not change.

## Consequences
Contract, backend (including the nightly rebuild) and app change together; no new cloud resources. An older app build would show community numbers on the wrong scale, accepted while the app is on TestFlight only.
