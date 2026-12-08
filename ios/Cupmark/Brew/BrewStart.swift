import Foundation

/// What a new brew starts from (M2-T27, docs/04 F2). A repeat opens the brew form prefilled
/// with every parameter, the timer ready, so it can be saved at once and rated.
enum BrewStart: Hashable, Sendable {
    /// An empty form; only the method of the bag's latest brew is preselected (M2-T19), and a method's reference
    /// recipe gives the first values (M14-T4).
    case blank
    /// A copy of the last brew (`AccountStore.lastBrewToRepeat(for:)`): the bag's newest brew,
    /// or the newest brew on the device.
    case lastBrew
    /// A copy of the newest brew of the bag itself, never of another bag (the home screen's Add Brew, M14-T2). When
    /// the bag has no brew of its own by the time the form opens, the form is blank and says nothing about it.
    case ownLastBrew
    /// A copy of the recipe with this local id.
    case recipe(UUID)
}

extension BrewStart {
    /// What the home screen's Add Brew starts from (M14-T2, ADR 0074 a): the last brew of the target bag when the bag
    /// has a brew of its own, so the usual brew is repeated with its numbers; else the blank form. A brew of another
    /// bag never counts: Add Brew is not "Repeat Last Brew" (whose fallback to the newest brew on the device, ADR 0028,
    /// stays on the bag screen and the shelf swipe), and a blank form is the honest first brew of a new bag. A finished
    /// bag is not a target of Add Brew and starts blank. The start is `.ownLastBrew`, not `.lastBrew`: should the
    /// bag's brew be gone between this choice and the form opening (a sync, a delete), the form is blank and does not
    /// take another bag's numbers. Pure, so it is tested without a store.
    static func forAddBrew(bagHasOwnBrew: Bool, bagIsFinished: Bool) -> BrewStart {
        bagHasOwnBrew && !bagIsFinished ? .ownLastBrew : .blank
    }
}

extension AccountStore {
    /// `BrewStart.forAddBrew` for the bag with this local id, read from the store now; blank for a bag that is gone
    /// or being removed.
    func addBrewStart(forBag localID: UUID) -> BrewStart {
        guard let entry = try? shelfEntry(localID: localID), entry.syncState != .pendingDelete else {
            return .blank
        }
        return BrewStart.forAddBrew(bagHasOwnBrew: !entry.liveBrewsNewestFirst.isEmpty, bagIsFinished: entry.finished)
    }
}

/// How a recipe, or the brew a repeat copies, is shown. A recipe has no name (invariant 1),
/// so it is shown by its method, dose, ratio, temperature and grind, each only when set. A machine
/// brew (M9-T7, ADR 0071) is shown by the names of its wheel steps ("Strong, Long") where another
/// brew has its dose and ratio; a fully automatic brew logged in grams keeps showing its grams.
struct BrewSummary: Equatable, Sendable {
    let draft: BrewDraft

    init(_ draft: BrewDraft) {
        self.draft = draft
    }

    /// The method, nil for one the bundled vocabulary does not know.
    var method: Vocabulary.Method? {
        draft.method
    }

    /// The wheel steps, dose, ratio, temperature and grind that are set, in that order, as shown in
    /// `locale`. `machine` gives the text of the wheel steps (`MachineSteps.text`), `special` the
    /// label of a `water_temp_special` value (`cold`).
    func details(
        locale: Locale = .current,
        machine: (MachineSteps) -> String,
        special: (Vocabulary.WaterTempSpecial) -> String
    ) -> [String] {
        var parts: [String] = []
        if let steps = draft.machineSteps {
            parts.append(machine(steps))
        }
        if let dose = draft.value(of: .dose) {
            parts.append(BrewFormat.value(dose, of: .dose, locale: locale))
        }
        if let ratio = draft.ratio {
            parts.append(BrewFormat.ratio(ratio, locale: locale))
        }
        switch draft.waterTemperature {
        case .some(.celsius(let celsius)):
            parts.append(BrewFormat.value(Double(celsius), of: .temperature, locale: locale))
        case .some(.special(let value)):
            parts.append(special(value))
        case .none:
            break
        }
        if let grind = draft.value(of: .grind) {
            parts.append(L10n.recipeGrindValue(BrewFormat.value(grind, of: .grind, locale: locale)))
        }
        return parts
    }

    /// `details` as one line, joined with the catalogue's separator (`recipe.summary.separator`,
    /// " · "), so no conjunction is read into a list of values.
    func detailLine(
        locale: Locale = .current,
        machine: (MachineSteps) -> String,
        special: (Vocabulary.WaterTempSpecial) -> String
    ) -> String {
        details(locale: locale, machine: machine, special: special).joined(separator: L10n.recipeSummarySeparator)
    }
}
