import Foundation

/// What the community read of one bean lets a screen show (M4-T23, ADR 0046, docs/04 "Averages in
/// context"). Every number comes from the server's body and nothing is computed here: the app never
/// shows a number the server withheld, and a body that breaks the contract's own limits (fewer than
/// the minimum of raters, a mean off the scale) shows nothing.
enum CommunityState: Equatable, Sendable {
    /// No numbers and no line: not read yet, offline or a failed read, `not_available` (numbers too
    /// old), a bean without a server id, an answer that does not hold up. The screen works as before.
    case hidden
    /// The server refused the read (403): not entitled and the bean is not one the user rated. The
    /// screen shows the locked line and, where the paywall may open, its entry.
    case locked
    /// The bean has fewer than the minimum of raters: the sentence, never a number.
    case notEnoughRatings
    /// The numbers the server returned, by criterion.
    case numbers(CommunityNumbers)
    /// Local-only mode (ADR 0112 point 3): no community request is made, no number shows, and the screen says so with the
    /// short local-only note where it has a place for community numbers. Also the state of a read the server refused
    /// with 403 `consent_required` (ADR 0120): never the subscription offer for that.
    case localOnly

    /// The community value by criterion; empty unless there are numbers.
    var values: [Vocabulary.Criterion: CommunityValue] {
        if case .numbers(let numbers) = self {
            return numbers.values
        }
        return [:]
    }

    /// The fewest raters behind any number the app shows (invariant 4; the server enforces it, the
    /// app refuses a body that says otherwise).
    static let minimumRaters = 5

    /// The state for a 200 answer. `entitlement` is what the device knows; nil, free and expired
    /// show the overall only even if a body held more (give-to-get, T11), so the device never
    /// widens what the server's answer to a not-entitled caller allows.
    static func state(from body: API.Community, entitlement: Entitlement?) -> CommunityState {
        switch body.status {
        case .notEnoughRatings:
            return .notEnoughRatings
        case .notAvailable:
            return .hidden
        case .overallOnly, .ok:
            break
        }
        guard let raters = body.raters else {
            return .hidden
        }
        guard raters >= minimumRaters else {
            return .notEnoughRatings
        }
        let fullView = body.status == .ok && entitlement?.canAddOrEditPaidContent() == true
        var values: [Vocabulary.Criterion: CommunityValue] = [:]
        if fullView, let criteria = body.criteria {
            for (criterion, stats) in [
                (Vocabulary.Criterion.aroma, criteria.aroma),
                (.flavour, criteria.flavour),
                (.aftertaste, criteria.aftertaste),
                (.acidity, criteria.acidity),
                (.body, criteria.body),
                (.sweetness, criteria.sweetness),
                (.balance, criteria.balance),
                (.overall, criteria.overall)
            ] {
                values[criterion] = CommunityValue(mean: stats.mean, raters: raters)
            }
        } else if let overall = body.overall ?? body.criteria?.overall.mean {
            values[.overall] = CommunityValue(mean: overall, raters: raters)
        }
        // The means are on the app's rating scale, beans 1 to 5 from vocabulary v6 (ADR 0057; the
        // server converts older ratings). One mean off it means the answer is on another scale (a
        // server before the bean rebuild sends 1 to 10), so none of its numbers is shown (M2-T140).
        let scale = Vocabulary.Ranges.scale
        let onScale = values.values.allSatisfy { value in
            scale.minimum <= value.mean && value.mean <= scale.maximum
        }
        guard onScale, !values.isEmpty else {
            return .hidden
        }
        return .numbers(CommunityNumbers(values: values, verified: body.verified))
    }

    /// The bean's overall, when the state has numbers (both the full view and the give-to-get overall hold it).
    var overall: CommunityValue? {
        values[.overall]
    }

    /// True when the server's answer says the bean is not verified (a user added it, ADR 0046 point 3b): the numbers
    /// are then labelled "Not verified". False for every other state and when the server sent no `verified`.
    var isUnverified: Bool {
        if case .numbers(let numbers) = self {
            return numbers.verified == false
        }
        return false
    }

    /// The confirm screen of a coffee the catalogue does not have yet (an Open Food Facts hit before `POST /beans`,
    /// ADR 0046 point 3c, M4-T24): it has no id and no raters, so nothing is asked of the server. A user who may read
    /// paid content is told "not enough ratings yet"; anyone else sees the give-to-get teaser (point 4: from what
    /// the device knows).
    static func withoutCatalogueBean(entitlement: Entitlement?) -> CommunityState {
        entitlement?.canAddOrEditPaidContent() == true ? .notEnoughRatings : .locked
    }

    /// The state for a failed read: 403 `entitlement_required` is the locked state, 403 `consent_required` the
    /// local-only note, anything else (offline, 5xx, 404, an undecodable body) shows nothing.
    static func state(from error: Error) -> CommunityState {
        switch error as? APIError {
        case .entitlementRequired?:
            return .locked
        case .consentRequired?:
            return .localOnly
        default:
            return .hidden
        }
    }
}

/// The numbers of one bean's community read.
struct CommunityNumbers: Equatable, Sendable {
    /// Mean and rater count by criterion. A free user's read holds `overall` only.
    let values: [Vocabulary.Criterion: CommunityValue]
    /// The server's `verified` of the bean, nil when it sent none: false labels the numbers "Not verified" (M4-T24).
    let verified: Bool?
}

extension CoffeeAverages {
    /// The same averages with the community's value on the rows it matches (M4-T23). The method
    /// breakdown stays without it: the community numbers are the bean's, not a method's.
    func withCommunity(_ values: [Vocabulary.Criterion: CommunityValue]) -> CoffeeAverages {
        guard !values.isEmpty else {
            return self
        }
        return CoffeeAverages(
            ratedBrews: ratedBrews,
            rows: rows.map { row in
                CoffeeAverageRow(criterion: row.criterion, mean: row.mean, scoredBrews: row.scoredBrews, community: values[row.criterion])
            },
            methods: methods
        )
    }
}

/// What VoiceOver reads for a community value: "Community average 3.7 of 5, from 12 raters".
enum CommunitySpoken {
    static func text(_ value: CommunityValue, locale: Locale, bundle: Bundle = .main) -> String {
        let mean = value.mean.formatted(StatisticsRules.meanStyle().locale(locale))
        return L10n.ratingMarkerCommunitySpoken(
            AccessibilityValue.ofScale(mean, maximum: Vocabulary.Ranges.scale.maximum, locale: locale, bundle: bundle),
            raters: value.raters.formatted(.number.locale(locale)),
            bundle: bundle
        )
    }
}
