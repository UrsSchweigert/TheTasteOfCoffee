# 0113 The offers switch, the "Werbung" label and the Deals row

- Status: accepted for the dev-stage lawyer preview (M22); built dark; prod switches stay off and the lawyer check applies
- Date: 2026-12-21
- Decided by: owner (2026-12-21)
- Touches: ADR [0081](0081-affiliate-and-roaster-offers.md), [0093](0093-coffeedb-behind-the-subscription-and-curated-deals.md), [0110](0110-owner-answers-deals-row-founders-price-lifetime.md)

## Context
ADR 0081 made offers opt-in behind a Settings switch. ADR 0110 point 1 said a deliberate tap on the Deals row counts as the person switching the list on. The owner now wants one visible, separate switch in onboarding and Settings, and the Deals tap to turn it on directly.

## Decision
1. **A separate switch** "Special offers and curated discounts" / "Sonderangebote und ausgewählte Rabatte", off by default and never pre-set, on the onboarding screen of ADR 0112 and in Settings. It is not one of the three sharing answers and does not depend on them.
2. **Label and note.** Every offer card and the Deals list carry the label "Werbung" (the German word is used in both languages, because it is what German law calls it). The note under the switch: "Offers are marked Werbung (advertising). Mokiva may earn a commission if you buy. This never changes a rating or a ranking." / German in `docs/design/lawyer-preview-texts.md`.
3. **A tap on the Deals row turns offers on directly, with no confirm sheet.** The row is visible without the switch (ADR 0110); the tap is the deliberate act; the person can switch offers off again in Settings. Nothing paid shows outside the Deals list and the offer cards.
4. **Stored** as the `offers` answer on the profile (M22-T3), with the text version and a server-set date. The existing server switch for offers and the lawyer check stay; the prod switch stays off until M12-T47.
5. **Unchanged:** the text exceptions (4) and (8) of invariant 1, the counted redirect without sign-in, no user id in a counter, no Amazon, no price comparison, never in a ranking or search result.

## Alternatives
A confirm sheet after the Deals tap: safer for the lawyer, one more step for the person; the owner chose no sheet. Tying offers to the sharing answers: rejected, they are different purposes.

## Privacy trade-off
Offers need no personal data. The only record is the person's own yes with a date and version. The counters stay anonymous. The risk is that a tap is read as a weaker consent than a box; the label "Werbung" and the switch visible in Settings are the answer, and the lawyer decides.

## Consequences
One more profile field and one more Settings row. No cloud cost, no invariant changed.

2026-12-29: [ADR 0121](0121-deals-from-a-daily-awin-scan.md) changes the author of text exception (8) (point 5): a deal's text and code come from Awin. The Deals row exists only while the build switch is on.

2026-12-30: [ADR 0122](0122-bag-shelf-for-deals.md) supersedes in part point 3: with offers on, a shelf of the bags on offer, labelled "Werbung", stands on the title screen in place of the row.
