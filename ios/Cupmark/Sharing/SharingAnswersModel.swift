import Foundation
import Observation

/// One of the four switches of the sharing group in Settings (ADR 0112, 0113): the three sharing answers and the offers
/// answer. Each is its own answer; none changes another.
enum SharingSwitch: CaseIterable, Hashable, Sendable, Identifiable {
    case community
    case shelf
    case roasters
    case offers

    var id: Self { self }

    /// The box of the consent screen this switch answers; nil for the offers switch.
    var box: ConsentBox? {
        switch self {
        case .community: .community
        case .shelf: .shelf
        case .roasters: .roasters
        case .offers: nil
        }
    }

    /// The identifier of the switch, also used by the UI tests.
    var identifier: String {
        switch self {
        case .community: "settings-sharing-community"
        case .shelf: "settings-sharing-shelf"
        case .roasters: "settings-sharing-roasters"
        case .offers: "settings-sharing-offers"
        }
    }
}

/// The sharing group of Settings while the lawyer preview is on (ADR 0112 point 2, ADR 0113): the three answers and the
/// offers switch, as stored, each changeable at any time.
///
/// - Turning one on asks first: `request(_:on:)` only names the switch (`pending`), and the sheet shows the text of that
///   answer again with a confirm and a cancel button; `confirmPending()` stores the answer with the current text version,
///   `cancelPending()` leaves everything as it was.
/// - Turning one off applies at once, with no sheet.
/// - Every change is a write to the local store through its setters, which queue the profile write; the outbox stops new
///   uploads and the screens follow the mode (`SharingMode`) from the store's own save. A change the store cannot save
///   leaves the stored answer as it was, so the switch is back where it was, and says so with the existing note.
@MainActor
@Observable
final class SharingAnswersModel {
    let store: AccountStore
    private(set) var answers = SharingAnswers.none
    private(set) var offers = false
    /// The time the server set for the last write of the answers; nil until it has stated one.
    private(set) var answeredAt: Date?
    /// The switch whose "turn on" sheet is up.
    private(set) var pending: SharingSwitch?
    /// The store could not be read; the switches are disabled.
    private(set) var loadFailed = false
    /// The last change could not be saved.
    private(set) var saveFailed = false

    init(store: AccountStore) {
        self.store = store
        reload()
    }

    /// Reads the store again (a pull may bring the other device's word).
    func reload() {
        do {
            let profile = try store.profile()
            answers = SharingAnswers(profile)
            offers = profile?.isReceivingOffers ?? false
            answeredAt = profile?.answeredAt
            loadFailed = false
        } catch {
            loadFailed = true
        }
    }

    func isOn(_ item: SharingSwitch) -> Bool {
        switch item {
        case .community: answers.communityNumbers
        case .shelf: answers.shelfStatistics
        case .roasters: answers.roasterTalks
        case .offers: offers
        }
    }

    /// Fewer than three answers: the app works on the phone only (`SharingMode.localOnly`).
    var isLocalOnly: Bool { !answers.areAllGiven }

    /// The person moved a switch. On: the sheet comes first and nothing is stored. Off: stored at once.
    func request(_ item: SharingSwitch, on value: Bool) {
        saveFailed = false
        guard value != isOn(item) else {
            return
        }
        if value {
            pending = item
        } else {
            apply(item, false)
        }
    }

    /// "Turn on" on the sheet.
    func confirmPending() {
        guard let item = pending else {
            return
        }
        pending = nil
        apply(item, true)
    }

    /// "Not now" on the sheet: the answer stays as it was.
    func cancelPending() {
        pending = nil
    }

    private func apply(_ item: SharingSwitch, _ value: Bool) {
        do {
            let stored: Bool
            if item == .offers {
                stored = try store.setOffersAnswer(value, version: ConsentTextVersion.current)
                if stored, !value {
                    OfferCoffeesList.shared.forget()
                }
            } else {
                var next = answers
                switch item {
                case .community: next.communityNumbers = value
                case .shelf: next.shelfStatistics = value
                case .roasters: next.roasterTalks = value
                case .offers: break
                }
                stored = try store.setSharingAnswers(next, version: ConsentTextVersion.current)
            }
            if !stored {
                saveFailed = true
            }
        } catch {
            saveFailed = true
        }
        // What the store holds is what shows: a failed change leaves the switch where it was.
        reload()
    }
}
