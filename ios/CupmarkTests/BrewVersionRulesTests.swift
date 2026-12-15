import XCTest
@testable import Cupmark

/// The method rules per vocabulary version (M9-T4, ADR 0071 point 5): a brew keeps the rules of
/// the `vocabulary_version` stored with it. The form, a repeat, a recipe kept from a brew, an edit
/// and a rating all use them, so a machine brew logged in grams with vocabulary 6 keeps its grams
/// and its version under a build that bundles vocabulary 7, and no wheel is sent with a version
/// older than 7.
///
/// The app still bundles vocabulary 6 (the pin of M9-T2), so what a build bundling 7 does is
/// tested by giving `appVersion`: the rules of every published version are generated
/// (`Vocabulary.fieldRulesByVersion`). No test types a method, a field list or a version: they are
/// read from those rules (`MachineFixtures`).
@MainActor
final class BrewVersionRulesTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func form(
        _ entry: StoredShelfEntry,
        _ store: AccountStore,
        start: BrewStart = .blank,
        appVersion: Int
    ) throws -> BrewFormModel {
        let now = try StoreFixtures.timestamp("2026-11-25T08:30:00.123Z").date
        return BrewFormModel(
            shelfEntry: entry.localID,
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            start: start,
            appVersion: appVersion
        )
    }

    /// A synced machine brew in grams of the version before the wheels, on `entry`.
    private func gramBrew(in store: AccountStore, entry: StoredShelfEntry, version: Int? = nil, rated: Bool = false) throws -> StoredBrew {
        let parameters = try MachineFixtures.gramParameters()
        var brew = StoredBrew(
            vocabularyVersion: try version ?? MachineFixtures.gramVersion(),
            brewedAtMilliseconds: 5_000,
            methodID: parameters.method.rawValue
        )
        brew.setParameters(parameters)
        if rated {
            try brew.setRating(try MachineFixtures.rating())
        }
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        return brew
    }

    // MARK: - The generated rules

    func testEveryPublishedVersionHasItsRulesAndTheBundledOnesAreTheBundledFile() throws {
        XCTAssertEqual(Set(Vocabulary.fieldRulesByVersion.keys), Set(Vocabulary.scoreScales.keys), "one entry per published version")
        XCTAssertNotNil(Vocabulary.fieldRulesByVersion[Vocabulary.version])
        let store = try VocabularyStore.load(from: appBundle)
        for method in Vocabulary.Method.allCases {
            for field in Vocabulary.BrewField.allCases {
                let rule = store.value(at: "brew.field_rules.\(field.rawValue).allowed_methods")
                if case .some(.object(let methods)) = rule {
                    XCTAssertEqual(BrewVersionRules.allows(field, method: method), methods[method.rawValue] == .bool(true), "\(method) and \(field)")
                    XCTAssertEqual(BrewVersionRules.allows(field, method: method), method.allows(field), "\(method) and \(field)")
                } else if BrewVersionRules.rules(field) {
                    // Ruled without a rule in the file: the bundled vocabulary has no list for the field.
                    XCTAssertFalse(BrewVersionRules.allows(field, method: method), "\(method) and \(field)")
                    XCTAssertNil(store.value(at: "brew.\(field.rawValue)"), "\(field) has a list, so it needs a rule to be refused")
                } else {
                    XCTAssertTrue(BrewVersionRules.allows(field, method: method), "\(method) and \(field)")
                }
            }
        }
    }

    func testTheWheelsAreAllowedFromTheirVersionOnAndOnlyWithTheMachineMethods() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let machine = try MachineFixtures.machineMethod()
        let other = try MachineFixtures.gramMethod()
        XCTAssertGreaterThan(wheels, 1)
        for version in Vocabulary.fieldRulesByVersion.keys.sorted() {
            for field in [Vocabulary.BrewField.machineStrength, .machineAmount] {
                XCTAssertEqual(BrewVersionRules.allows(field, method: machine, version: version), version >= wheels, "v\(version) \(field)")
                XCTAssertFalse(BrewVersionRules.allows(field, method: other, version: version), "v\(version) \(field)")
                XCTAssertTrue(BrewVersionRules.rules(field, version: version), "v\(version) \(field)")
            }
            // Grams: the machine method has them before the wheels and not after; every other method always.
            for field in [Vocabulary.BrewField.doseDg, .waterG, .grindNormalised] {
                XCTAssertEqual(BrewVersionRules.allows(field, method: machine, version: version), version < wheels, "v\(version) \(field)")
                XCTAssertTrue(BrewVersionRules.allows(field, method: other, version: version), "v\(version) \(field)")
            }
        }
        // A version this build does not know reads as the bundled rules.
        let unknown = (Vocabulary.fieldRulesByVersion.keys.max() ?? 0) + 1
        for field in Vocabulary.BrewField.allCases {
            XCTAssertEqual(BrewVersionRules.allows(field, method: machine, version: unknown), machine.allows(field), "\(field)")
        }
    }

    func testTheBundledRulesNeverLetAWheelThroughBeforeItsVersion() throws {
        let wheels = try MachineFixtures.wheelParameters()
        let version = try MachineFixtures.wheelVersion()
        XCTAssertFalse(wheels.violatesMethodRules(ofVersion: version))
        XCTAssertEqual(wheels.conformingToMethodRules(ofVersion: version), wheels)

        let before = wheels.conformingToMethodRules(ofVersion: version - 1)
        XCTAssertNil(before.machineStrength)
        XCTAssertNil(before.machineAmount)
        XCTAssertEqual(before.brewTimeS, wheels.brewTimeS, "everything else is kept")
        XCTAssertEqual(before.milk, wheels.milk)

        // Grams with the wheel version are dropped; with the version before they stay.
        let grams = try MachineFixtures.gramParameters()
        XCTAssertFalse(grams.violatesMethodRules(ofVersion: version - 1))
        let after = grams.conformingToMethodRules(ofVersion: version)
        XCTAssertNil(after.doseDg)
        XCTAssertNil(after.waterG)
        XCTAssertNil(after.grindNormalised)
        XCTAssertEqual(after.waterTemperature, grams.waterTemperature, "the fully automatic machine keeps its temperature")

        // The bundled version is the default.
        XCTAssertEqual(wheels.conformingToMethodRules(), wheels.conformingToMethodRules(ofVersion: Vocabulary.version))
        XCTAssertEqual(grams.violatesMethodRules, grams.violatesMethodRules(ofVersion: Vocabulary.version))
    }

    // MARK: - The version a copy is written with

    func testACopyKeepsTheVersionWhoseRulesItsValuesNeed() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let grams = try MachineFixtures.gramParameters()
        let old = wheels - 1

        // A machine brew in grams under a build bundling the wheel version: its grams and its version.
        var copy = BrewVersionRules.copy(grams, storedWith: old, appVersion: wheels)
        XCTAssertEqual(copy.parameters, grams)
        XCTAssertEqual(copy.version, old)

        // The same under a build bundling the old version: nothing to decide.
        copy = BrewVersionRules.copy(grams, storedWith: old, appVersion: old)
        XCTAssertEqual(copy.parameters, grams)
        XCTAssertEqual(copy.version, old)

        // Values the newer rules allow move to the newer version.
        var other = try StoreFixtures.parameters()
        other.method = try MachineFixtures.gramMethod()
        copy = BrewVersionRules.copy(other, storedWith: old, appVersion: wheels)
        XCTAssertEqual(copy.parameters, other)
        XCTAssertEqual(copy.version, wheels)

        // A wheel brew read by a build that bundles the older version loses the wheels: it cannot send them.
        copy = BrewVersionRules.copy(try MachineFixtures.wheelParameters(), storedWith: wheels, appVersion: old)
        XCTAssertNil(copy.parameters.machineStrength)
        XCTAssertNil(copy.parameters.machineAmount)
        XCTAssertEqual(copy.version, old)

        // A wheel brew under the wheel version stays as it is.
        copy = BrewVersionRules.copy(try MachineFixtures.wheelParameters(), storedWith: wheels, appVersion: wheels)
        XCTAssertEqual(copy.parameters, try MachineFixtures.wheelParameters())
        XCTAssertEqual(copy.version, wheels)
    }

    func testAGramBrewOfAnotherScoreScaleIsWrittenWithTheNewestVersionThatHoldsItsGrams() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let grams = try MachineFixtures.gramParameters()
        // The newest version with another score scale than the wheel version (5: the 1 to 10 scale).
        let otherScale = try XCTUnwrap(Vocabulary.scoreScales.keys.sorted().last { version in
            version < wheels && !RatingScale.sameScale(version, wheels)
        })
        // The oldest version with the wheel version's scale whose rules allow the grams (6).
        let holder = try XCTUnwrap(BrewVersionRules.writeVersion(for: grams, notOlderThan: otherScale, appVersion: wheels))
        XCTAssertTrue(RatingScale.sameScale(holder, wheels), "a new brew is rated on the app's scale")
        XCTAssertGreaterThan(holder, otherScale)
        XCTAssertLessThan(holder, wheels)

        let copy = BrewVersionRules.copy(grams, storedWith: otherScale, appVersion: wheels)

        XCTAssertEqual(copy.parameters, grams, "the grams are kept")
        XCTAssertEqual(copy.version, holder)
        // Nothing older than the brew's own version is ever chosen.
        XCTAssertNil(BrewVersionRules.writeVersion(for: grams, notOlderThan: wheels, appVersion: wheels))
    }

    // MARK: - The form, a repeat and a recipe kept with it

    func testARepeatOfAnOldGramBrewKeepsItsGramsAndItsVersion() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try gramBrew(in: store, entry: entry)
        let grams = try MachineFixtures.gramParameters()

        let repeated = try form(entry, store, start: .lastBrew, appVersion: wheels)

        XCTAssertEqual(repeated.draft.vocabularyVersion, old.vocabularyVersion)
        XCTAssertEqual(repeated.draft.parameters, grams)
        // The form shows what the brew's own version allows: grams, no wheel.
        XCTAssertTrue(repeated.shows(.doseDg))
        XCTAssertTrue(repeated.shows(.waterG))
        XCTAssertTrue(repeated.shows(.grindNormalised))
        XCTAssertFalse(repeated.shows(.machineStrength))
        XCTAssertFalse(repeated.shows(.machineAmount))
        // A stepper still works on it.
        repeated.increment(.dose)
        XCTAssertEqual(repeated.draft.doseDg, 91)
        repeated.decrement(.dose)

        repeated.keepsAsRecipe = true
        let localID = try XCTUnwrap(repeated.save())

        let brew = try XCTUnwrap(try store.brew(localID: localID))
        XCTAssertEqual(brew.vocabularyVersion, old.vocabularyVersion, "the version the server checks the grams against")
        XCTAssertEqual(try brew.apiParameters(), grams)
        XCTAssertEqual(try brew.apiInput().vocabularyVersion, old.vocabularyVersion)
        XCTAssertFalse(try brew.apiParameters().violatesMethodRules(ofVersion: brew.vocabularyVersion))
        let recipe = try XCTUnwrap(try store.recipe(localID: try XCTUnwrap(repeated.savedRecipeID)))
        XCTAssertEqual(recipe.vocabularyVersion, old.vocabularyVersion)
        XCTAssertEqual(try recipe.apiParameters(), grams)
        // The old brew is untouched.
        XCTAssertEqual(try old.apiParameters(), grams)
        XCTAssertEqual(old.syncState, .synced)

        // The repeat of that recipe keeps them too, and replaces nothing when kept again.
        let fromRecipe = try form(entry, store, start: .recipe(recipe.localID), appVersion: wheels)
        XCTAssertEqual(fromRecipe.draft.vocabularyVersion, old.vocabularyVersion)
        XCTAssertEqual(fromRecipe.draft.parameters, grams)
    }

    func testPickingAnotherMethodInARepeatMakesItABrewOfTheAppVersion() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let machine = try MachineFixtures.machineMethod()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try gramBrew(in: store, entry: entry)
        let repeated = try form(entry, store, start: .lastBrew, appVersion: wheels)
        XCTAssertEqual(repeated.draft.vocabularyVersion, old.vocabularyVersion)

        repeated.method = try MachineFixtures.gramMethod()

        XCTAssertEqual(repeated.draft.vocabularyVersion, wheels)
        XCTAssertEqual(repeated.draft.doseDg, 90, "the new method allows grams in every version")

        // Back on the machine method it is a new brew of the app version: no grams.
        repeated.method = machine
        XCTAssertEqual(repeated.draft.vocabularyVersion, wheels)
        XCTAssertNil(repeated.draft.doseDg)
        XCTAssertNil(repeated.draft.waterG)
        XCTAssertFalse(repeated.shows(.doseDg))
        let localID = try XCTUnwrap(repeated.save())
        let brew = try XCTUnwrap(try store.brew(localID: localID))
        XCTAssertEqual(brew.vocabularyVersion, wheels)
        XCTAssertFalse(try brew.apiParameters().violatesMethodRules(ofVersion: wheels))
    }

    func testABlankFormUsesTheRulesOfTheAppVersion() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let machine = try MachineFixtures.machineMethod()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)

        // A build bundling the wheel version: a new machine brew takes no grams.
        let newer = try form(entry, store, appVersion: wheels)
        newer.method = machine
        XCTAssertEqual(newer.draft.vocabularyVersion, wheels)
        XCTAssertFalse(newer.shows(.doseDg))
        XCTAssertFalse(newer.shows(.waterG))
        XCTAssertFalse(newer.shows(.grindNormalised))
        newer.increment(.dose)
        newer.increment(.water)
        newer.increment(.grind)
        let sent = try XCTUnwrap(newer.draft.parameters)
        XCTAssertNil(sent.doseDg)
        XCTAssertNil(sent.waterG)
        XCTAssertNil(sent.grindNormalised)
        XCTAssertFalse(sent.violatesMethodRules(ofVersion: wheels))

        // This build (the bundled version): as before, grams and no wheel.
        let bundled = try form(entry, store, appVersion: Vocabulary.version)
        bundled.method = machine
        XCTAssertEqual(bundled.draft.vocabularyVersion, Vocabulary.version)
        XCTAssertEqual(bundled.shows(.doseDg), BrewVersionRules.allows(.doseDg, method: machine))
        XCTAssertEqual(bundled.shows(.machineStrength), BrewVersionRules.allows(.machineStrength, method: machine))
        for field in Vocabulary.BrewField.allCases {
            XCTAssertEqual(bundled.shows(field), BrewVersionRules.allows(field, method: machine), "\(field)")
        }
    }

    func testARepeatOfABrewTheNewRulesAllowIsABrewOfTheAppVersion() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var parameters = try StoreFixtures.parameters()
        parameters.method = try MachineFixtures.gramMethod()
        var old = StoredBrew(vocabularyVersion: wheels - 1, brewedAtMilliseconds: 5_000, methodID: parameters.method.rawValue)
        old.setParameters(parameters)
        try store.addBrew(&old, shelfEntry: entry, syncState: .synced)

        let repeated = try form(entry, store, start: .lastBrew, appVersion: wheels)

        XCTAssertEqual(repeated.draft.vocabularyVersion, wheels)
        XCTAssertEqual(repeated.draft.parameters, parameters)
    }

    // MARK: - A recipe kept from a brew

    func testARecipeKeptFromAnOldGramBrewKeepsItsGramsAndItsVersion() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let grams = try MachineFixtures.gramParameters()
        let store = try AccountStore.inMemory()

        let recipe = try store.saveRecipe(grams, storedWith: wheels - 1, appVersion: wheels)

        XCTAssertEqual(recipe.vocabularyVersion, wheels - 1)
        XCTAssertEqual(try recipe.apiParameters(), grams)
        XCTAssertEqual(try recipe.apiInput().vocabularyVersion, wheels - 1)
        // Kept again: the same recipe, nothing written.
        let again = try store.saveRecipe(grams, storedWith: wheels - 1, appVersion: wheels)
        XCTAssertEqual(again.localID, recipe.localID)
        XCTAssertEqual(try store.recipes().count, 1)
        XCTAssertEqual(try store.outboxOperations().count, 1)

        // Replacing another recipe with those values keeps the version they need as well.
        var other = try StoreFixtures.parameters()
        other.method = try MachineFixtures.gramMethod()
        let second = try store.saveRecipe(other, appVersion: wheels)
        XCTAssertEqual(second.vocabularyVersion, wheels)
        var changed = grams
        changed.doseDg = 95
        XCTAssertEqual(try store.replaceRecipe(second, with: changed, storedWith: wheels - 1, appVersion: wheels), .replaced)
        XCTAssertEqual(second.vocabularyVersion, wheels - 1)
        XCTAssertEqual(try second.apiParameters(), changed)
    }

    func testTheBrewListKeepsAnOldGramBrewAsARecipeWithItsGrams() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try gramBrew(in: store, entry: entry)
        let list = BrewListModel(shelfEntry: entry.localID, store: store)

        list.saveAsRecipe(old.localID)

        XCTAssertFalse(list.recipeSaveFailed)
        let recipe = try XCTUnwrap(try store.recipes().first)
        XCTAssertEqual(try recipe.apiParameters(), try MachineFixtures.gramParameters())
        XCTAssertEqual(recipe.vocabularyVersion, old.vocabularyVersion)
        XCTAssertEqual(list.rows.first?.isRecipe, true)
    }

    // MARK: - An edit

    func testAnEditOfAnOldGramBrewKeepsItsVersionItsGramsAndTakesNoWheel() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let grams = try MachineFixtures.gramParameters()
        let brew = StoredBrew(vocabularyVersion: wheels - 1, brewedAtMilliseconds: 1_000, methodID: grams.method.rawValue)
        brew.setParameters(grams)
        var edit = grams
        edit.doseDg = 95
        edit.machineStrength = try MachineFixtures.wheelParameters().machineStrength
        edit.machineAmount = try MachineFixtures.wheelParameters().machineAmount

        try brew.setEditedParameters(edit, appVersion: wheels)

        XCTAssertEqual(brew.vocabularyVersion, wheels - 1)
        XCTAssertEqual(brew.doseDg, 95)
        XCTAssertEqual(brew.waterG, grams.waterG)
        XCTAssertEqual(brew.grindNormalised, grams.grindNormalised)
        XCTAssertNil(brew.machineStrengthID, "an old brew never takes a wheel")
        XCTAssertNil(brew.machineAmountID)
        XCTAssertFalse(try brew.apiParameters().violatesMethodRules(ofVersion: wheels - 1))
    }

    func testAnEditOfAWheelBrewKeepsTheWheelsAndTakesNoGrams() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let parameters = try MachineFixtures.wheelParameters()
        let brew = StoredBrew(vocabularyVersion: wheels, brewedAtMilliseconds: 1_000, methodID: parameters.method.rawValue)
        brew.setParameters(parameters)
        var edit = parameters
        edit.machineAmount = .ristretto
        edit.doseDg = 90
        edit.waterG = 120

        try brew.setEditedParameters(edit, appVersion: wheels)

        XCTAssertEqual(brew.vocabularyVersion, wheels)
        XCTAssertEqual(brew.machineStrengthID, parameters.machineStrength?.rawValue)
        XCTAssertNotEqual(brew.machineAmountID, parameters.machineAmount?.rawValue)
        XCTAssertNotNil(brew.machineAmountID)
        XCTAssertNil(brew.doseDg)
        XCTAssertNil(brew.waterG)

        // This build bundles an older version: the wheel brew is newer than it and is never changed.
        if Vocabulary.version < wheels {
            let before = try brew.apiParameters()
            try brew.setEditedParameters(try MachineFixtures.gramParameters())
            XCTAssertEqual(try brew.apiParameters(), before)
            XCTAssertEqual(brew.vocabularyVersion, wheels)
        }
    }

    // MARK: - A rating

    func testRatingAnOldGramBrewKeepsItsVersionAndItsGrams() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try gramBrew(in: store, entry: entry)
        XCTAssertEqual(old.versionWhenRated(appVersion: wheels), wheels - 1)

        try store.rateBrew(old, rating: try MachineFixtures.rating(), appVersion: wheels)

        XCTAssertEqual(old.vocabularyVersion, wheels - 1, "the version whose rules allow its grams")
        XCTAssertEqual(try old.apiParameters(), try MachineFixtures.gramParameters())
        XCTAssertEqual(old.rating, try MachineFixtures.rating())
        XCTAssertNoThrow(try old.checkRatingScale())
        XCTAssertEqual(old.syncState, .pendingUpdate)
        let input = try old.apiInput()
        XCTAssertEqual(input.vocabularyVersion, wheels - 1)
        XCTAssertFalse(input.parameters.violatesMethodRules(ofVersion: input.vocabularyVersion))
    }

    func testRatingABrewTheNewRulesAllowMovesItToTheAppVersionAsBefore() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var parameters = try StoreFixtures.parameters()
        parameters.method = try MachineFixtures.gramMethod()
        var brew = StoredBrew(vocabularyVersion: wheels - 1, brewedAtMilliseconds: 5_000, methodID: parameters.method.rawValue)
        brew.setParameters(parameters)
        try store.addBrew(&brew, shelfEntry: entry, syncState: .synced)
        XCTAssertEqual(brew.versionWhenRated(appVersion: wheels), wheels)
        XCTAssertEqual(brew.versionWhenRated(), Vocabulary.version)

        try store.rateBrew(brew, rating: try MachineFixtures.rating(), appVersion: wheels)

        XCTAssertEqual(brew.vocabularyVersion, wheels)
    }

    func testRatingAGramBrewOfTheOlderScaleMovesItToTheNewestVersionThatHoldsItsGrams() throws {
        let wheels = try MachineFixtures.wheelVersion()
        let otherScale = try XCTUnwrap(Vocabulary.scoreScales.keys.sorted().last { version in
            version < wheels && !RatingScale.sameScale(version, wheels)
        })
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try gramBrew(in: store, entry: entry, version: otherScale)

        try store.rateBrew(old, rating: try MachineFixtures.rating(), appVersion: wheels)

        XCTAssertGreaterThan(old.vocabularyVersion, otherScale, "the rating is on the app's scale, so the brew moves")
        XCTAssertLessThan(old.vocabularyVersion, wheels, "but not to a version that refuses its grams")
        XCTAssertTrue(RatingScale.sameScale(old.vocabularyVersion, wheels))
        XCTAssertEqual(try old.apiParameters(), try MachineFixtures.gramParameters())
        XCTAssertNoThrow(try old.checkRatingScale())
        XCTAssertFalse(try old.apiParameters().violatesMethodRules(ofVersion: old.vocabularyVersion))
    }

    func testSavingAnUnchangedRatingOfAnOldGramBrewWritesNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let old = try gramBrew(in: store, entry: entry, rated: true)
        let model = RatingFormModel(brew: old.localID, store: store)

        XCTAssertTrue(model.save())

        XCTAssertEqual(old.syncState, .synced)
        XCTAssertTrue(try store.outboxOperations().isEmpty)
        XCTAssertEqual(old.vocabularyVersion, try MachineFixtures.gramVersion())
    }
}
