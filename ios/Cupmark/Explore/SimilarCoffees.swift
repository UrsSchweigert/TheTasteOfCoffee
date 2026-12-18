import Foundation

// "Beans like yours" (ADR 0083 point f): the coffees a roaster offers that look like the beans the person rated best.
// A pure model over plain values. It reads the catalogue's own details only (origin, process, roast level and the flavour
// categories a roaster declares) and the person's own bags; no community score, number of raters or rank is part of any
// input type here, so it works at zero raters and never leaks anyone's rating.

/// One of the person's own bags, as far as the model needs it. Made on the phone from the local store.
struct SimilarBag: Equatable, Sendable {
    /// The person's own mean overall of the bag on the rating scale.
    let meanScore: Double
    /// The roaster of the bag's coffee as the server last answered it in this session, nil when not known.
    let roasterID: String?
    /// The catalogue coffee the bag was made from, nil for any other bag.
    let catalogueCoffeeID: String?
    let origin: Vocabulary.Origin?
    let process: Vocabulary.Process?
    let roastLevel: Vocabulary.RoastLevel?
    /// The flavour notes the person picked when rating the bag's brews.
    let flavourNotes: [Vocabulary.FlavourNote]
}

/// One coffee a roaster offers, as `GET /roasters/{roaster_id}/coffees` lists it. The name is the catalogue's text and is
/// shown as plain text only.
struct SimilarCandidate: Equatable, Sendable, Identifiable {
    let catalogueCoffeeID: String
    let name: String
    let roasterID: String
    let origin: Vocabulary.Origin?
    let process: Vocabulary.Process?
    let roastLevel: Vocabulary.RoastLevel?
    /// The categories the roaster declares; nil means not known, which is not the same as none.
    let flavourCategories: [Vocabulary.FlavourCategory]?
    /// The coffee's page on coffeedb.pro, the target of its credit; nil unless it is https on coffeedb.pro.
    var creditURL: URL?

    var id: String { catalogueCoffeeID }
}

/// What a suggested coffee has in common with a bag, in the order the reason reads.
enum SimilarAttribute: Equatable, Hashable, Sendable {
    case process(Vocabulary.Process)
    case origin(Vocabulary.Origin)
    case roastLevel(Vocabulary.RoastLevel)
    case flavour(Vocabulary.FlavourCategory)
}

struct SimilarSuggestion: Equatable, Sendable, Identifiable {
    let candidate: SimilarCandidate
    let shared: [SimilarAttribute]

    var id: String { candidate.catalogueCoffeeID }
}

enum SimilarCoffees {
    /// A bag counts as best-rated from this mean on (4 or 5 beans, ADR 0057).
    static let minimumRating = 4.0
    static let maximumResults = 5
    /// Roasters asked at most, so one opening of Explore makes at most this many requests.
    static let maximumRoasters = 3
    /// The least a suggestion must score: an origin alone, or a process with a roast level, or a process with a category.
    static let minimumScore = 3
    /// Shared flavour categories that count at most.
    static let maximumCategoryPoints = 3

    private static let originPoints = 3
    private static let processPoints = 2
    private static let roastPoints = 1

    static func isBestRated(_ bag: SimilarBag) -> Bool {
        bag.meanScore >= minimumRating
    }

    /// The roasters to ask: those of the best-rated bags, best first, each once, at most `maximumRoasters`. A bag without a
    /// roaster adds none.
    static func roasterIDs(of bags: [SimilarBag]) -> [String] {
        let best = bags.filter(isBestRated).enumerated().sorted { first, second in
            first.element.meanScore != second.element.meanScore ? first.element.meanScore > second.element.meanScore : first.offset < second.offset
        }
        var ids: [String] = []
        for (_, bag) in best {
            if let id = bag.roasterID, !ids.contains(id) {
                ids.append(id)
            }
        }
        return Array(ids.prefix(maximumRoasters))
    }

    /// At most five coffees, best match first. The coffees of the person's own bags are left out. Equal scores go to the
    /// better rated bag, then to the smaller id, so the same shelves and the same catalogue always give the same list.
    static func suggestions(bags: [SimilarBag], candidates: [SimilarCandidate]) -> [SimilarSuggestion] {
        let best = bags.filter(isBestRated)
        guard !best.isEmpty else {
            return []
        }
        let own = Set(bags.compactMap(\.catalogueCoffeeID))
        var seen: Set<String> = []
        var scored: [(suggestion: SimilarSuggestion, score: Int, meanScore: Double)] = []
        for candidate in candidates where !own.contains(candidate.catalogueCoffeeID) && seen.insert(candidate.catalogueCoffeeID).inserted {
            var top: (shared: [SimilarAttribute], score: Int, meanScore: Double)?
            for bag in best {
                let match = compare(bag, with: candidate)
                guard match.score >= minimumScore else {
                    continue
                }
                if top == nil || match.score > top?.score ?? 0 || (match.score == top?.score && bag.meanScore > top?.meanScore ?? 0) {
                    top = (match.shared, match.score, bag.meanScore)
                }
            }
            if let top {
                scored.append((SimilarSuggestion(candidate: candidate, shared: top.shared), top.score, top.meanScore))
            }
        }
        scored.sort { first, second in
            if first.score != second.score {
                return first.score > second.score
            }
            if first.meanScore != second.meanScore {
                return first.meanScore > second.meanScore
            }
            return first.suggestion.id < second.suggestion.id
        }
        return scored.prefix(maximumResults).map(\.suggestion)
    }

    /// The categories of the notes the person picked, in the vocabulary's order.
    static func categories(of notes: [Vocabulary.FlavourNote]) -> [Vocabulary.FlavourCategory] {
        let picked = Set(notes.map(\.flavourCategory))
        return Vocabulary.FlavourCategory.allCases.filter { picked.contains($0) }
    }

    private static func compare(_ bag: SimilarBag, with candidate: SimilarCandidate) -> (shared: [SimilarAttribute], score: Int) {
        var shared: [SimilarAttribute] = []
        var score = 0
        if let process = bag.process, process == candidate.process, RankingFacetValues.processes.contains(process) {
            shared.append(.process(process))
            score += processPoints
        }
        if let origin = bag.origin.map(country), let other = candidate.origin.map(country), origin == other,
            RankingFacetValues.origins.contains(origin) {
            shared.append(.origin(origin))
            score += originPoints
        }
        if let roast = bag.roastLevel, roast == candidate.roastLevel {
            shared.append(.roastLevel(roast))
            score += roastPoints
        }
        if let declared = candidate.flavourCategories {
            let common = categories(of: bag.flavourNotes).filter { declared.contains($0) }
            for category in common {
                shared.append(.flavour(category))
            }
            score += min(common.count, maximumCategoryPoints)
        }
        return (shared, score)
    }

    private static func country(_ origin: Vocabulary.Origin) -> Vocabulary.Origin {
        origin.country ?? origin
    }
}
