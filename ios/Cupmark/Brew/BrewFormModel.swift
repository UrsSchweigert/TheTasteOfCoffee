import Foundation
import Observation

/// Logging a brew of a shelf entry (M2-T19, docs/04 F2).
///
/// - The screen edits `draft`, never a stored model. `save()` creates the brew and its outbox
///   operation through `AccountStore.addBrew` in one save, so it works offline and the sync
///   engine, which shares the context, never sends half of it (ADR 0025). The request names
///   the shelf entry by the server id it has when the operation is sent.
/// - `brewed_at` is the device's clock at the moment of the save.
/// - The method starts as the one of the entry's latest brew, so a repeat brew needs no pick.
///   A blank form gives dose, water, temperature and grind their first values from the method's
///   reference recipe (M14-T4, `method`): when it opens with a method already chosen (M14-T36) and
///   when a method is chosen. A stepper that is still not set starts
///   at the latest brew's value of that field (same method first, then any), or the middle of its
///   vocabulary range.
/// - The form shows only the fields the method allows (M2-T26, `BrewDraft.allows(_:)`, the
///   generated rules of the draft's vocabulary version: the bundled one, or for a repeat the
///   version that keeps the copied brew's values, M9-T4); changing the method clears the others. The grinder is
///   a pick list with an A to Z index and the grinders of recent brews; the grind setting is a
///   stepper on the grinder's own scale, hidden for a grinder without one.
/// - A repeat (M2-T27, `BrewStart`) starts with every parameter of the last brew or of a
///   recipe and the timer ready, so it can be saved with no further input. Saving can also
///   keep the parameters as a recipe (`keepsAsRecipe`): a new one, or, for a form started from
///   a recipe, that recipe replaced. The recipe is written in the same save as the brew.
@MainActor
@Observable
final class BrewFormModel {
    enum Failure: Equatable, Sendable {
        /// The shelf entry is gone (removed here, or on another device and pulled).
        case notFound
        /// The local store could not save; nothing was changed.
        case saveFailed
        /// The recipe or brew the form was to start from is gone; the form starts empty.
        /// Saving is still possible.
        case startNotFound
    }

    /// How many of the latest brews on the device are read for the steppers' start values.
    static let recentBrewLimit = 50
    /// How many grinders the pick list offers as "Recent".
    static let recentGrinderLimit = 3

    /// The bag the brew is saved on: the one the form opened with, or the one the user chose
    /// before the brew (`chooseBag(_:)`, M2-T70).
    private(set) var shelfEntryLocalID: UUID
    var draft: BrewDraft
    private(set) var bean: ShelfBeanSummary
    private(set) var roastDate: API.CalendarDate?
    private(set) var failure: Failure?
    /// The local id of the brew once it was saved; the form then saves nothing more.
    private(set) var savedBrewID: UUID?
    /// What the draft was copied from: the requested start, or `.blank` when that is gone.
    let startedFrom: BrewStart
    /// Whether the form was started from a recipe this build may replace; `keepsAsRecipe`
    /// then replaces it instead of saving a new one.
    let replacesStartedRecipe: Bool
    /// Whether saving also keeps the brew's parameters as a recipe (M2-T27). Off by default.
    var keepsAsRecipe = false
    /// The local id of the recipe kept with the saved brew, if any.
    private(set) var savedRecipeID: UUID?
    /// The brew a `.lastBrew` start copied, nil otherwise. The rating offers its rating when
    /// neither the bag nor the bean has an earlier one (ADR 0026, Addendum M2-T27).
    let copiedBrewID: UUID?

    let store: AccountStore
    /// The brew timer (M2-T21); stopping it fills `draft.brewTimeS`.
    let timer: BrewTimerModel
    private let now: () -> Date
    private let calendar: Calendar
    /// The vocabulary version a new brew is written with: the bundled one; tests give another.
    private let appVersion: Int
    /// The reference recipes a blank form takes its first values from (M14-T4): the bundled set.
    private let referenceRecipes: ReferenceRecipeSet
    /// Settings > Brewing methods on this phone (M9-T5): which advanced methods the picker offers.
    private let methodSettings: BrewMethodSettings
    /// The method the form opened with (a repeat's, a recipe's, the bag's last one): the picker always lists it.
    private let openedMethod: Vocabulary.Method?
    /// The fields the person set or cleared with their own hand; a reference seed never changes them again.
    private var touchedFields: Set<BrewSeedField> = []
    /// Success when the brew is written, a tick when the timer starts and stops (M14-T7).
    private let haptics: any Haptics
    /// The latest brews on the device, newest first.
    private let recentBrews: [BrewDraft]
    /// Adds the brew to the entry, runs the last argument (the recipe kept with it, staged
    /// after the brew's create) and saves (`AccountStore.addBrew`). Called inside the form's write
    /// apart, with the bag of the write's context. Tests replace it to make the write fail.
    private let addBrew: (AccountStore, StoredBrew, StoredShelfEntry, () throws -> Void) throws -> Void

    init(
        shelfEntry localID: UUID,
        store: AccountStore,
        now: @escaping () -> Date = { Date() },
        calendar: Calendar = .current,
        start: BrewStart = .blank,
        timer: BrewTimerModel? = nil,
        haptics: any Haptics = SystemHaptics(),
        referenceRecipes: ReferenceRecipeSet = .bundled,
        methodSettings: BrewMethodSettings = .standard,
        appVersion: Int = Vocabulary.version,
        addBrew: @escaping (AccountStore, StoredBrew, StoredShelfEntry, () throws -> Void) throws -> Void = { store, brew, entry, stageMore in
            // The brew was made in the form's write apart: it is inserted into that write's context.
            try store.addBrew(shelfEntry: entry, { brew }, then: stageMore)
        }
    ) {
        shelfEntryLocalID = localID
        self.store = store
        self.now = now
        self.calendar = calendar
        self.timer = timer ?? BrewTimerModel()
        self.haptics = haptics
        self.referenceRecipes = referenceRecipes
        self.methodSettings = methodSettings
        self.appVersion = appVersion
        self.addBrew = addBrew
        let brews = (try? store.brewsNewestFirst()) ?? []
        recentBrews = brews.prefix(BrewFormModel.recentBrewLimit).map { brew in BrewDraft(brew, appVersion: appVersion) }
        let entry = try? store.shelfEntry(localID: localID)
        if let entry, entry.syncState != .pendingDelete {
            bean = ShelfBeanSummary(bag: entry)
            roastDate = entry.roastDate
            let copy = BrewFormModel.startingDraft(start, entry: entry, store: store, appVersion: appVersion)
            // A blank form that opens with a method already chosen (the bag's last used one) has that method's
            // first values at once, not only after the method is changed (M14-T36).
            let opened = copy?.draft ?? BrewFormModel.blankDraft(method: entry.liveBrewsNewestFirst.first?.method, recipes: referenceRecipes, appVersion: appVersion)
            draft = opened
            openedMethod = opened.method
            // A copy of the bag's own last brew is a copy of the last brew to everything that asks (the note, the
            // rating's offer); without one it is the blank form, and that is not a failure (M14-T2).
            startedFrom = copy == nil ? .blank : (start == .ownLastBrew ? .lastBrew : start)
            replacesStartedRecipe = copy?.replaceable ?? false
            copiedBrewID = copy?.copiedBrewID
            failure = copy == nil && start != .blank && start != .ownLastBrew ? .startNotFound : nil
        } else {
            bean = ShelfBeanSummary(nil)
            roastDate = nil
            draft = BrewDraft(appVersion: appVersion)
            openedMethod = nil
            startedFrom = .blank
            replacesStartedRecipe = false
            copiedBrewID = nil
            failure = .notFound
        }
        updateCountdownDefault()
        updateCanChangeBag()
    }

    /// The countdown's default follows the method of the brew (M14-T68): the method's typical brew time, else its
    /// class's fixed default. A time the person chose on the wheel stays (`BrewTimerModel.chosenTarget`).
    private func updateCountdownDefault() {
        timer.setDefaultTarget(BrewCountdown.defaultSeconds(method: draft.method, typical: draft.method.flatMap { method in referenceRecipes.typicalRange(for: method) }))
    }

    /// The methods the picker offers (M9-T5, ADR 0071 point 2), by the vocabulary's `order`: the basic ones, the
    /// advanced ones switched on in Settings > Brewing methods, and always the method the form opened with and the
    /// one picked now, so a brew of an advanced method is repeated and shown with its method whatever the switches
    /// say. Read from the setting each time, so a change in Settings shows at once.
    var methodChoices: [Vocabulary.Method] {
        methodSettings.offered(always: [openedMethod, draft.method])
    }

    /// The draft a repeat starts from, with whether it is a recipe this build may replace;
    /// nil for a blank start or a start that is gone.
    private static func startingDraft(
        _ start: BrewStart,
        entry: StoredShelfEntry,
        store: AccountStore,
        appVersion: Int
    ) -> (draft: BrewDraft, replaceable: Bool, copiedBrewID: UUID?)? {
        switch start {
        case .blank:
            return nil
        case .lastBrew:
            guard let brew = try? store.lastBrewToRepeat(for: entry) else {
                return nil
            }
            return (BrewDraft(brew, appVersion: appVersion), false, brew.localID)
        case .ownLastBrew:
            guard let brew = entry.liveBrewsNewestFirst.first else {
                return nil
            }
            return (BrewDraft(brew, appVersion: appVersion), false, brew.localID)
        case .recipe(let recipeID):
            guard let recipe = try? store.liveRecipe(localID: recipeID) else {
                return nil
            }
            return (BrewDraft(recipe, appVersion: appVersion), recipe.isReplaceable, nil)
        }
    }

    /// The draft of a blank form with `method` chosen and nothing touched (M14-T36): the method's reference first
    /// values, exactly what choosing that method in a blank form gives (`seedFromReference`); for a machine method
    /// the two wheels at their middle step (M9-T6). A method without first values (batch filter) and no method give
    /// the bare draft.
    private static func blankDraft(method: Vocabulary.Method?, recipes: ReferenceRecipeSet, appVersion: Int) -> BrewDraft {
        var draft = BrewDraft(method: method, appVersion: appVersion)
        if let method, let seed = recipes.seed(for: method) {
            for field in BrewSeedField.allCases {
                draft.apply(seed, to: field)
            }
        }
        return draft
    }

    /// Whether `save()` would write: a method is picked, the entry exists, and the brew was
    /// not saved yet.
    var canSave: Bool {
        draft.isComplete && failure != .notFound && savedBrewID == nil
    }

    // MARK: - Steppers

    /// The value a stepper that is not set starts at: the latest brew's value of `field` with
    /// the draft's method, else of any brew, else nil (the draft then takes the middle of the
    /// range).
    func seed(for field: BrewNumberField) -> Double? {
        if let method = draft.method,
           let sameMethod = recentBrews.first(where: { brew in brew.method == method && brew.value(of: field) != nil }) {
            return sameMethod.value(of: field)
        }
        return recentBrews.first { brew in brew.value(of: field) != nil }?.value(of: field)
    }

    func increment(_ field: BrewNumberField) {
        touchedFields.insert(BrewSeedField(field))
        draft.step(field, by: 1, seed: seed(for: field))
    }

    func decrement(_ field: BrewNumberField) {
        touchedFields.insert(BrewSeedField(field))
        draft.step(field, by: -1, seed: seed(for: field))
    }

    func clear(_ field: BrewNumberField) {
        touchedFields.insert(BrewSeedField(field))
        draft.setValue(nil, of: field)
    }

    /// Sets `field` from the number sheet's wheel or a chip (M14-T15): moved into range and onto a step, as the
    /// stepper would, and a touched field like any other (a seed never overwrites it).
    func setValue(_ value: Double, of field: BrewNumberField) {
        touchedFields.insert(BrewSeedField(field))
        draft.setValue(value, of: field)
    }

    /// Where the number sheet's wheel opens: the field's value, else where its stepper would start (`seed(for:)`, else
    /// the middle of the range).
    func sheetStart(for field: BrewNumberField) -> Double {
        if let value = draft.value(of: field) {
            return value
        }
        return seed(for: field).flatMap { value in field.range.snapped(value) } ?? field.range.middle
    }

    /// The chips of the number sheet: values of the bundled reference recipes of the picked method, ascending; none
    /// without a method or for a field the method does not allow.
    func chipValues(for field: BrewNumberField) -> [Double] {
        guard let method = draft.method, method.allows(field.brewField) else {
            return []
        }
        return referenceRecipes.chipValues(for: field, method: method)
    }

    // MARK: - The method and its first values (M14-T4)

    /// The method of the brew. A blank form that opens with a method has its first values at once (M14-T36,
    /// `blankDraft`). Choosing one in a blank form gives dose, water, temperature and grind their first
    /// values from the method's reference recipe (`ReferenceRecipeSet.seedRecipe(for:)`), where the recipe defines
    /// them and the method allows them. Choosing another method seeds again, but only the fields the person has not
    /// touched: a value they set or cleared stays (unless the new method does not allow the field at all, M2-T26). A
    /// form that copies a brew or a recipe is never seeded: the copy wins. Earlier brews of the method on the phone
    /// do not hold the seed back (M14-T33: they often hold the old untouched start, 52.5 g, so they are no help); the
    /// person's own latest value is still where a stepper starts that the seed left unset (`seed(for:)`). A machine
    /// method (fully automatic, pod machine) has its two wheels at their middle step (M9-T6). A method without
    /// reference recipes (batch filter) seeds nothing, and the steppers start where they always did.
    var method: Vocabulary.Method? {
        get { draft.method }
        set {
            guard newValue != draft.method else {
                return
            }
            draft.method = newValue
            seedFromReference()
            updateCountdownDefault()
        }
    }

    private func seedFromReference() {
        guard startedFrom == .blank, savedBrewID == nil else {
            return
        }
        let seed = draft.method.flatMap { method in referenceRecipes.seed(for: method) }
        for field in BrewSeedField.allCases where !touchedFields.contains(field) {
            // What the previous method's recipe put there goes first, so a field this recipe does not define is not set.
            draft.clearSeed(of: field)
            if let seed {
                draft.apply(seed, to: field)
            }
        }
    }

    /// The text of `field`'s stepper, nil while it is not set.
    func valueText(of field: BrewNumberField, locale: Locale = .current) -> String? {
        draft.value(of: field).map { value in BrewFormat.value(value, of: field, locale: locale) }
    }

    /// What VoiceOver reads as a stepper's value (M2-T33): a value with a unit as shown
    /// ("18.5 g", "94°C"), the normalised grind, which has none, on its scale ("4.5 of 10").
    func spokenValueText(of field: BrewNumberField, locale: Locale = .current) -> String? {
        guard let text = valueText(of: field, locale: locale) else {
            return nil
        }
        switch field {
        case .grind:
            return AccessibilityValue.ofScale(text, maximum: field.range.maximum, locale: locale)
        case .dose, .water, .temperature:
            return text
        }
    }

    var temperatureChoice: BrewDraft.TemperatureChoice {
        get { draft.temperatureChoice }
        set {
            touchedFields.insert(.temperature)
            draft.chooseTemperature(newValue, seed: seed(for: .temperature))
        }
    }

    // MARK: - Machine wheels (M9-T6, ADR 0071)

    /// The strength wheel of a machine method. A pick (also "not set") is the person's own: a later method change
    /// seeds it no more.
    var machineStrength: Vocabulary.MachineStrength? {
        get { draft.machineStrength }
        set {
            touchedFields.insert(.machineStrength)
            draft.setMachineStrength(newValue)
        }
    }

    /// The amount wheel of a machine method; as `machineStrength`.
    var machineAmount: Vocabulary.MachineAmount? {
        get { draft.machineAmount }
        set {
            touchedFields.insert(.machineAmount)
            draft.setMachineAmount(newValue)
        }
    }

    // MARK: - Method rules, grinder and grind setting (M2-T26)

    /// The water field is named "In the cup" for this method (espresso, M2-T154), "Water" otherwise.
    var isWaterInTheCup: Bool {
        draft.method?.measuresInTheCup == true
    }

    /// Whether the form shows `field`: the method allows it (`BrewDraft.allows(_:)`).
    func shows(_ field: Vocabulary.BrewField) -> Bool {
        draft.allows(field)
    }

    /// The temperature choices of the method (`BrewDraft.temperatureChoices`).
    var temperatureChoices: [BrewDraft.TemperatureChoice] {
        draft.temperatureChoices
    }

    /// Whether the method leaves a choice for the temperature: more than "not set".
    var offersTemperatureChoice: Bool {
        temperatureChoices.count > 1
    }

    /// The picked grinder; setting it clears the grind setting of another grinder.
    var grinder: Vocabulary.Grinder? {
        get { draft.grinder }
        set { draft.setGrinder(newValue) }
    }

    /// The grinders of the latest brews on the device, newest first, each once, for the pick
    /// list's "Recent" section. Only while the method allows a grinder.
    var recentGrinders: [Vocabulary.Grinder] {
        guard draft.allows(.grinder) else {
            return []
        }
        var grinders: [Vocabulary.Grinder] = []
        for brew in recentBrews {
            if let grinder = brew.grinder, !grinders.contains(grinder) {
                grinders.append(grinder)
            }
            if grinders.count == BrewFormModel.recentGrinderLimit {
                break
            }
        }
        return grinders
    }

    /// The scale the grind setting stepper uses (`BrewDraft.grindSettingRange`), nil when the
    /// stepper is hidden.
    var grindSettingRange: VocabularyRange? {
        draft.grindSettingRange
    }

    /// Where the grind setting stepper starts when it is not set: the setting of the latest
    /// brew with the same grinder, else nil (the middle of the grinder's scale).
    private var grindSettingSeed: Double? {
        guard let grinder = draft.grinder else {
            return nil
        }
        return recentBrews.first { brew in brew.grinder == grinder && brew.grindSetting != nil }?.grindSetting
    }

    func incrementGrindSetting() {
        draft.stepGrindSetting(by: 1, seed: grindSettingSeed)
    }

    func decrementGrindSetting() {
        draft.stepGrindSetting(by: -1, seed: grindSettingSeed)
    }

    func clearGrindSetting() {
        draft.setGrindSetting(nil)
    }

    /// The text of the grind setting stepper, nil while it is not set (or hidden).
    func grindSettingText(locale: Locale = .current) -> String? {
        guard let range = draft.grindSettingRange, let setting = draft.grindSetting else {
            return nil
        }
        return BrewFormat.grindSetting(setting, on: range, locale: locale)
    }

    /// The grind setting as VoiceOver reads it, on the grinder's own scale ("12 of 40", M2-T33).
    func spokenGrindSettingText(locale: Locale = .current) -> String? {
        guard let range = draft.grindSettingRange, let text = grindSettingText(locale: locale) else {
            return nil
        }
        return AccessibilityValue.ofScale(text, maximum: range.maximum, locale: locale)
    }

    // MARK: - Derived values, shown as values change

    /// The ratio text (`1:16.2`), nil until dose and water are set.
    func ratioText(locale: Locale = .current) -> String? {
        draft.ratio.map { ratio in BrewFormat.ratio(ratio, locale: locale) }
    }

    /// Grams of water per gram of coffee, for VoiceOver, nil until dose and water are set.
    func ratioNumberText(locale: Locale = .current) -> String? {
        draft.ratio.map { ratio in BrewFormat.number(ratio, fractionDigits: 1, locale: locale) }
    }

    /// Days from the entry's roast date to today, the day the brew is recorded.
    var daysSinceRoast: Int? {
        BrewDerivedValues.daysSinceRoast(roastDate: roastDate, brewedAt: now(), calendar: calendar)
    }

    // MARK: - Brew timer (M2-T21)

    /// Starts the brew timer, with a tick when it was not running (M14-T7). The brew time already
    /// set stays until the timer is stopped.
    func startTimer() {
        let wasRunning = timer.isRunning
        timer.start()
        if !wasRunning, timer.isRunning {
            haptics.play(.timerStarted)
        }
    }

    /// Stops the brew timer, with a tick when it was running (M14-T7), and sets `brew_time_s` to
    /// the time it ran, clamped to its vocabulary range.
    func stopTimer(locale: Locale = .current) {
        let wasRunning = timer.isRunning
        takeTimerTime(locale: locale)
        if wasRunning {
            haptics.play(.timerStopped)
        }
    }

    /// Stops the timer and keeps its time, without a haptic of its own (a save's is the success).
    private func takeTimerTime(locale: Locale = .current) {
        guard let seconds = timer.stop(locale: locale) else {
            return
        }
        draft.setBrewTime(seconds: seconds)
    }

    /// Resets the brew timer and clears `brew_time_s`, so the readout and the saved value
    /// never disagree.
    func resetTimer() {
        timer.reset()
        draft.setBrewTime(nil)
    }

    // MARK: - Writes

    /// Saves the brew on the entry, with `brewed_at` now, and queues its create. Returns the
    /// brew's local id, nil when nothing was written (`failure` says why).
    @discardableResult
    func save() -> UUID? {
        guard canSave else {
            return nil
        }
        if timer.isRunning {
            // A running timer is stopped by the save, so its time is not lost.
            takeTimerTime()
        }
        guard let parameters = draft.parameters else {
            return nil
        }
        do {
            guard let entry = try store.shelfEntry(localID: shelfEntryLocalID), entry.syncState != .pendingDelete else {
                failure = .notFound
                return nil
            }
            guard let brewedAt = API.Timestamp(now()) else {
                throw LocalStoreError.invalidDate
            }
            // The draft's version: the bundled one, or the older one whose rules a copied brew's
            // values need (a fully automatic brew in grams, M9-T4).
            let version = draft.vocabularyVersion
            let entryID = entry.localID
            // A write apart (`AccountStore.writeApart`): the brew is made in its body and put on
            // the bag of the write's own context, so a failure leaves nothing half-made in the
            // shared context for the engine to save. The body hands back local ids only. The
            // recipe, if kept, is staged after the brew and saved in the brew's one save, so its
            // create goes out after the brew's and a recipe waiting for a retry never holds the
            // brew and its rating.
            let written = try store.writeApart { () throws -> (brew: UUID, recipe: UUID?) in
                guard let stored = try store.shelfEntry(localID: entryID) else {
                    throw WriteApartError.modelNotFound
                }
                let brew = StoredBrew(
                    vocabularyVersion: version,
                    brewedAtMilliseconds: brewedAt.millisecondsSince1970,
                    methodID: parameters.method.rawValue
                )
                brew.setParameters(parameters)
                var recipeID: UUID?
                try addBrew(store, brew, stored) {
                    if self.keepsAsRecipe {
                        recipeID = try self.stageRecipe(parameters, storedWith: version).localID
                    }
                }
                return (brew.localID, recipeID)
            }
            failure = nil
            savedRecipeID = written.recipe
            savedBrewID = written.brew
            haptics.play(.brewSaved)
            return written.brew
        } catch {
            failure = .saveFailed
            return nil
        }
    }

    /// Stages the recipe kept with the brew: the started recipe replaced, if it is still there
    /// and may still be replaced (a pull may have brought a newer vocabulary's values meanwhile),
    /// else a new recipe. Values another recipe already has keep that recipe (ADR 0028).
    private func stageRecipe(_ parameters: API.BrewParameters, storedWith version: Int) throws -> StoredRecipe {
        if replacesStartedRecipe, case .recipe(let recipeID) = startedFrom,
           let recipe = try store.liveRecipe(localID: recipeID), recipe.isReplaceable {
            switch try store.stageRecipeReplacement(recipe, with: parameters, storedWith: version, appVersion: appVersion) {
            case .unchanged, .replaced:
                return recipe
            case .alreadyRecipe(let otherID):
                return try store.liveRecipe(localID: otherID) ?? recipe
            }
        }
        return try store.stageNewRecipe(parameters, storedWith: version, createdAt: now(), appVersion: appVersion)
    }

    /// Whether the draft's values are already another recipe than the one the form replaces,
    /// so keeping them keeps that recipe and writes nothing (ADR 0028). The form says so.
    var valuesAreAnotherRecipe: Bool {
        guard let parameters = draft.parameters, let match = try? store.recipe(matching: parameters) else {
            return false
        }
        if replacesStartedRecipe, case .recipe(let recipeID) = startedFrom {
            return match.localID != recipeID
        }
        return true
    }

    // MARK: - The bag of the brew (M2-T70)

    /// The bags the brew can be on: the bags on the shelf now (not finished, M2-T68), as the
    /// shelf lists them (name, score and the picture's id), newest purchase first. Read from the
    /// store each time, so a bag added or finished meanwhile is respected.
    func bagChoices() -> [ShelfRow] {
        let shelf = ShelfModel(store: store, now: now, calendar: calendar)
        shelf.reload()
        return shelf.currentRows
    }

    /// Whether there is another bag to change to: the control that opens the list is shown then.
    /// Read when the form opens, when the bag changes and when the store saves (`refresh()`), not on
    /// every redraw.
    private(set) var canChangeBag = false

    private func updateCanChangeBag() {
        // Only the entries are read (no averages): this runs on every store save.
        let others = ((try? store.shelfEntries()) ?? []).contains { entry in
            !entry.finished && entry.localID != shelfEntryLocalID
        }
        canChangeBag = savedBrewID == nil && others
    }

    /// Puts the brew on another bag of the shelf. Nothing changes when the brew is saved, the bag
    /// is the one already chosen, or is finished or gone. The previous bag stays as it was (the
    /// form only points at another one); the bean and roast date shown follow the new bag. A blank
    /// start's method, which the form took from the previous bag's latest brew while the user had
    /// not touched it, is taken from the new bag's latest brew when it has one (else it stays); every other value of the draft
    /// (a repeat's or a recipe's values, what the user entered) stays. Returns whether it changed.
    @discardableResult
    func chooseBag(_ localID: UUID) -> Bool {
        guard savedBrewID == nil, localID != shelfEntryLocalID,
              let entry = try? store.shelfEntry(localID: localID),
              entry.syncState != .pendingDelete, !entry.finished else {
            return false
        }
        if startedFrom == .blank {
            let previousMethod = (try? store.shelfEntry(localID: shelfEntryLocalID))?.liveBrewsNewestFirst.first?.method
            // Still as the form opened (the previous bag's method with its first values, M14-T36): the new bag's
            // method takes its place, with its own first values.
            if draft == BrewFormModel.blankDraft(method: previousMethod, recipes: referenceRecipes, appVersion: appVersion), let method = entry.liveBrewsNewestFirst.first?.method {
                draft = BrewFormModel.blankDraft(method: method, recipes: referenceRecipes, appVersion: appVersion)
                touchedFields = []
                updateCountdownDefault()
            }
        }
        shelfEntryLocalID = localID
        bean = ShelfBeanSummary(bag: entry)
        roastDate = entry.roastDate
        if failure == .notFound {
            failure = nil
        }
        updateCanChangeBag()
        return true
    }

    /// The methods of the person's brews on the phone (one id per brew), for which tutorial is free (M12-T29). A read
    /// failure gives none.
    func brewMethodIDs() -> [String] {
        ((try? store.brewsNewestFirst()) ?? []).map(\.methodID)
    }

    /// Reads the entry again (a pull may have removed it or changed its roast date).
    func refresh() {
        guard savedBrewID == nil else {
            return
        }
        updateCanChangeBag()
        guard let entry = try? store.shelfEntry(localID: shelfEntryLocalID), entry.syncState != .pendingDelete else {
            failure = .notFound
            return
        }
        bean = ShelfBeanSummary(bag: entry)
        roastDate = entry.roastDate
        if failure == .notFound {
            failure = nil
        }
    }
}
