# 0057 Ratings are given in beans, 1 to 5

- Date: 2026-12-03
- Status: accepted; superseded in part by ADR 0079 (see the dated lines below)
- Decided by: owner
- 2026-12-07: superseded in part by [ADR 0079](0079-minimum-of-3-distinct-raters.md): the minimum number of distinct raters is 3, not 5. The text below is unchanged.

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

## Addendum (2026-12-05, M2-T137): the app's store and outbox keep each rating's scale

Decided by the lead (ADR 0014) while building M2-T137. No store schema change: a rating's scale is its brew's `vocabularyVersion`.

1. **Every scale is generated.** `scripts/generate-ios-vocabulary.mjs` writes `Vocabulary.scoreScales`, the `criteria.json` `scale` of every published version (v6 too while the app bundles v5). `RatingScale` (`ios/Cupmark/Store/RatingScale.swift`) reads them and holds the one conversion of `contracts/README.md`; it returns values and never changes a model. The iOS tests read `contracts/conversion/score_cases.json`, so `contracts/conversion/` is in the CI `ios` job's paths.
2. **Checked against the version it goes with.** A rating is checked against the scale of the `vocabulary_version` it is stored and sent with: before a local write queues a brew (create or edit), and again when the body is built, where a rating off its scale makes the operation park as not sendable instead of being sent. A pulled rating is stored as received and compared with the server's without that check, so a brew of a version this build does not know is not taken again at every pull.
3. **No silent move across scales.** The rating write sets the brew to the app's version because it replaces the whole rating with scores on that scale; it refuses a brew of a newer version than the app's (read-only in the store too, not only on the screen). The edit rule for brew parameters (`setEditedParameters`, no screen uses it yet) refuses, and changes nothing, when a rated v1 or v2 brew would gain a v3-only field on a build whose scale differs; on a build with the same scale it moves the brew as before. A script test pins the few places that set a stored `vocabularyVersion`.

## Addendum (2026-12-05, M2-T138 and M2-T139): shown numbers and the bean control

Decided by the lead (ADR 0014) while building M2-T138 and M2-T139. Nothing visible changes while the app bundles v5.

1. **One read for every shown number.** `StoredBrew.shownRating` is the stored rating converted per brew from the brew's version to `RatingScale.shownVersion` (the bundled version) by `RatingScale.convert`, before any average. Statistics, "My brews of this coffee", the rating screen's marker, the coffee's overall, the brew list, the shelf and title-screen score, the bag choice screen and the brew photo viewer read it (through `StatisticsBrew`, whose field is now `shownRating`). The raw `rating` is read only by the editing code (`Rating/`), the sync and the store; a script test fails on any other read.
2. **Injected through a task local.** `RatingScale.shownVersion` is a `@TaskLocal` with the bundled version as its default, so tests run a whole screen model as a build that bundles v6 without a parameter on every model. The app never sets it.
3. **A brew of a newer version than the shown one counts in no number.** Its rating cannot be converted back (nothing converts to an older scale), so it is shown as rated but is in no average or score, rather than a 1-to-5 value read on the 1-to-10 scale as before.
4. **Bars and VoiceOver follow the shown scale**: bars end at its maximum, VoiceOver reads "3.5 of 5" (`RatingFormat.shownScore` and `spokenShownScore`); the rating screen's own slider keeps the bundled scale until M2-T140.
5. **The cupping reference** is converted from the reference file's `vocabulary_version` by the same function when it is read (`TasteReferenceMatch.range(for:)`); the file is not edited and the texts still say cupping reference. Community values are never converted by the app.
6. **The bean control (M2-T139)** is `BeanRatingControl` with its rules in `BeanRatingRules` (scale passed in, beans = the scale's maximum). A drag counts only while it is mostly sideways, so a vertical drag scrolls the screen: from iOS 18 the row uses a UIKit pan that begins only when the finger moves more sideways than vertically (a SwiftUI drag, even a simultaneous one, kept the scroll view from scrolling there); iOS 17 keeps a simultaneous SwiftUI drag that ignores vertical moves. VoiceOver's first swipe on an unset row starts from the middle of the scale, as the slider. The own average is a thin upright bar, the community mean a ring: they differ in shape, not only colour. A UI-test screen (`bean-rating`) hosts it until M2-T140.

## Addendum (2026-12-05, M2-T140): the app rates in beans

Decided by the lead (ADR 0014) while building M2-T140. No store schema change.

1. **The pin is gone.** Both generators read the latest published vocabulary again; the app bundles v6. New brews, ratings, shelf entries and beans carry 6. The reference recipe and cupping reference files stay on `vocabulary_version` 5 (the app accepts any file version up to its own and converts the reference when read, addendum M2-T138 point 5).
2. **Editing an older rating.** The rating screen opens a rating of an older scale converted to the bean scale and rounded to the half step with halves up (8 gives 4, 7.5 gives 4, 6.5 gives 3.5, 1 gives 1); averages stay unrounded. "Start from the last rating" offers an older rating the same way, and a rating that cannot be converted (a newer version) is not offered.
3. **No write without a change.** The screen keeps the draft as opened; Save with no change, or leaving, writes and queues nothing, so a v5 rating stays as stored. Any change (a score, an intensity, a note, buy again) and Save store the whole rating, all eight scores on the bean scale, with version 6. Pending v1 to v5 operations are sent as they were queued, with their own version; the completeness check uses the bundled criteria, which are the same eight ids in every published version (a test reads each version's `criteria.json`).
4. **Community answers.** An answer is used only when every mean lies on the bundled scale (1 to 5); an answer with one mean outside it is hidden as a whole, never shown in part.
5. **VoiceOver.** The bean row is one adjustable element with the criterion's question as its hint. Its default action does nothing, so a double tap does not fall back to a touch in the middle of the row (which would set 3); the button trait that action adds is removed, so the row is read as adjustable only; a unit test hosts the row with accessibility automation on and checks that `accessibilityActivate()` is handled and sets nothing.
6. **The marker texts stay as they were** ("Your average for this coffee 3.8", "This coffee, all raters: 3.6 (raters: 12)"), only on the bean scale, rather than the shorter wording of the proposal, so the texts reviewed in M2-T125 and M4 are not changed with the switch.
7. **A touch off the beans sets nothing.** In a Form the cell passes a tap anywhere in it (beside the beans, on the title or question) to the row's gesture; a tap or a drag that starts off the row's 44-point beans is ignored, so a stray tap cannot rewrite an older rating.
8. **A real older store is a test fixture.** `ios/CupmarkTests/Fixtures/v5-build.store` was written by the v5 build (commit b73b8b7) through `AccountStore`; `V5BuildStoreTests` opens it in this build to show that the changed schema default leaves the stored versions, ratings and queue as they were.
