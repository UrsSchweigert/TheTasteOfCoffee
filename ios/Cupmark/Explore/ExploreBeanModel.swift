import Foundation
import Observation

/// One criterion of the bean page: the server's mean and spread on the bean scale.
struct BeanPageCriterion: Identifiable, Equatable, Sendable {
    let criterion: Vocabulary.Criterion
    let mean: Double
    let spread: Double

    var id: Vocabulary.Criterion { criterion }
}

/// One intensity dimension of the bean page: the server's share of each level.
struct BeanPageIntensity: Identifiable, Equatable, Sendable {
    let dimension: Vocabulary.IntensityDimension
    let shares: [Vocabulary.IntensityLevel: Double]

    var id: Vocabulary.IntensityDimension { dimension }
}

/// One method of the method breakdown: the server's overall mean of the bean for that method.
struct BeanPageMethod: Identifiable, Equatable, Sendable {
    let method: Vocabulary.Method
    let overall: Double

    var id: Vocabulary.Method { method }
}

/// What the bean page shows (M4-T25, docs/04 F4): every number is the server's, as sent. An optional part the server
/// withheld (fewer than 5 contributors to that part) is nil or absent and is simply not shown; nothing is computed,
/// counted or filled in on the device.
struct BeanPageNumbers: Equatable, Sendable {
    /// The server's number of distinct raters (5 or more).
    let raters: Int
    let verified: Bool?
    let overall: Double
    /// True for the give-to-get answer, or a full answer narrowed for a user the device does not know to be entitled:
    /// the overall and the raters only.
    let isOverallOnly: Bool
    /// The eight criteria in vocabulary order; empty for the overall only.
    let criteria: [BeanPageCriterion]
    /// Most picked first; nil when withheld.
    let flavourNotes: [Vocabulary.FlavourNote]?
    /// 0 to 1; nil when withheld.
    let buyAgainShare: Double?
    /// The dimensions the server returned, in vocabulary order.
    let intensities: [BeanPageIntensity]
    /// Best first, in the server's order; nil when the server sent none.
    let methods: [BeanPageMethod]?
}

/// What the bean page can show of one answer.
enum BeanPageState: Equatable, Sendable {
    case loading
    case numbers(BeanPageNumbers)
    /// Fewer than 5 raters: the sentence, never a number.
    case notEnoughRatings
    /// The numbers are too old (`not_available`).
    case notAvailable
    /// 403: not entitled and the bean is not one the user rated.
    case locked
    /// Offline, a failed read, or an answer that breaks the contract's limits.
    case failed

    /// The state for a 200 answer. A user the device does not know to be entitled gets the overall only, even if a
    /// body held more. A body with fewer than 5 raters, or a number off its bounds (a mean off the bean scale, a spread
    /// over 2, a share outside 0 to 1), shows none of its numbers.
    static func state(from body: API.Community, entitlement: Entitlement?) -> BeanPageState {
        switch body.status {
        case .notEnoughRatings:
            return .notEnoughRatings
        case .notAvailable:
            return .notAvailable
        case .overallOnly, .ok:
            break
        }
        guard let raters = body.raters else {
            return .failed
        }
        guard raters >= CommunityState.minimumRaters else {
            return .notEnoughRatings
        }
        guard let overall = body.overall ?? body.criteria?.overall.mean, onScale(overall) else {
            return .failed
        }
        let full = body.status == .ok && entitlement?.canAddOrEditPaidContent() == true
        guard full else {
            return .numbers(BeanPageNumbers(
                raters: raters, verified: body.verified, overall: overall, isOverallOnly: true,
                criteria: [], flavourNotes: nil, buyAgainShare: nil, intensities: [], methods: nil
            ))
        }
        guard let criteria = criteriaRows(body.criteria) else {
            return .failed
        }
        guard let intensities = intensityRows(body.intensities), let methods = methodRows(body.methods) else {
            return .failed
        }
        if let share = body.buyAgainShare, !isShare(share) {
            return .failed
        }
        return .numbers(BeanPageNumbers(
            raters: raters, verified: body.verified, overall: overall, isOverallOnly: false,
            criteria: criteria, flavourNotes: body.flavourNotes, buyAgainShare: body.buyAgainShare,
            intensities: intensities, methods: methods
        ))
    }

    /// The state for a failed read: 403 is locked, anything else failed.
    static func state(from error: Error) -> BeanPageState {
        if let error = error as? APIError, error == .entitlementRequired {
            return .locked
        }
        return .failed
    }

    private static func onScale(_ mean: Double) -> Bool {
        let scale = Vocabulary.Ranges.scale
        return scale.minimum <= mean && mean <= scale.maximum
    }

    private static func isShare(_ share: Double) -> Bool {
        share >= 0 && share <= 1
    }

    /// The criteria in vocabulary order, nil when one is off its bounds; empty when the body has none.
    private static func criteriaRows(_ criteria: API.CommunityCriteria?) -> [BeanPageCriterion]? {
        guard let criteria else {
            return []
        }
        var rows: [BeanPageCriterion] = []
        for criterion in Vocabulary.Criterion.allCases {
            let stats = criteria[criterion]
            guard onScale(stats.mean), stats.spread >= 0, stats.spread <= maximumSpread else {
                return nil
            }
            rows.append(BeanPageCriterion(criterion: criterion, mean: stats.mean, spread: stats.spread))
        }
        return rows
    }

    /// The largest spread on the bean scale: half its width (the contract's `ScoreSpread`).
    private static var maximumSpread: Double {
        let scale = Vocabulary.Ranges.scale
        return (scale.maximum - scale.minimum) / 2
    }

    private static func intensityRows(_ intensities: API.CommunityIntensities?) -> [BeanPageIntensity]? {
        guard let intensities else {
            return []
        }
        var rows: [BeanPageIntensity] = []
        for dimension in Vocabulary.IntensityDimension.allCases {
            guard let shares = intensities[dimension] else {
                continue
            }
            var values: [Vocabulary.IntensityLevel: Double] = [:]
            for level in Vocabulary.IntensityLevel.allCases {
                let share = shares[level]
                guard isShare(share) else {
                    return nil
                }
                values[level] = share
            }
            rows.append(BeanPageIntensity(dimension: dimension, shares: values))
        }
        return rows
    }

    /// The methods in the server's order, nil only when one is off the scale; `.some(nil)` when the body has none.
    private static func methodRows(_ methods: [API.MethodOverall]?) -> [BeanPageMethod]?? {
        guard let methods else {
            return .some(nil)
        }
        var rows: [BeanPageMethod] = []
        for entry in methods {
            guard onScale(entry.overall) else {
                return nil
            }
            rows.append(BeanPageMethod(method: entry.method, overall: entry.overall))
        }
        return .some(rows)
    }
}

/// The bean page of Explore (M4-T25): reads `GET /beans/{bean_id}/community` and, for its name when not known yet,
/// `GET /beans/{bean_id}`.
/// Kept in memory for as long as the page is open; nothing is stored or queued.
@MainActor
@Observable
final class ExploreBeanModel {
    let beanID: String
    private(set) var state: BeanPageState = .loading
    /// The names of the session: the shelf's titles and the beans read (`ExploreNames`).
    let names: ExploreNames
    private let reader: (any ExploreReading)?

    init(beanID: String, reader: (any ExploreReading)?, names: ExploreNames) {
        self.beanID = beanID
        self.reader = reader
        self.names = names
    }

    func load(entitlement: Entitlement?) async {
        guard let reader, let id = ResourceID(beanID) else {
            state = .failed
            return
        }
        state = .loading
        let read: BeanPageState
        do {
            read = BeanPageState.state(from: try await reader.getBeanCommunity(id), entitlement: entitlement)
        } catch {
            read = BeanPageState.state(from: error)
        }
        guard !Task.isCancelled else {
            return
        }
        state = read
        // The name only when the shelf and this session do not have it yet.
        await names.read([beanID], with: reader)
    }
}
