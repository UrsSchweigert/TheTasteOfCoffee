import Foundation
import Observation

/// What the phone knows about one scanned bag the catalogue answered: its vocabulary attributes and, for the list only,
/// the catalogue's name and maker as plain text. The name and maker stay on the screen: they are never part of a request.
struct ShopBagInfo: Equatable, Sendable {
    let attributes: ShopAttributes
    let name: String?
    let maker: String?
}

/// The scanned barcodes of one "Help me choose" run: valid EAN-13 and UPC-A only, each once, at most five. Scanning here
/// adds nothing to the shelf and stores nothing.
struct ShopScanSession: Equatable, Sendable {
    static let minimum = 2
    static let maximum = 5

    private(set) var barcodes: [CanonicalBarcode] = []

    var count: Int { barcodes.count }
    var isFull: Bool { count >= Self.maximum }
    var canFinish: Bool { count >= Self.minimum }

    /// Whether `payload` was added: a valid barcode that is not in the list yet, while there is room.
    @discardableResult
    mutating func accept(_ payload: String) -> Bool {
        guard !isFull, let barcode = CanonicalBarcode(payload), !barcodes.contains(barcode) else {
            return false
        }
        barcodes.append(barcode)
        return true
    }
}

/// "Help me choose" (ADR 0078 addendum of 2026-12-19): scan 2 to 5 bags, see the ranked list at once, then ask the coach to
/// explain the order.
///
/// - Each barcode is looked up once, in the shelf's own beans first and then in the catalogue (`GET /barcodes/{barcode}`,
///   which never asks Open Food Facts). A barcode the catalogue does not know is shown as unknown and is never guessed.
/// - The ranking is `ShopRanking`: the person's own ratings against each bag's attributes. It needs no consent, no payment
///   and no coach; with too few rated brews it ranks nothing and says so.
/// - The explanation is the one request of `CoachCardModel`, with its consent, credits and label. The list and the answer
///   are held in memory only and are gone when the screen closes.
@MainActor
@Observable
final class ShopModel {
    enum Phase: Equatable {
        case scanning
        /// The barcodes are being looked up.
        case looking
        /// A lookup failed (no connection, the catalogue not reachable): the scan stays, "Try again" asks the failed ones again.
        case lookupFailed
        case result
    }

    /// One line of the list.
    struct Row: Equatable, Identifiable {
        enum Kind: Equatable {
            case ranked(rank: Int, fitPercent: Int)
            /// The catalogue does not know the barcode, or knows nothing about the coffee to compare.
            case unknown
        }

        /// The place in the scan, 1 to 5.
        let position: Int
        let kind: Kind
        let info: ShopBagInfo?

        var id: Int { position }
    }

    private(set) var phase: Phase = .scanning
    private(set) var session = ShopScanSession()
    private(set) var rows: [Row] = []
    /// Set when the person has too few rated brews: nothing is ranked.
    private(set) var tooFewRatings: Int?
    /// The coach part of the result; nil when there is nothing to explain (fewer than two ranked bags, too few ratings).
    private(set) var coach: CoachCardModel?
    /// The person has paid access (the trial counts); set by the screen. Without it the coach part never asks anything.
    var hasPaidAccess = false

    /// Looks one barcode up: the bag's information, nil when the catalogue does not know it, a thrown error when it could
    /// not be asked.
    typealias Lookup = @MainActor @Sendable (CanonicalBarcode) async throws -> ShopBagInfo?

    @ObservationIgnored private let lookup: Lookup
    @ObservationIgnored private let history: @MainActor () -> [ShopRatedBrew]
    @ObservationIgnored private let makeCoach: @MainActor (API.CoachShopRequest) -> CoachCardModel?
    @ObservationIgnored private var infos: [Int: ShopBagInfo?] = [:]
    @ObservationIgnored private var looking: Task<Void, Never>?

    init(
        lookup: @escaping Lookup,
        history: @escaping @MainActor () -> [ShopRatedBrew],
        makeCoach: @escaping @MainActor (API.CoachShopRequest) -> CoachCardModel?
    ) {
        self.lookup = lookup
        self.history = history
        self.makeCoach = makeCoach
    }

    var scannedCount: Int { session.count }
    var canFinish: Bool { phase == .scanning && session.canFinish }

    // MARK: - Scanning

    /// A raw payload from the camera. Returns whether it was a new bag; the last of five ends the scan by itself.
    @discardableResult
    func scanned(_ payload: String) -> Bool {
        guard phase == .scanning, session.accept(payload) else {
            return false
        }
        if session.isFull {
            finish()
        }
        return true
    }

    /// "Done": the bags scanned so far are looked up and ranked. Needs at least two.
    func finish() {
        guard phase == .scanning, session.canFinish else {
            return
        }
        startLookups()
    }

    /// "Scan again": forgets the list and the answer and starts a new scan.
    func startOver() {
        looking?.cancel()
        looking = nil
        coach?.stop()
        coach = nil
        session = ShopScanSession()
        infos = [:]
        rows = []
        tooFewRatings = nil
        phase = .scanning
    }

    /// "Try again" after a failed lookup.
    func retry() {
        guard phase == .lookupFailed else {
            return
        }
        startLookups()
    }

    /// The screen went away: a lookup or a request on its way is cancelled.
    func stop() {
        looking?.cancel()
        looking = nil
        coach?.stop()
    }

    // MARK: - Lookups and the list

    private func startLookups() {
        phase = .looking
        let pending = session.barcodes.enumerated().filter { infos[$0.offset + 1] == nil }
        looking = Task { [weak self] in
            await self?.lookUp(pending.map { (position: $0.offset + 1, barcode: $0.element) })
        }
    }

    private func lookUp(_ pending: [(position: Int, barcode: CanonicalBarcode)]) async {
        let lookup = self.lookup
        var failed = false
        await withTaskGroup(of: (Int, Result<ShopBagInfo?, Error>).self) { group in
            for item in pending {
                group.addTask {
                    do {
                        return (item.position, .success(try await lookup(item.barcode)))
                    } catch {
                        return (item.position, .failure(error))
                    }
                }
            }
            for await (position, result) in group {
                switch result {
                case .success(let info): infos[position] = .some(info)
                case .failure: failed = true
                }
            }
        }
        guard !Task.isCancelled else {
            return
        }
        guard !failed else {
            phase = .lookupFailed
            return
        }
        buildList()
    }

    private func buildList() {
        let candidates: [ShopCandidate] = session.barcodes.indices.compactMap { index in
            guard case .some(.some(let info)) = infos[index + 1] else {
                return nil
            }
            return ShopCandidate(position: index + 1, attributes: info.attributes)
        }
        let unknownPositions = Set(session.barcodes.indices.map { $0 + 1 }).subtracting(candidates.map(\.position))
        switch ShopRanking.rank(candidates, brews: history()) {
        case .tooFewRatings(let rated):
            tooFewRatings = rated
            rows = []
        case .ranked(let bags, let withoutDetails, let taste):
            tooFewRatings = nil
            let unranked = unknownPositions.union(withoutDetails)
            let ranked = bags.map { bag in
                Row(position: bag.position, kind: .ranked(rank: bag.rank, fitPercent: bag.fitPercent), info: infos[bag.position] ?? nil)
            }
            let unknown = unranked.sorted().map { position in
                Row(position: position, kind: .unknown, info: nil)
            }
            rows = ranked + unknown
            if let request = ShopRequestBuilder.request(bags: bags, unknownBags: unranked.count, taste: taste) {
                if let card = makeCoach(request) {
                    coach = card
                    // The button and the credits show once the status says the coach is available.
                    let paid = hasPaidAccess
                    Task { await card.loadStatus(hasPaidAccess: paid) }
                }
            }
        }
        phase = .result
    }
}
