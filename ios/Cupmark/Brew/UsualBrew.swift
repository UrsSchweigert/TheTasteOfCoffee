import Foundation

/// "Same again": the usual brew of a bag saved at once. It takes the numbers of the bag's newest brew and the current
/// time, writes the brew through the brew form's own save (so the store write, the outbox entry and the haptic are the
/// ones of every brew), and hands back what the rating needs. The home screen's button and the App Shortcut both call
/// `save(bag:in:)`; nothing here has a path of its own to the store. Nothing is typed and nothing new is stored.
enum UsualBrew {
    /// A brew `save(bag:in:)` wrote: its local id, and the brew whose numbers it took (the rating offers that brew's
    /// rating, as after a repeat).
    struct Saved: Hashable, Sendable {
        let brewID: UUID
        let copiedFrom: UUID?
    }

    enum Outcome: Equatable, Sendable {
        case saved(Saved)
        /// The bag has no earlier brew of its own, is finished or is gone: nothing was written.
        case noEarlierBrew
        /// The numbers could not be saved: nothing was written.
        case failed
        /// The app was not ready to answer (no home screen, or a brew is open).
        case notReady
    }

    /// Whether "Same again" is offered: the bag has a brew of its own and is not finished. The same rule as the brew
    /// form's copy of the last brew (`BrewStart.forAddBrew`). Pure, so it is tested without a store.
    static func isOffered(bagHasOwnBrew: Bool, bagIsFinished: Bool) -> Bool {
        BrewStart.forAddBrew(bagHasOwnBrew: bagHasOwnBrew, bagIsFinished: bagIsFinished) == .ownLastBrew
    }

    /// Saves a brew of the bag with this local id with the numbers of its newest brew and `now`. Every call is one
    /// brew: a second call, even a moment later, makes a second brew; the person asks for each one with a tap.
    @MainActor
    static func save(
        bag localID: UUID,
        in store: AccountStore,
        now: @escaping () -> Date = { Date() },
        haptics: any Haptics = SystemHaptics()
    ) -> Outcome {
        guard store.addBrewStart(forBag: localID) == .ownLastBrew else {
            return .noEarlierBrew
        }
        let form = BrewFormModel(shelfEntry: localID, store: store, now: now, start: .ownLastBrew, haptics: haptics)
        guard let brewID = form.save() else {
            return .failed
        }
        return .saved(Saved(brewID: brewID, copiedFrom: form.copiedBrewID))
    }
}

extension AccountStore {
    /// Whether "Same again" is offered for the bag with this local id, read from the store now.
    func offersSameAgain(forBag localID: UUID) -> Bool {
        addBrewStart(forBag: localID) == .ownLastBrew
    }
}
