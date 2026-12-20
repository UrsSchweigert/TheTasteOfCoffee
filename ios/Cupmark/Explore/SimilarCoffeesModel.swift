import Foundation
import Observation

/// What the "Beans like yours" section of Explore shows.
enum SimilarCoffeesState: Equatable, Sendable {
    /// Nothing: no rated bag, no roaster known, no answer, or no match.
    case hidden
    /// The title and one locked line that opens the paywall. No request was made.
    case locked
    case suggestions([SimilarSuggestion])
}

/// Reads the coffees of the roasters of the person's best-rated bags and turns them into suggestions (ADR 0083 point f).
///
/// - A person without paid access makes no request at all: the state is `locked` (when they rated a bag) and nothing else.
///   Which people may ask is decided by `CoffeeDBAccess.level(of:)`, the one rule of every CoffeeDB path.
/// - At most `SimilarCoffees.maximumRoasters` requests, one per roaster, one at a time, the first page only
///   (`GET /roasters/{roaster_id}/coffees` with limit 100). An answer is kept in the session for the day, so a second
///   opening of Explore asks nothing.
/// - Every answer but 200 drops that roaster's coffees: a 403 (the gate), a 429 (the day cap or the hour budget, which also
///   stops the remaining roasters), 503, an answer that does not decode, no network. Nothing is shown or said of the error.
/// - No CoffeeDB picture is read or shown, and nothing is stored on disk.
@MainActor
@Observable
final class SimilarCoffeesModel {
    typealias Read = @Sendable (ResourceID) async throws -> CatalogueResult<API.CatalogueCoffeePage>

    /// The first page only, the server's largest.
    static let pageLimit = 100

    private(set) var state: SimilarCoffeesState = .hidden
    /// The roasters' names by roaster id, as the person's own bags read them; shown as the maker of a suggestion.
    private(set) var roasterNames: [String: String] = [:]
    /// Requests made by the last load, for tests.
    @ObservationIgnored private(set) var requestCount = 0

    init() {}

    /// `names` are the names the person's own bag reads gave, by roaster id; a candidate takes its roaster's name from them.
    func load(entitlement: Entitlement?, bags: [SimilarBag], roasterNames names: [String: String] = [:], read: Read?, session: CatalogueSession?) async {
        requestCount = 0
        roasterNames = names
        guard !bags.isEmpty else {
            state = .hidden
            return
        }
        guard CoffeeDBAccess.level(of: entitlement) == .open else {
            state = .locked
            return
        }
        guard let read, let session else {
            state = .hidden
            return
        }
        var candidates: [SimilarCandidate] = []
        for roasterID in SimilarCoffees.roasterIDs(of: bags) {
            if let held = session.similarCandidates(roaster: roasterID) {
                candidates += held
                continue
            }
            guard let resource = ResourceID(roasterID), !Task.isCancelled else {
                continue
            }
            requestCount += 1
            do {
                guard case .value(let page) = try await read(resource) else {
                    continue
                }
                let made = Self.candidates(of: page, roaster: roasterID)
                session.hold(similarCandidates: made, roaster: roasterID)
                candidates += made
            } catch APIError.tooManyRequests {
                break
            } catch {
                continue
            }
        }
        guard !Task.isCancelled else {
            return
        }
        let suggestions = SimilarCoffees.suggestions(bags: bags, candidates: candidates)
        state = suggestions.isEmpty ? .hidden : .suggestions(suggestions)
    }

    /// The offered coffees of a page as candidates. The picture and the roaster's texts are left behind.
    static func candidates(of page: API.CatalogueCoffeePage, roaster roasterID: String) -> [SimilarCandidate] {
        page.items.filter(\.available).map { coffee in
            SimilarCandidate(
                catalogueCoffeeID: coffee.catalogueCoffeeId,
                name: coffee.name,
                roasterID: roasterID,
                origin: coffee.prefillAttributes.origin,
                process: coffee.prefillAttributes.process,
                roastLevel: coffee.prefillAttributes.roastLevel,
                flavourCategories: coffee.flavourCategories,
                creditURL: CatalogueRecord.creditURL(coffee.coffeedbUrl)
            )
        }
    }
}
