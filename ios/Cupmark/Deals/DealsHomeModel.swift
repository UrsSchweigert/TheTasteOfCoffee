import Foundation
import Observation

// The "Deals" row and list (ADR 0121 point 6). The row exists only behind the lawyer preview's build switch, for a
// signed-in person, and only while the server says there are deals. Nothing about a deal is kept on the phone.

/// The two reads of the deals; a fake in the tests.
protocol DealsReading: Sendable {
    func getOffersStatus() async throws -> API.OffersStatus
    func listDeals() async throws -> API.Deals
}

extension APIClient: DealsReading {}

/// What the title screen keeps for the deals: whether the row shows, and the counter of shown and tapped deals.
///
/// `GET /offers/status` is asked at most once a UTC day; the day and the yes or no of the answer are kept in the app's
/// defaults (nothing about a person or a deal). A request that got no answer is not counted and is tried again. With the
/// build switch off or without a sign-in nothing is asked and nothing shows.
@MainActor
@Observable
final class DealsHomeModel {
    nonisolated static let dayKey = "dealsStatusDay"
    nonisolated static let answerKey = "dealsStatusAvailable"

    private(set) var isRowShown = false
    @ObservationIgnored let previewSwitch: LawyerPreviewConsent
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: @Sendable () -> Date
    @ObservationIgnored private let consent: @MainActor () -> PlacementCountingConsent
    @ObservationIgnored private var isAsking = false
    @ObservationIgnored private var keptBatcher: PlacementEventBatcher?
    @ObservationIgnored private var keptPictures: DealPictures?

    init(
        previewSwitch: LawyerPreviewConsent = .live,
        defaults: UserDefaults = .standard,
        now: @escaping @Sendable () -> Date = { Date() },
        consent: @escaping @MainActor () -> PlacementCountingConsent = { PlacementCountingConsent.app }
    ) {
        self.previewSwitch = previewSwitch
        self.defaults = defaults
        self.now = now
        self.consent = consent
    }

    /// Sets `isRowShown`, asking the server only when nothing was answered today. Any error hides the row.
    func load(reader: (any DealsReading)?, isSignedIn: Bool) async {
        guard previewSwitch.isOn, isSignedIn, let reader else {
            isRowShown = false
            return
        }
        let today = PlacementEventBatcher.utcDay(of: now())
        if defaults.string(forKey: Self.dayKey) == today {
            isRowShown = defaults.bool(forKey: Self.answerKey)
            return
        }
        guard !isAsking else {
            return
        }
        isAsking = true
        defer { isAsking = false }
        do {
            let status = try await reader.getOffersStatus()
            keep(status.dealsAvailable, day: today)
        } catch APIError.transport {
            isRowShown = false
        } catch is CancellationError {
            isRowShown = false
        } catch {
            keep(false, day: today)
        }
    }

    /// The bags' pictures, made once and shared by the list and the title screen.
    func pictures(reader: (any DealPictureReading)?, vision: PackageVision) -> DealPictures {
        if let keptPictures {
            return keptPictures
        }
        let made = DealPictures(reader: reader, vision: vision)
        keptPictures = made
        return made
    }

    /// The batcher of placement events, made once; it records nothing without the counting consent.
    func batcher(client: any PlacementEventSending) -> PlacementEventBatcher {
        if let keptBatcher {
            return keptBatcher
        }
        let made = PlacementEventBatcher(client: client, defaults: defaults, now: now, consent: consent)
        keptBatcher = made
        return made
    }

    /// The foreground: sends what is due. Nothing with the build switch off.
    func sendEvents(client: (any PlacementEventSending)?) async {
        guard previewSwitch.isOn, let client else {
            return
        }
        await batcher(client: client).sendIfDue()
    }

    /// Forgets the day's answer (UI-test launches).
    nonisolated static func forget(in defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: dayKey)
        defaults.removeObject(forKey: answerKey)
    }

    private func keep(_ available: Bool, day: String) {
        defaults.set(day, forKey: Self.dayKey)
        defaults.set(available, forKey: Self.answerKey)
        isRowShown = available
    }
}
