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

## Addendum (2026-12-05, M2-T132): how the contract carries two scales

Decided by the lead (ADR 0014).

1. **Union bounds in the API.** `Score` in `openapi.yaml` keeps the widest bounds over all published vocabulary versions (1 to 10, step 0.5), because stored ratings of v1 to v5 are sent and returned as they are. The `vocabulary_version` of the request decides what it may hold (ADR 0004): with 6, a score is 1 to 5. The contract lint accepts a range that differs between published versions for `criteria.scale` only, and not another step. Community means and spreads are on the latest scale; their bounds (`ScoreMean` 1 to 5, `ScoreSpread` 0 to 2) were tightened by M2-T135 (API 0.21.0).
2. **Unit of the stored sums.** The nightly aggregates sum converted scores as integer quarter beans (4 to 20), because 7.5 of 10 is 3.75 beans. `AGG#ALL` and `AGG#METHOD#<method>` carry `score_units_per_bean` (4); an item without it is not available. `cut_overall` is in quarter beans. The per-cup bounds stay 50,400 and 1,008,000. Built by M2-T134 (`contracts/README.md`, "Aggregate item shapes").
3. **The app is pinned.** v6 is published while the app stays on v5: `APP_VOCABULARY_VERSION` in `scripts/generate-ios-vocabulary.mjs`. The pin ends with M2-T140.
4. **The export keeps stored values.** The score columns of the CSV export hold what is stored, on the scale of the row's `vocabulary_version`; nothing is converted.

The conversion rule is written once, in `contracts/README.md`, "Converting scores between versions", with its cases in `contracts/conversion/score_cases.json`.
