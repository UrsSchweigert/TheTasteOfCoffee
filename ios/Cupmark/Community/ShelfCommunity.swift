import Foundation
import Observation

/// The one read of the shelf's community numbers (`GET /shelf_community`), as a seam so tests and UI-test launches give
/// a fixed answer. `APIClient` is the real one. The request holds nothing: the server takes the beans from the caller's
/// own shelf.
protocol ShelfCommunityReading: Sendable {
    func getShelfCommunity() async throws -> API.ShelfCommunity
}

extension APIClient: ShelfCommunityReading {}

/// What the tag under a bag of the shelf scene shows (docs/design/community-on-your-bags.md section 2). Every number is
/// the server's; nothing is counted or computed here. The type has no field that could hold a count below the minimum
/// of raters.
enum ShelfCommunityTag: Equatable, Sendable {
    /// The numbers: the tag reads `4.2 (23)` and unfolds the panel.
    case numbers(Numbers)
    /// A free person who has not rated the coffee: "Rate it to see".
    case locked

    struct Numbers: Equatable, Sendable {
        let overall: Double
        let raters: Int
        /// False when the server says the bean was added by a user.
        let verified: Bool?
        /// The full view of a paid person. False: the overall only (give-to-get).
        let isFull: Bool
        let buyAgainShare: Double?
        let flavourNotes: [Vocabulary.FlavourNote]
    }

    /// The tag for one item of the server's answer, nil for an empty slot: `not_enough_ratings`, a body that names fewer
    /// than the minimum of raters (owner, 2026-12-18: under the bags nothing shows for too few raters, no sentence and no number, and
    /// the row keeps its place), `not_available`, and a body that breaks the contract (a mean off the scale, no overall).
    /// `paid` is what the device knows; the device never widens what the server sent.
    static func tag(from item: API.ShelfCommunityItem, paid: Bool) -> ShelfCommunityTag? {
        switch item.status {
        case .locked:
            return .locked
        case .notEnoughRatings, .notAvailable:
            return nil
        case .ok, .overallOnly:
            break
        }
        guard let overall = item.overall, let raters = item.raters, raters >= CommunityState.minimumRaters else {
            return nil
        }
        let scale = Vocabulary.Ranges.scale
        guard scale.minimum <= overall, overall <= scale.maximum else {
            return nil
        }
        let isFull = item.status == .ok && paid
        var share = isFull ? item.buyAgainShare : nil
        if let value = share, !(0...1).contains(value) {
            share = nil
        }
        return .numbers(Numbers(
            overall: overall,
            raters: raters,
            verified: item.verified,
            isFull: isFull,
            buyAgainShare: share,
            flavourNotes: isFull ? Array((item.flavourNotes ?? []).prefix(3)) : []
        ))
    }

    /// Whether a tap on the tag unfolds the panel.
    var unfolds: Bool {
        if case .numbers = self {
            return true
        }
        return false
    }
}

/// The community numbers of the title screen's bags and the panel that is open (ADR 0098), kept in memory.
///
/// - One `GET /shelf_community` per opening of the title screen's session, never one per bag. It is read again only
///   when the set of the current bags' server bean ids changed or the paid flag changed. A read that failed in a way
///   that may pass by itself (offline, too many requests, a server error) is tried again on its own after 2, 4 and 8
///   seconds: at app start the server is busy with all the start-up reads and often turns one away. After that, and
///   after any other failure, it is tried again at most once a minute.
/// - Nothing is stored or queued: no SwiftData, outbox, defaults or file. The model lives with the title screen.
/// - The app never decides a threshold: it shows what the server sent.
@MainActor
@Observable
final class ShelfCommunityModel {
    /// The least time between two reads after a failed one, once the quick tries are spent.
    static let retryPause: TimeInterval = 60
    /// The pauses before the quick tries again after a failure that may pass by itself (`APIError.isRetryable`).
    static let quickRetryPauses: [Duration] = [.seconds(2), .seconds(4), .seconds(8)]

    /// The tags by the server's bean id.
    private(set) var tags: [String: ShelfCommunityTag] = [:]
    /// What the device knows of paid access; set before the first draw of the tag row, from the cached entitlement.
    private(set) var isPaid = false
    /// The bean whose panel is open, nil when none is.
    private(set) var openBeanID: String?
    /// The last read was refused with 403 `consent_required` (ADR 0120): no row of tags, as in local-only mode, and
    /// never a subscription offer. A later good read ends it.
    private(set) var isRefusedForConsent = false
    /// Requests made, for tests.
    @ObservationIgnored private(set) var readCount = 0

    private struct Key: Equatable {
        let beans: [String]
        let paid: Bool
    }

    @ObservationIgnored private var loadedKey: Key?
    @ObservationIgnored private var wanted: Key?
    @ObservationIgnored private var failedAt: (key: Key, at: Date)?
    @ObservationIgnored private var isReading = false
    /// Waits out a pause between the quick tries; tests pass one that returns at once.
    @ObservationIgnored private let sleep: @Sendable (Duration) async -> Void

    init(sleep: @escaping @Sendable (Duration) async -> Void = { pause in try? await Task.sleep(for: pause) }) {
        self.sleep = sleep
    }

    /// Whether the row of tags is drawn at all: paid access, or at least one rated current bag. No teaser row for a
    /// free person who has rated none.
    func showsRow(hasRatedBag: Bool) -> Bool {
        !isRefusedForConsent && (isPaid || hasRatedBag)
    }

    func setPaid(_ paid: Bool) {
        guard paid != isPaid else {
            return
        }
        isPaid = paid
        if !paid {
            // The numbers shown while access was paid go with it; the next read brings the free ones.
            tags = [:]
            loadedKey = nil
            closePanel()
        }
    }

    /// The tag of a bag, nil for an empty slot.
    func tag(forBean beanID: String?) -> ShelfCommunityTag? {
        guard let beanID else {
            return nil
        }
        return tags[beanID]
    }

    /// Reads the numbers for `beanIDs` (the current bags' server ids, in shelf order, ULIDs only). Nothing is asked for
    /// the same beans and paid flag that were read, nor for a read that failed in the last minute, nor for no beans.
    ///
    /// The request runs in a task of its own, so a screen task that is cancelled while it waits (the screen asks again
    /// because the beans changed) neither loses the answer nor leaves the model waiting: whoever calls while a read is
    /// running only says what is wanted now, and the running read goes on with that.
    func load(beanIDs: [String], reader: (any ShelfCommunityReading)?, mode: SharingMode = .community, now: Date = Date()) async {
        // Local-only mode (ADR 0112 point 3): no community on your bags, no request.
        guard !mode.isLocalOnly else {
            wanted = nil
            tags = [:]
            loadedKey = nil
            closePanel()
            return
        }
        var unique: [String] = []
        for id in beanIDs where ResourceID(id) != nil && !unique.contains(id) {
            unique.append(id)
        }
        guard !unique.isEmpty else {
            wanted = nil
            tags = [:]
            loadedKey = nil
            closePanel()
            return
        }
        wanted = Key(beans: unique.sorted(), paid: isPaid)
        guard let reader, !isReading else {
            return
        }
        isReading = true
        defer {
            isReading = false
        }
        // The quick tries spent for `quickRetryKey`; a new key starts again from none.
        var quickRetryKey: Key?
        var quickRetries = 0
        while let key = wanted, key != loadedKey {
            if let failedAt, failedAt.key == key, now.timeIntervalSince(failedAt.at) < Self.retryPause {
                return
            }
            readCount += 1
            let result = await Task { try await reader.getShelfCommunity() }.result
            guard wanted == key else {
                // The beans or the paid flag changed while the read ran: read again for what is wanted now.
                continue
            }
            switch result {
            case .success(let answer):
                var read: [String: ShelfCommunityTag] = [:]
                for item in answer.items where key.beans.contains(item.beanId) {
                    if let tag = ShelfCommunityTag.tag(from: item, paid: key.paid) {
                        read[item.beanId] = tag
                    }
                }
                tags = read
                loadedKey = key
                failedAt = nil
                isRefusedForConsent = false
                if let openBeanID, read[openBeanID]?.unfolds != true {
                    closePanel()
                }
            case .failure(let error):
                // Empty slots, no error line. A refusal for missing sharing answers hides the row.
                isRefusedForConsent = (error as? APIError) == .consentRequired
                tags = [:]
                loadedKey = nil
                closePanel()
                if quickRetryKey != key {
                    quickRetryKey = key
                    quickRetries = 0
                }
                // A failure that may pass by itself is tried again soon, a few times. The pause runs in a task of its
                // own, like the read: a screen task cancelled meanwhile only says what is wanted now, and the loop
                // goes on with that (local-only mode or no beans end it).
                if (error as? APIError)?.isRetryable == true, quickRetries < Self.quickRetryPauses.count {
                    let pause = Self.quickRetryPauses[quickRetries]
                    quickRetries += 1
                    await Task { [sleep] in await sleep(pause) }.value
                    continue
                }
                // The next appearance tries again after a minute.
                failedAt = (key, now)
                return
            }
        }
    }

    // MARK: - The panel's full read

    @ObservationIgnored private var detailModels: [String: ExploreBeanModel] = [:]
    @ObservationIgnored private var detailsReading: Set<String> = []

    /// The full community page of a bean for the panel's "Details" group, made once and kept for the session.
    func details(forBean beanID: String, reader: (any ExploreReading)?, names: ExploreNames) -> ExploreBeanModel {
        if let kept = detailModels[beanID] {
            return kept
        }
        let made = ExploreBeanModel(beanID: beanID, reader: reader, names: names)
        detailModels[beanID] = made
        return made
    }

    /// Reads `GET /beans/{bean_id}/community` when a paid panel unfolds. An answer that was read is kept for the session
    /// and not asked again; a failed or cancelled read is asked again at the next unfold. Returns the model.
    @discardableResult
    func loadDetails(forBean beanID: String, reader: (any ExploreReading)?, names: ExploreNames, entitlement: Entitlement?, mode: SharingMode = .community) async -> ExploreBeanModel {
        let model = details(forBean: beanID, reader: reader, names: names)
        if case .numbers = model.state {
            return model
        }
        guard !detailsReading.contains(beanID) else {
            return model
        }
        detailsReading.insert(beanID)
        defer {
            detailsReading.remove(beanID)
        }
        await model.load(entitlement: entitlement, mode: mode)
        return model
    }

    // MARK: - The panel

    /// A tap on a tag: opens that bag's panel, a second tap on the same tag closes it, a tap on another tag switches.
    func toggle(bean beanID: String) {
        guard tags[beanID]?.unfolds == true else {
            return
        }
        openBeanID = openBeanID == beanID ? nil : beanID
    }

    func closePanel() {
        openBeanID = nil
    }
}
