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
/// withheld (fewer than the minimum of contributors to that part) is nil or absent and is simply not shown; nothing is computed,
/// counted or filled in on the device.
struct BeanPageNumbers: Equatable, Sendable {
    /// The server's number of distinct raters (the minimum or more).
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
    /// Fewer than the minimum of raters: the sentence, never a number.
    case notEnoughRatings
    /// The numbers are too old (`not_available`).
    case notAvailable
    /// 403: not entitled and the bean is not one the user rated.
    case locked
    /// 403 `consent_required` (ADR 0120): the server's sharing switch is on and the person has not given all three
    /// sharing answers. The local-only note, never the subscription offer.
    case localOnly
    /// Offline, a failed read, or an answer that breaks the contract's limits.
    case failed

    /// The state for a 200 answer. A user the device does not know to be entitled gets the overall only, even if a
    /// body held more. A body with fewer than the minimum of raters, or a number off its bounds (a mean off the bean scale, a spread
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

    /// The state for a failed read: 403 `entitlement_required` is locked, 403 `consent_required` local-only, anything
    /// else failed.
    static func state(from error: Error) -> BeanPageState {
        switch error as? APIError {
        case .entitlementRequired?: return .locked
        case .consentRequired?: return .localOnly
        default: return .failed
        }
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

/// The community part of the recipe section for one method (M4-T26): the server's answer of
/// `GET /beans/{bean_id}/recipes/top`, kept for as long as the page is open.
enum TopRecipesRead: Equatable, Sendable {
    case loading
    /// A 200 answer; only `ok` holds ranges, the other statuses hold none.
    case loaded(API.TopRecipes)
    /// 403: the server does not see paid access; the section shows the paywall entry and no range.
    case locked
    /// 403 `consent_required` (ADR 0120): the local-only note and no range, never the paywall entry.
    case localOnly
    /// Offline or a failed read: the reference still shows with a "could not load" line and Try Again; the next pick
    /// of the method, or Try Again, reads again.
    case failed

    /// The state for a failed read: 403 `entitlement_required` is locked, 403 `consent_required` local-only, anything
    /// else failed.
    static func state(from error: Error) -> TopRecipesRead {
        switch error as? APIError {
        case .entitlementRequired?: return .locked
        case .consentRequired?: return .localOnly
        default: return .failed
        }
    }
}

/// The id of the recipe section's read task: a new method or a Try Again starts a new read.
struct RecipeReadKey: Hashable {
    let method: Vocabulary.Method?
    let retries: Int
}

/// The bean page of Explore (M4-T25): reads `GET /beans/{bean_id}/community` and, for its name when not known yet,
/// `GET /beans/{bean_id}`. For paid access, the recipe section (M4-T26) reads `GET /beans/{bean_id}/recipes/top` for
/// the method picked from the method breakdown, one method at a time, and shows it beside the bundled reference.
/// Kept in memory for as long as the page is open; nothing is stored or queued.
@MainActor
@Observable
final class ExploreBeanModel {
    let beanID: String
    private(set) var state: BeanPageState = .loading
    /// The names of the session: the shelf's titles and the beans read (`ExploreNames`).
    let names: ExploreNames
    /// The method whose recipe ranges show; one of `recipeMethods`, nil when there is none.
    private(set) var recipeMethod: Vocabulary.Method?
    /// The top recipes read on this page, by method.
    private(set) var topRecipes: [Vocabulary.Method: TopRecipesRead] = [:]
    /// Counts Try Again in the recipe section: part of the view's task id, so a tap reads the failed method again.
    private(set) var recipeRetries = 0
    private let reader: (any ExploreReading)?
    /// The published reference recipes (ADR 0034): their typical ranges, never community data.
    private let references: ReferenceRecipeSet

    init(beanID: String, reader: (any ExploreReading)?, names: ExploreNames, references: ReferenceRecipeSet = .bundled) {
        self.beanID = beanID
        self.reader = reader
        self.names = names
        self.references = references
    }

    /// True once a load found the app in local-only mode (ADR 0112 point 3): nothing is asked, the page shows the
    /// local-only note, and the recipe section asks nothing either.
    private(set) var isLocalOnly = false

    /// Reads the page's community numbers. In local-only mode nothing is asked: no community read, no top recipes and no
    /// bean name.
    func load(entitlement: Entitlement?, mode: SharingMode = .community) async {
        isLocalOnly = mode.isLocalOnly
        guard !isLocalOnly else {
            state = .loading
            topRecipes = [:]
            return
        }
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
        topRecipes = [:]
        // Keep the picked method across a reload while the breakdown still offers it; else the best one.
        let methods = recipeMethods
        if !methods.contains(where: { method in method == recipeMethod }) {
            recipeMethod = methods.first
        }
        await loadRecipes()
        // The name only when the shelf and this session do not have it yet.
        await names.read([beanID], with: reader)
    }

    // MARK: - The recipe section (M4-T26)

    /// The methods the recipe section offers: the method breakdown's, in the server's order, and only for a full
    /// answer (paid access). Empty for the overall only, a locked page or a page without a breakdown, so a free user
    /// never sees a reference range here (they keep the starting points of M2-T47).
    var recipeMethods: [Vocabulary.Method] {
        guard case .numbers(let numbers) = state, !numbers.isOverallOnly, let methods = numbers.methods else {
            return []
        }
        return methods.map(\.method)
    }

    /// Picks the method whose ranges show; a method the breakdown does not offer is ignored.
    func pickRecipeMethod(_ method: Vocabulary.Method) {
        guard recipeMethods.contains(method) else {
            return
        }
        recipeMethod = method
    }

    /// Reads the top recipes of the picked method unless this page has them or is reading them; a failed read is
    /// read again. A read that is cancelled (the page reloads, another method is picked) leaves no answer behind.
    func loadRecipes() async {
        guard !isLocalOnly, let reader, let method = recipeMethod, let id = ResourceID(beanID) else {
            return
        }
        switch topRecipes[method] {
        case .loading, .loaded, .locked, .localOnly:
            return
        case .failed, nil:
            break
        }
        topRecipes[method] = .loading
        let read: TopRecipesRead
        do {
            read = .loaded(try await reader.getBeanTopRecipes(id, method: method))
        } catch {
            read = TopRecipesRead.state(from: error)
        }
        guard !Task.isCancelled else {
            topRecipes[method] = nil
            return
        }
        topRecipes[method] = read
    }

    /// The community read of the picked method, nil before it starts.
    var recipeRead: TopRecipesRead? {
        guard let method = recipeMethod else {
            return nil
        }
        return topRecipes[method]
    }

    /// The community read of the picked method failed (offline, a server error): the section says it could not load
    /// the community's ranges, so the page does not look like "not enough ratings", and offers Try Again.
    var recipeReadFailed: Bool {
        recipeRead == .failed
    }

    /// What the recipe section's read task waits on: the picked method and the number of Try Again taps.
    var recipeReadKey: RecipeReadKey {
        RecipeReadKey(method: recipeMethod, retries: recipeRetries)
    }

    /// Try Again after a failed community read: the task reads the picked method again (`loadRecipes` reads a failed
    /// method again). Does nothing while a read runs or after a good answer.
    func retryRecipes() {
        guard recipeReadFailed else {
            return
        }
        recipeRetries += 1
    }

    /// What the recipe section shows for the picked method: the community parts the server returned and the reference
    /// ranges of the method, each its own row. Nil without a method to show, and on a 403 (no reference either: the
    /// server says the user has no paid access).
    var recipeDisplay: RecipeRangesDisplay? {
        guard let method = recipeMethod, recipeMethods.contains(method) else {
            return nil
        }
        let read = topRecipes[method]
        if read == .locked || read == .localOnly {
            return nil
        }
        var top: API.TopRecipes?
        if case .loaded(let body) = read {
            top = body
        }
        return RecipeRangesDisplay.make(method: method, top: top, reference: references.typicalRange(for: method))
    }
}
