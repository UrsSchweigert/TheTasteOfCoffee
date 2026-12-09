# 0080 The rating in two layers

- Status: accepted
- Date: 2026-12-09
- Decided by: lead (ADR 0014), task M14-T14; no cloud cost, no invariant changed

## Context
The design review (N5) found that a fresh rating of a bag that already has one costs 12 taps: Add Brew, Save, eight criteria, Save. ADR 0026 point 1 says a criterion counts as scored only when the person touches it, and point 2 offers a pill "Start from the last rating" that copies the newest rating of the bag. The pill is a second tap on a screen that already has eight rows, and most people change only the overall score for the same bag.

## Decision
1. **Overall first, the seven others folded.** When the bag has a last rating, the rating screen shows Overall first and large. The seven other criteria are prefilled from the bag's last rating and shown folded as one row "Same as last time: change" (en) / "Wie beim letzten Mal: ändern" (de). A tap unfolds the usual seven rows with the prefilled values; an edited row wins. Save is possible once Overall is set.
2. **All eight scores are stored as today.** The prefilled values are real values in the stored rating, on the phone and in `PUT /brews/{brew_id}`. The contract (`Scores`, eight required criteria), the local store and the outbox do not change.
3. **Saving confirms the row.** ADR 0026 point 1 ("no default answers") is amended for this one case: a row prefilled from the person's own last rating of the same bag counts as scored when the person saves, because they saw the folded row and its values ("Same as last time") and chose Save. Without a last rating nothing is prefilled and every criterion still needs a touch.
4. **The first rating of a bag keeps all eight rows open**, with no prefill, as before. A bag with no rated brew has no "last rating" for the fold; the last rating of another bag is never prefilled.
5. **The pill is replaced where the fold applies.** The fold applies when the last rating is one of this bag (ADR 0026, addendum M2-T27, source "same bag"). Then "Start from the last rating" is not shown. Where the offer comes from the same coffee on another bag or from a repeated brew, there is no fold (point 4) and the pill stays as it is. The fold covers the eight scores only: intensities, flavour notes and buy again are never prefilled, so an optional part is never sent without the person picking it. A last rating that lacks one of the seven scores gives no fold.
6. **Aggregates and the straight-lining rule see a prefilled row as a real score.** The person confirmed the row by saving, and the rule (ADR 0035 point 4.7: a user with at least 10 rated brews whose scores are all one and the same value) judges the stored numbers only. Checked against `backend/src/aggregation/plausibility/rules.ts`: the rule rejects only when every score of every rated brew of the user is the same single value, which a person who changes Overall does not produce; a person who really rates every cup 4 beans (8 half-points) on all criteria is rejected today and stays rejected, whether the rows were prefilled or touched. The daily cap (one vote of a user for a bean and day, ADR 0035 point 3) already limits how often a copied row can count. Nothing in the contract or the backend changes. If the nightly logs later show that copied rows flatten the per-criterion means, the remedy is a contract change (a flag that a row was prefilled) planned by `contract-keeper` first; this ADR does not ask for it.
7. **Whether a rating may be saved with Overall alone** (the other seven optional) is a different question: it changes the data model, the per-criterion rater counts and the plausibility rules. It stays an owner decision (see the backlog) and is not decided here.

## Invariant checks
1. No free text: no control accepts typed text; the fold is a button and the rows are the existing sliders.
2. Vocabulary: criteria, ranges and labels come from the bundled vocabulary; nothing new in Swift source.
3. User id: nothing changes.
4. Aggregates: the threshold is untouched; a copied row is one rater's score, counted once per rater.
5. Pay-per-use: no resource.
6. Region: nothing changes.
7. No third-party SDK.
8. No secrets.
9. No existing infrastructure touched.

## Alternatives
- Keep the pill and the eight open rows: 12 taps for the common case.
- Prefill without a fold (eight open rows with values): no tap saved on reading, and a person may save values they did not look at.
- Save with Overall alone: fewer taps still, but a data-model change and an owner decision.
- Mark prefilled rows in the contract: the backend could weigh them less, but it adds a field and a contract version for a problem that is not shown yet.

## Consequences
The repeat rating of a bag takes 4 taps (Add Brew, Save, Overall, Save). Some ratings will repeat the last rating's seven values without the person looking at each one; the daily cap and the straight-lining rule are the existing guards. Revisit with the first nightly logs of `straight_lining` and plausibility reasons.
