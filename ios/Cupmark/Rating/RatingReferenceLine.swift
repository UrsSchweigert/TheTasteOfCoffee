import Foundation

/// The cupping reference under one criterion of the rating (M2-T141, ADR 0057, ADR 0050): text only,
/// "Cuppers: 3.8 (3.6 to 4.0)", the median and the p10 to p90 of what graders gave coffees like the bag,
/// converted to the shown scale by `TasteReferenceMatch.range(for:)` (M2-T138). No marker, ring or beans.
///
/// - It is reference data from the bundled file, never community data and never a count of raters, so it
///   shows for every user, free or paid, and offline. Nothing in it is sent or stored.
/// - `RatingFormModel.referenceLine(for:)` gives it only once the criterion is set in this rating (the rule of
///   the other markers, M2-T48), and never for sweetness or a criterion or bag without a reference.
/// - With no species set the arabica reference is shown and the line says so, as the reference card does.
struct RatingReferenceLine: Equatable, Sendable {
    let spread: ReferenceSpread
    /// The bag has no species: the line is the assumed arabica reference.
    let assumedArabica: Bool

    /// "Cuppers: 3.8 (3.6 to 4.0)", or with the assumed arabica said first.
    func text(locale: Locale, bundle: Bundle = .main) -> String {
        let median = RatingReferenceLine.number(spread.median, locale: locale)
        let low = RatingReferenceLine.number(spread.p10, locale: locale)
        let high = RatingReferenceLine.number(spread.p90, locale: locale)
        if assumedArabica {
            return L10n.ratingReferenceAssumed(median: median, low: low, high: high, bundle: bundle)
        }
        return L10n.ratingReference(median: median, low: low, high: high, bundle: bundle)
    }

    /// What VoiceOver reads: "Cupping reference, 3.8 of 5, range 3.6 to 4.0", with the scale.
    func spoken(locale: Locale, bundle: Bundle = .main) -> String {
        let median = RatingReferenceLine.number(spread.median, locale: locale)
        let ofScale = AccessibilityValue.ofScale(median, maximum: RatingScale.shownScale.maximum, locale: locale, bundle: bundle)
        let low = RatingReferenceLine.number(spread.p10, locale: locale)
        let high = RatingReferenceLine.number(spread.p90, locale: locale)
        if assumedArabica {
            return L10n.ratingReferenceAssumedSpoken(ofScale, low: low, high: high, bundle: bundle)
        }
        return L10n.ratingReferenceSpoken(ofScale, low: low, high: high, bundle: bundle)
    }

    /// One decimal in the device locale, as every mean.
    private static func number(_ value: Double, locale: Locale) -> String {
        value.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    /// The cupping reference of a bag (M2-T141): the bundled set's match for the attributes in use, the bag's
    /// own value first, then the operator's, then the picked one (`BeanAttributeRow.effective`, ADR 0052), as on
    /// the bag screen. Nil without a bag and when nothing matches.
    static func match(for entry: StoredShelfEntry?, in set: TasteReferenceSet = .bundled) -> TasteReferenceMatch? {
        guard let entry else {
            return nil
        }
        let rows = BeanAttributeRow.effective(override: entry.attributeOverrideIDs, beanRows: ShelfBeanSummary(entry.bean).attributes)
        return set.match(for: TasteReferenceQuery(rows: rows))
    }
}
