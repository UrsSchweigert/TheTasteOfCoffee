import Foundation
import Observation

/// One brew in the brew list of a shelf entry (M2-T20).
struct BrewListRow: Identifiable, Equatable, Sendable {
    /// The brew's local id.
    let id: UUID
    let brewedAt: Date
    /// Nil for a method the bundled vocabulary does not know.
    let method: Vocabulary.Method?
    /// The wheel steps of a machine brew (M9-T7), nil for every other brew: one logged in grams has none.
    let machineSteps: MachineSteps?
    let isRated: Bool
    let issue: SyncIssue?
    /// Whether a recipe with exactly the brew's parameters is on the device (M2-T27).
    let isRecipe: Bool
    /// The brew's own overall score, nil for an unrated brew or a rating without one (M2-T48).
    let overall: Double?
    /// The mean overall score of the coffee's rated brews, nil unless at least two brews are
    /// rated (one rated brew is not an average) and for a row without an overall (M2-T48).
    let coffeeAverageOverall: Double?

    init(_ brew: StoredBrew, recipes: Set<API.BrewParameters> = [], coffeeAverageOverall: Double? = nil) {
        id = brew.localID
        // On the shown scale (M2-T138), as the coffee's average beside it.
        let overall = brew.shownRating?.score(for: .overall)
        self.overall = overall
        // An unrated row shows neither number; a rated row without an overall has nothing to
        // compare.
        self.coffeeAverageOverall = overall == nil ? nil : coffeeAverageOverall
        brewedAt = brew.brewedAt
        method = brew.method
        machineSteps = BrewDraft(brew).machineSteps
        isRated = brew.rating != nil
        issue = brew.syncIssue
        // A recipe kept from the brew leaves out what the method does not allow under the rules
        // the brew keeps (M2-T26, M9-T4).
        isRecipe = (try? brew.apiParameters()).map { parameters in
            recipes.contains(parameters)
                || recipes.contains(BrewVersionRules.copy(parameters, storedWith: brew.vocabularyVersion).parameters)
        } ?? false
    }
}

/// The brews of one shelf entry, newest first, read from the local store so it works
/// offline (M2-T20). Each opens its rating. `reload()` reads the store again; the screen
/// calls it after every save of the store (`AccountStore.didSaveNotification`).
@MainActor
@Observable
final class BrewListModel {
    let shelfEntryLocalID: UUID
    let store: AccountStore
    private(set) var rows: [BrewListRow] = []
    /// The entry is gone (removed here, or on another device and pulled).
    private(set) var entryMissing = false
    /// True when the last read of the store failed.
    private(set) var loadFailed = false
    /// True when the last "Save as Recipe" failed; nothing was changed (M2-T27).
    private(set) var recipeSaveFailed = false

    /// True when the last delete failed; nothing was changed (M2-T57).
    private(set) var deleteFailed = false

    init(shelfEntry localID: UUID, store: AccountStore) {
        shelfEntryLocalID = localID
        self.store = store
    }

    func reload() {
        do {
            guard let entry = try store.shelfEntry(localID: shelfEntryLocalID), entry.syncState != .pendingDelete else {
                rows = []
                entryMissing = true
                loadFailed = false
                return
            }
            let recipes = Set(try store.recipes().compactMap { recipe in try? recipe.apiParameters() })
            // The coffee's average overall (M2-T48): the same pure function as the shelf entry
            // screen, over this entry's own brews; shown only from two rated brews on.
            let averages = StatisticsRules.coffeeAverages(of: StatisticsBrew.values(of: entry.brews), shelfEntry: entry.localID)
            let average = averages.ratedBrews >= 2 ? averages.overall?.mean : nil
            rows = entry.liveBrewsNewestFirst.map { brew in
                BrewListRow(brew, recipes: recipes, coffeeAverageOverall: average)
            }
            entryMissing = false
            loadFailed = false
        } catch {
            loadFailed = true
        }
    }

    /// Removes the brew on the device (M2-T57, `AccountStore.markDeleted`), offline through the
    /// outbox; the brew's device-only photos go with it. The screen asks first. A brew already
    /// removed changes nothing.
    func delete(_ brewID: UUID) {
        do {
            if let brew = try store.brew(localID: brewID), brew.syncState != .pendingDelete {
                try store.markDeleted(brew)
            }
            deleteFailed = false
        } catch {
            deleteFailed = true
        }
        reload()
    }

    /// Keeps the brew's parameters as a recipe (M2-T27, `AccountStore.saveRecipe`), offline
    /// through the outbox. A recipe with the same parameters is kept as it is. A brew with an
    /// id the bundled vocabulary does not know cannot be kept and changes nothing.
    func saveAsRecipe(_ brewID: UUID) {
        do {
            if let brew = try store.brew(localID: brewID), brew.syncState != .pendingDelete {
                try store.saveRecipe(try brew.apiParameters(), storedWith: brew.vocabularyVersion)
            }
            recipeSaveFailed = false
        } catch {
            recipeSaveFailed = true
        }
        reload()
    }
}
