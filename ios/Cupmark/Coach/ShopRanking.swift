import Foundation

// "Help me choose" (ADR 0078 addendum of 2026-12-19): fixed rules on the phone rank the scanned bags the catalogue knows
// against the coffees the person rated well. A pure model over plain values: it reads the person's own rated brews and the
// bags' vocabulary attributes only, never a name, a community score or a price, so it works offline and without the coach.
// The coach, when asked, only explains the order these rules gave.

/// The vocabulary attributes of one coffee, as far as the rules and the request need them.
struct ShopAttributes: Equatable, Sendable {
    var roastLevel: Vocabulary.RoastLevel?
    var process: Vocabulary.Process?
    var origin: Vocabulary.Origin?
    var species: Vocabulary.Species?
    var variety: Vocabulary.Variety?
    var flavourCategories: [Vocabulary.FlavourCategory] = []

    init(
        roastLevel: Vocabulary.RoastLevel? = nil,
        process: Vocabulary.Process? = nil,
        origin: Vocabulary.Origin? = nil,
        species: Vocabulary.Species? = nil,
        variety: Vocabulary.Variety? = nil,
        flavourCategories: [Vocabulary.FlavourCategory] = []
    ) {
        self.roastLevel = roastLevel
        self.process = process
        self.origin = origin
        self.species = species
        self.variety = variety
        self.flavourCategories = flavourCategories
    }

    /// The attributes the rules compare, each only when it says something: "other" and "unknown" do not.
    var comparable: [ShopDimension: String] {
        var values: [ShopDimension: String] = [:]
        if let roastLevel {
            values[.roastLevel] = roastLevel.rawValue
        }
        if let process, RankingFacetValues.processes.contains(process) {
            values[.process] = process.rawValue
        }
        if let origin {
            let country = origin.country ?? origin
            if RankingFacetValues.origins.contains(country) {
                values[.origin] = country.rawValue
            }
        }
        return values
    }
}

/// What the rules compare, with its weight. An origin says most about a taste, a roast level least.
enum ShopDimension: CaseIterable, Hashable, Sendable {
    case origin
    case process
    case roastLevel

    var weight: Double {
        switch self {
        case .origin: 3
        case .process: 2
        case .roastLevel: 1
        }
    }
}

/// One rated brew of the person: its overall score on the shown scale and the attributes of its bag.
struct ShopRatedBrew: Equatable, Sendable {
    let overall: Double
    let attributes: ShopAttributes
}

/// One bag the catalogue knows, by its place in the scan (1 to 5).
struct ShopCandidate: Equatable, Sendable {
    let position: Int
    let attributes: ShopAttributes
}

/// A bag with the place and the fit the rules gave it.
struct ShopRankedBag: Equatable, Sendable {
    let position: Int
    /// 1 is the best.
    let rank: Int
    /// 0 to 100, whole percent.
    let fitPercent: Int
    let attributes: ShopAttributes
}

/// The summary of the person's taste the request carries: counts and the vocabulary ids they favour, at most five of each.
struct ShopTaste: Equatable, Sendable {
    let ratedBrews: Int
    let wellRatedBrews: Int
    let roastLevels: [Vocabulary.RoastLevel]
    let processes: [Vocabulary.Process]
    let origins: [Vocabulary.Origin]
    let flavourCategories: [Vocabulary.FlavourCategory]
}

enum ShopRankingResult: Equatable, Sendable {
    /// Too few rated brews to say anything: nothing is ranked and nothing is asked.
    case tooFewRatings(rated: Int)
    /// Best first. Bags without a single comparable attribute are in `withoutDetails`: not ranked, like an unknown bag.
    case ranked(bags: [ShopRankedBag], withoutDetails: [Int], taste: ShopTaste)
}

enum ShopRanking {
    /// The fewest rated brews that let the rules rank.
    static let minimumRatedBrews = 3
    /// A brew counts as well rated from this share of the scale's top on (4 of 5).
    static let wellRatedShare = 0.8
    static let favouriteLimit = 5
    /// What an attribute the person never tried counts for: neither a like nor a dislike.
    static let untriedAffinity = 0.5

    /// The bags in order, best first. The rule: for each attribute a bag has (origin by country, process, roast level) the
    /// person's brews with that value give a liking, their mean overall on the scale from 0 (lowest score) to 1 (highest),
    /// and a value never tried counts 0.5. The fit is the weighted mean of these likings, in whole percent (`ShopDimension`
    /// weights). Equal fits keep the scan order, so the same bags and ratings always give the same list.
    static func rank(
        _ candidates: [ShopCandidate],
        brews: [ShopRatedBrew],
        wellRatedFrom: Double? = nil,
        scale: VocabularyRange = RatingScale.shownScale
    ) -> ShopRankingResult {
        let threshold = wellRatedFrom ?? scale.maximum * wellRatedShare
        let well = brews.filter { $0.overall >= threshold }
        guard brews.count >= minimumRatedBrews, !well.isEmpty else {
            return .tooFewRatings(rated: brews.count)
        }
        var scored: [(candidate: ShopCandidate, fit: Int)] = []
        var withoutDetails: [Int] = []
        for candidate in candidates {
            guard let fit = fitPercent(of: candidate.attributes, brews: brews, scale: scale) else {
                withoutDetails.append(candidate.position)
                continue
            }
            scored.append((candidate, fit))
        }
        scored.sort { first, second in
            first.fit != second.fit ? first.fit > second.fit : first.candidate.position < second.candidate.position
        }
        let bags = scored.enumerated().map { offset, entry in
            ShopRankedBag(position: entry.candidate.position, rank: offset + 1, fitPercent: entry.fit, attributes: entry.candidate.attributes)
        }
        return .ranked(bags: bags, withoutDetails: withoutDetails, taste: taste(of: brews, wellRatedFrom: threshold))
    }

    /// The fit of one bag in whole percent, nil when it has no attribute the rules can compare.
    static func fitPercent(of attributes: ShopAttributes, brews: [ShopRatedBrew], scale: VocabularyRange) -> Int? {
        let wanted = attributes.comparable
        guard !wanted.isEmpty else {
            return nil
        }
        let span = scale.maximum - scale.minimum
        var total = 0.0
        var weights = 0.0
        for dimension in ShopDimension.allCases {
            guard let value = wanted[dimension] else {
                continue
            }
            let matching = brews.filter { $0.attributes.comparable[dimension] == value }
            var liking = untriedAffinity
            if !matching.isEmpty, span > 0 {
                let mean = matching.map(\.overall).reduce(0, +) / Double(matching.count)
                liking = min(1, max(0, (mean - scale.minimum) / span))
            }
            total += dimension.weight * liking
            weights += dimension.weight
        }
        return Int((100 * total / weights).rounded())
    }

    /// The taste summary: the counts, and per list the values of the well-rated brews, most often first, at most five.
    /// Equal counts keep the vocabulary's order, so the summary is the same for the same ratings.
    static func taste(of brews: [ShopRatedBrew], wellRatedFrom threshold: Double) -> ShopTaste {
        let well = brews.filter { $0.overall >= threshold }
        return ShopTaste(
            ratedBrews: brews.count,
            wellRatedBrews: well.count,
            roastLevels: favourites(Vocabulary.RoastLevel.allCases, in: well.map { $0.attributes.roastLevel.map { [$0] } ?? [] }),
            processes: favourites(Vocabulary.Process.allCases, in: well.map { $0.attributes.process.map { [$0] } ?? [] }),
            origins: favourites(Vocabulary.Origin.allCases, in: well.map { $0.attributes.origin.map { [$0] } ?? [] }),
            flavourCategories: favourites(Vocabulary.FlavourCategory.allCases, in: well.map { Array(Set($0.attributes.flavourCategories)) })
        )
    }

    private static func favourites<Value: Hashable>(_ order: [Value], in picks: [[Value]]) -> [Value] {
        var counts: [Value: Int] = [:]
        for pick in picks {
            for value in pick {
                counts[value, default: 0] += 1
            }
        }
        let ranked = order.enumerated().compactMap { offset, value in counts[value].map { (value, $0, offset) } }
        return ranked
            .sorted { $0.1 != $1.1 ? $0.1 > $1.1 : $0.2 < $1.2 }
            .prefix(favouriteLimit)
            .map(\.0)
    }
}
