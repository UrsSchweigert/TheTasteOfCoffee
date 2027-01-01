import Foundation
import Observation

// The "Buy again" card on a person's own bag (ADR 0127). The server answers every barcode a listed shop sells and is
// told nothing about the person's coffees: the phone matches the bag's barcode itself, never a name. Nothing here records
// a placement event.

/// The reads of the card; a fake in the tests.
protocol BagOfferReading: Sendable {
    func listOfferCoffees() async throws -> API.OfferCoffees
    func listDeals() async throws -> API.Deals
}

extension APIClient: BagOfferReading {}

/// The list of `GET /offers/coffees`, asked at most once a UTC day and kept in one file in Caches, outside the store. It
/// is dropped when offers are switched off and with the account's local data. A request that got no answer is tried again
/// later; any other failure counts for the day, as an empty list.
@MainActor
final class OfferCoffeesList {
    static let shared = OfferCoffeesList()

    nonisolated static var standardFile: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appending(path: "OfferCoffees.json", directoryHint: .notDirectory)
    }

    private struct Kept: Codable {
        var day: String
        var coffees: [API.OfferCoffee]
    }

    private let file: URL?
    private let now: @Sendable () -> Date
    private var inFlight: Task<[API.OfferCoffee], Never>?
    /// Raised by `forget`, so an answer that was out meanwhile is not kept.
    private var generation = 0

    init(file: URL? = OfferCoffeesList.standardFile, now: @escaping @Sendable () -> Date = { Date() }) {
        self.file = file
        self.now = now
    }

    /// Today's list, from the file or else from the server. Empty on any failure. Screens that ask at the same time share
    /// one request.
    func coffees(reader: any BagOfferReading) async -> [API.OfferCoffee] {
        let day = PlacementEventBatcher.utcDay(of: now())
        if let file, let data = try? Data(contentsOf: file), let kept = try? JSONDecoder().decode(Kept.self, from: data),
           kept.day == day {
            return kept.coffees
        }
        if let inFlight {
            return await inFlight.value
        }
        let asked = generation
        let request = Task { () -> [API.OfferCoffee] in
            do {
                let coffees = try await reader.listOfferCoffees().coffees
                keep(coffees, day: day, asked: asked)
                return coffees
            } catch APIError.transport {
                return []
            } catch is CancellationError {
                return []
            } catch {
                keep([], day: day, asked: asked)
                return []
            }
        }
        inFlight = request
        let answer = await request.value
        if asked == generation {
            inFlight = nil
        }
        return asked == generation ? answer : []
    }

    func forget() {
        generation += 1
        inFlight = nil
        OfferCoffeesList.remove(file)
    }

    nonisolated static func remove(_ file: URL?) {
        if let file {
            try? FileManager.default.removeItem(at: file)
        }
    }

    private func keep(_ coffees: [API.OfferCoffee], day: String, asked: Int) {
        guard asked == generation, let file, let data = try? JSONEncoder().encode(Kept(day: day, coffees: coffees)) else {
            return
        }
        try? data.write(to: file, options: .atomic)
    }
}

/// What the card shows: the shop that sells the bag's barcode and, where one applies today, its deal.
struct BagOffer: Equatable {
    let coffee: API.OfferCoffee
    var deal: API.Deal?
}

/// The card of one bag screen. Nothing is asked unless the offers switch is on (`.on`, not `.asBefore`), the person is
/// signed in and the bag has a 13-digit barcode.
@MainActor
@Observable
final class BagOfferModel {
    private(set) var offer: BagOffer?
    @ObservationIgnored private let list: OfferCoffeesList
    @ObservationIgnored private let now: @Sendable () -> Date

    init(list: OfferCoffeesList = .shared, now: @escaping @Sendable () -> Date = { Date() }) {
        self.list = list
        self.now = now
    }

    func load(barcode: String?, state: OffersState, isSignedIn: Bool, reader: (any BagOfferReading)?) async {
        if state == .off {
            list.forget()
        }
        guard state == .on, isSignedIn, let reader, let barcode, BagOfferModel.isEAN13(barcode) else {
            offer = nil
            return
        }
        let coffees = await list.coffees(reader: reader)
        guard !Task.isCancelled else {
            return
        }
        guard let coffee = coffees.first(where: { $0.barcode == barcode }),
              PlacementEventBatcher.isPlacementID(coffee.placementId) else {
            offer = nil
            return
        }
        var deal: API.Deal?
        if let dealID = coffee.dealId, let deals = try? await reader.listDeals().deals {
            deal = deals.first { $0.placementId == dealID && DealShelf.isCurrent($0, at: now()) }
        }
        guard !Task.isCancelled else {
            return
        }
        offer = BagOffer(coffee: coffee, deal: deal)
    }

    nonisolated static func isEAN13(_ code: String) -> Bool {
        code.utf8.count == 13 && code.utf8.allSatisfy { (48...57).contains($0) }
    }
}
