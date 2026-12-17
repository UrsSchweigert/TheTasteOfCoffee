import Foundation
import Observation

/// One brew in the list of brews to move: the row the brew list shows, and whether the brew can be moved.
struct MoveBrewRow: Identifiable, Equatable, Sendable {
    let brew: BrewListRow
    /// The brew was saved with a newer vocabulary than the app has: it is shown, never moved (ADR 0104 point 1).
    let isReadOnly: Bool

    var id: UUID { brew.id }
}

/// The first screen of moving brews from a bag (ADR 0104): the bag's brews, newest first, with a checkbox each and
/// "Select all". Read from the local store, so it works offline. A brew that is removed meanwhile (here or by a
/// pull) leaves the list and the selection. Nothing is typed.
@MainActor
@Observable
final class MoveBrewsModel {
    let bagID: UUID
    let store: AccountStore
    private(set) var rows: [MoveBrewRow] = []
    private(set) var chosen: Set<UUID> = []
    /// The bag is gone (removed here, or on another device and pulled).
    private(set) var bagMissing = false

    init(bag localID: UUID, store: AccountStore) {
        bagID = localID
        self.store = store
    }

    /// Reads the bag's brews again; the selection keeps the brews that are still there and can still be moved.
    func reload() {
        guard let bag = try? store.shelfEntry(localID: bagID), bag.syncState != .pendingDelete else {
            rows = []
            chosen = []
            bagMissing = true
            return
        }
        rows = bag.liveBrewsNewestFirst.map { brew in
            MoveBrewRow(brew: BrewListRow(brew), isReadOnly: RatingFormModel.isNewer(brew))
        }
        chosen = chosen.intersection(Set(movable))
        bagMissing = false
    }

    /// The brews that can be moved, in the list's order.
    var movable: [UUID] {
        rows.filter { row in !row.isReadOnly }.map(\.id)
    }

    /// Whether every brew that can be moved is chosen (false while none can be).
    var isAllChosen: Bool {
        !movable.isEmpty && chosen.count == movable.count
    }

    /// "Next" is on while at least one brew is chosen.
    var canContinue: Bool {
        !chosen.isEmpty
    }

    /// The chosen brews, in the list's order.
    var chosenBrews: [UUID] {
        movable.filter { id in chosen.contains(id) }
    }

    func isChosen(_ id: UUID) -> Bool {
        chosen.contains(id)
    }

    /// Chooses or unchooses one brew. A brew that cannot be moved or is not in the list does nothing.
    func toggle(_ id: UUID) {
        guard movable.contains(id) else {
            return
        }
        if chosen.contains(id) {
            chosen.remove(id)
        } else {
            chosen.insert(id)
        }
    }

    /// "Select all" chooses every brew that can be moved; with all chosen already it clears the choice.
    func toggleAll() {
        chosen = isAllChosen ? [] : Set(movable)
    }
}

/// The bags a move can go to (ADR 0104): the person's other bags, as the shelf lists them (latest purchase first),
/// without the bags the brews are on now, and without the bags where the move would throw
/// `BrewMoveError.localOnlyMismatch` (a test bag takes only test brews, a normal bag only normal brews; ADR 0091).
struct MoveTargetList: Equatable, Sendable {
    let rows: [ShelfRow]
    /// Some bag was left out because of that rule, so the screen says why it is not listed.
    let hasLeftOut: Bool

    static let empty = MoveTargetList(rows: [], hasLeftOut: false)

    /// `isMismatch` says whether the brews may not go to the bag with that id. Pure, so it is tested without a store.
    static func make(rows: [ShelfRow], excluding sources: Set<UUID>, isMismatch: (UUID) -> Bool) -> MoveTargetList {
        var kept: [ShelfRow] = []
        var leftOut = false
        for row in rows where !sources.contains(row.id) {
            if isMismatch(row.id) {
                leftOut = true
            } else {
                kept.append(row)
            }
        }
        return MoveTargetList(rows: kept, hasLeftOut: leftOut)
    }
}

/// How many brews a move moves and how many of them are rated, for the confirmation and the line after it.
struct MoveCount: Equatable, Sendable {
    let brews: Int
    let rated: Int
}

/// The confirmation before a move: the question, and for another coffee the app's own statement of what changes.
struct MoveConfirmation: Equatable, Sendable {
    let title: String
    /// "Ratings count for <coffee> from then on", only where the target bag is another coffee.
    let coffeeSentence: String?
}

/// What a finished move tells the person: the line of the confirmation toast and the bag "Show bag" opens.
struct MoveResult: Equatable, Sendable {
    let targetBagID: UUID
    let text: String
}

/// The texts of moving brews, pure so they are tested without a view. The bag name is the person's own name or the
/// catalogue's: shown on the phone with `Text(verbatim:)`, never sent or logged. Each plural form of English and
/// German is a catalogue key of its own, chosen here.
enum MoveBrewsTexts {
    static func confirmationTitle(_ count: MoveCount, bag: String, locale: Locale = .current, bundle: Bundle = .main) -> String {
        let brews = count.brews.formatted(.number.locale(locale))
        let rated = count.rated.formatted(.number.locale(locale))
        if count.brews == 1 {
            return count.rated >= 1
                ? L10n.moveBrewsConfirmOneRated(bag, bundle: bundle)
                : L10n.moveBrewsConfirmOne(bag, bundle: bundle)
        }
        switch count.rated {
        case ...0:
            return L10n.moveBrewsConfirmMany(brews, bag, bundle: bundle)
        case 1:
            return L10n.moveBrewsConfirmManyOneRated(brews, bag, bundle: bundle)
        default:
            return L10n.moveBrewsConfirmManyRated(brews, rated, bag, bundle: bundle)
        }
    }

    static func done(brews: Int, bag: String, locale: Locale = .current, bundle: Bundle = .main) -> String {
        brews == 1
            ? L10n.moveBrewsDoneOne(bag, bundle: bundle)
            : L10n.moveBrewsDoneMany(brews.formatted(.number.locale(locale)), bag, bundle: bundle)
    }
}
