import Foundation
import Observation

/// The second and third step of moving brews (ADR 0104), for several brews from a bag and for one brew from its own
/// screen: the list of bags to move to, the chosen bag and the confirmation. One flow, so a move of one brew and a
/// move of many go the same way.
///
/// Everything is read from and written to the local store (`AccountStore.moveBrews`), so it works offline; nothing
/// is typed. A bag made through the add flow joins the list like any other, and the flow chooses it.
@MainActor
@Observable
final class MoveBrewsFlow {
    /// Why a move wrote nothing. The store changed nothing in any of these cases.
    enum Failure: Equatable, Sendable {
        /// A brew was saved with a newer vocabulary than the app has.
        case readOnly
        /// A brew or the bag is no longer there.
        case gone
        /// The write itself failed.
        case notSaved
    }

    let store: AccountStore
    let brewIDs: [UUID]
    private let vocabulary: VocabularyStore
    private let language: VocabularyLanguage
    private let now: () -> Date
    private let calendar: Calendar
    private(set) var targets = MoveTargetList.empty
    /// The bag the person chose, until the confirmation is answered.
    private(set) var chosen: UUID?
    private(set) var failure: Failure?

    init(
        store: AccountStore,
        brews: [UUID],
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        now: @escaping () -> Date = { Date() },
        calendar: Calendar = .current
    ) {
        self.store = store
        brewIDs = brews
        self.vocabulary = vocabulary
        self.language = language
        self.now = now
        self.calendar = calendar
    }

    /// The brews to move that are still there.
    private func liveBrews() -> [StoredBrew] {
        brewIDs.compactMap { id in
            guard let brew = try? store.brew(localID: id), brew.syncState != .pendingDelete else {
                return nil
            }
            return brew
        }
    }

    /// Reads the bags again: after a save of the store, and when the list is shown.
    func reload() {
        let brews = liveBrews()
        let sources = Set(brews.compactMap { brew in brew.shelfEntry?.localID })
        let shelf = ShelfModel(store: store, now: now, calendar: calendar)
        shelf.reload()
        let store = self.store
        targets = MoveTargetList.make(rows: shelf.rows, excluding: sources) { bagID in
            guard let bag = try? store.shelfEntry(localID: bagID), let target = try? store.isLocalOnly(bag) else {
                return true
            }
            return brews.contains { brew in (try? store.isLocalOnly(brew)) != target }
        }
        if let chosen, !targets.rows.contains(where: { row in row.id == chosen }) {
            self.chosen = nil
        }
    }

    /// The person chose a bag: the confirmation asks. A bag that is not in the list (gone meanwhile) is not chosen.
    func choose(_ bagID: UUID) {
        failure = nil
        reload()
        chosen = targets.rows.contains(where: { row in row.id == bagID }) ? bagID : nil
    }

    /// The confirmation was cancelled: the list stays as it is.
    func clearChoice() {
        chosen = nil
    }

    /// How many of the brews move (those already on the chosen bag stay) and how many of them are rated.
    func count(to bagID: UUID?) -> MoveCount {
        let moving = liveBrews().filter { brew in brew.shelfEntry?.localID != bagID }
        return MoveCount(brews: moving.count, rated: moving.filter { brew in brew.rating != nil }.count)
    }

    /// The name of a bag as the shelf shows it.
    func name(of bagID: UUID) -> String {
        let entry = try? store.shelfEntry(localID: bagID)
        return ShelfBeanSummary(bag: entry).title(vocabulary: vocabulary, language: language)
    }

    /// The question for the chosen bag, with the sentence about the coffee where the coffee changes. Nil without a
    /// chosen bag.
    func confirmation(locale: Locale = .current, bundle: Bundle = .main) -> MoveConfirmation? {
        guard let chosen else {
            return nil
        }
        let title = MoveBrewsTexts.confirmationTitle(count(to: chosen), bag: name(of: chosen), locale: locale, bundle: bundle)
        guard changesCoffee(to: chosen) else {
            return MoveConfirmation(title: title, coffeeSentence: nil)
        }
        let bean = (try? store.shelfEntry(localID: chosen))?.bean
        let coffee = ShelfBeanSummary(bean).title(vocabulary: vocabulary, language: language)
        return MoveConfirmation(title: title, coffeeSentence: L10n.moveBrewsConfirmNewCoffee(coffee, bundle: bundle))
    }

    /// Whether the brews' coffee is another one on `bagID` (ADR 0064 point 12: a rating counts for the coffee of its
    /// bag). The same bean, the same bean on the server or the same catalogue coffee is the same coffee.
    func changesCoffee(to bagID: UUID) -> Bool {
        guard let target = (try? store.shelfEntry(localID: bagID))?.bean else {
            return false
        }
        return liveBrews().contains { brew in
            guard brew.shelfEntry?.localID != bagID, let source = brew.shelfEntry?.bean else {
                return false
            }
            return !MoveBrewsFlow.isSameCoffee(source, target)
        }
    }

    private static func isSameCoffee(_ lhs: StoredBean, _ rhs: StoredBean) -> Bool {
        if lhs.localID == rhs.localID {
            return true
        }
        if let left = lhs.serverID, left == rhs.serverID {
            return true
        }
        if let left = lhs.catalogueCoffeeID, left == rhs.catalogueCoffeeID {
            return true
        }
        return false
    }

    /// Moves the brews to the bag `chosen` (the one the confirmation asked about), in one save (`AccountStore.moveBrews`). The result carries the line of the
    /// confirmation toast; nil when nothing moved, with `failure` set.
    func confirm(to chosen: UUID, locale: Locale = .current, bundle: Bundle = .main) -> MoveResult? {
        let moving = count(to: chosen)
        guard moving.brews > 0 else {
            failure = .gone
            return nil
        }
        do {
            guard let target = try store.shelfEntry(localID: chosen) else {
                throw BrewMoveError.targetRemoved
            }
            try store.moveBrews(liveBrews(), to: target)
        } catch let error as BrewMoveError {
            failure = error == .localOnlyMismatch ? .notSaved : .gone
            return nil
        } catch LocalStoreError.newerVocabulary {
            failure = .readOnly
            return nil
        } catch {
            failure = .notSaved
            return nil
        }
        failure = nil
        self.chosen = nil
        let text = MoveBrewsTexts.done(brews: moving.brews, bag: name(of: chosen), locale: locale, bundle: bundle)
        return MoveResult(targetBagID: chosen, text: text)
    }
}
