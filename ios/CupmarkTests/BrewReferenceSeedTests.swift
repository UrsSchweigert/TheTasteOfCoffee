import XCTest
@testable import Cupmark

/// Sensible first values in the brew form (M14-T4, M14-T33): choosing a method in a blank form always gives dose,
/// water, temperature and grind from the method's reference recipe, also on a phone with earlier brews of the method;
/// a touched field and a copied brew are never overwritten; a seed outside a range is clamped. The recipes are the bundled set; no number of it is typed here.
@MainActor
final class BrewReferenceSeedTests: XCTestCase {
    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func bundled() throws -> ReferenceRecipeSet {
        let set = ReferenceRecipeSet.load(from: appBundle)
        XCTAssertFalse(set.isEmpty, "the reference recipes are bundled")
        return set
    }

    private func now() throws -> Date {
        try StoreFixtures.timestamp("2026-11-26T07:15:00.250Z").date
    }

    private func model(
        _ entry: StoredShelfEntry,
        _ store: AccountStore,
        start: BrewStart = .blank,
        recipes: ReferenceRecipeSet? = nil
    ) throws -> BrewFormModel {
        let now = try now()
        return BrewFormModel(
            shelfEntry: entry.localID,
            store: store,
            now: { now },
            calendar: try StoreFixtures.calendar("Europe/Berlin"),
            start: start,
            haptics: HapticsSpy(),
            referenceRecipes: try recipes ?? bundled()
        )
    }

    /// The methods that have a reference recipe to seed from.
    private func seededMethods(_ set: ReferenceRecipeSet) -> [Vocabulary.Method] {
        Vocabulary.Method.allCases.filter { method in set.seedRecipe(for: method) != nil }
    }

    // MARK: - Every reference recipe gives values the form can hold

    func testEveryReferenceRecipeSeedsItsOwnValuesWithinTheRanges() throws {
        let set = try bundled()
        for recipe in set.recipes {
            let seed = BrewReferenceSeed(recipe)
            var draft = BrewDraft(method: recipe.method)
            for field in BrewSeedField.allCases {
                let applied = draft.apply(seed, to: field)
                XCTAssertEqual(applied, seed.defines(field), "\(recipe.id) \(field)")
            }
            let shown = BrewDraft(recipe.parameters)
            for field in BrewNumberField.allCases {
                XCTAssertEqual(draft.value(of: field), shown.value(of: field), "\(recipe.id) \(field)")
                if let value = draft.value(of: field) {
                    XCTAssertGreaterThanOrEqual(value, field.range.minimum, "\(recipe.id) \(field)")
                    XCTAssertLessThanOrEqual(value, field.range.maximum, "\(recipe.id) \(field)")
                    XCTAssertEqual(field.range.snapped(value), value, "\(recipe.id) \(field) is on a step")
                }
            }
            XCTAssertEqual(draft.waterTemperature, shown.waterTemperature, recipe.id)
            // Only the four fields: the brew time, the grinder and the rest are not seeded.
            XCTAssertNil(draft.brewTimeS, recipe.id)
            XCTAssertNotNil(draft.parameters, "\(recipe.id): the seeded draft can be saved")
        }
    }

    // MARK: - The one recipe of a method

    func testEveryMethodWithReferenceRecipesHasOneSeedRecipeOfThatMethod() throws {
        let set = try bundled()
        for group in set.groups {
            let recipe = try XCTUnwrap(set.seedRecipe(for: group.method), group.method.rawValue)
            XCTAssertEqual(recipe.method, group.method)
            XCTAssertTrue(group.recipes.contains(recipe), "a published recipe of the bundle, not a made-up one")
            XCTAssertEqual(set.seedRecipe(for: group.method), recipe, "the same recipe every time")
        }
        let withRecipes = Set(set.groups.map { group in group.method })
        for method in Vocabulary.Method.allCases where !withRecipes.contains(method) {
            XCTAssertNil(set.seedRecipe(for: method), "\(method.rawValue) has no reference recipe: nothing is seeded")
        }
    }

    func testTheSeedRecipeHasTheMethodsMostCommonDose() throws {
        let set = try bundled()
        for group in set.groups {
            let recipe = try XCTUnwrap(set.seedRecipe(for: group.method))
            var counts: [Int: Int] = [:]
            for other in group.recipes {
                if let dose = other.parameters.doseDg {
                    counts[Int(dose), default: 0] += 1
                }
            }
            let most = try XCTUnwrap(counts.values.max())
            let dose = try XCTUnwrap(recipe.parameters.doseDg)
            XCTAssertEqual(counts[Int(dose)], most, "\(group.method.rawValue): \(dose) dg is not the most common dose")
        }
    }

    func testTheEspressoSeedIsFarFromTheOldMiddleOfTheRange() throws {
        let set = try bundled()
        let recipe = try XCTUnwrap(set.seedRecipe(for: .espresso))
        let dose = try XCTUnwrap(BrewReferenceSeed(recipe).dose)
        // The blank form used to start the dose at the middle of its range (345 steps from an 18 g espresso).
        XCTAssertLessThan(dose, BrewNumberField.dose.range.middle / 2, "an espresso dose, not the middle of 0.1 to 100 g")
        XCTAssertEqual(ReferenceRecipeSet.median([3, 1, 2]), 2)
        XCTAssertEqual(ReferenceRecipeSet.median([4, 1, 2, 3]), 2.5)
        XCTAssertNil(ReferenceRecipeSet.median([]))
    }

    // MARK: - A seed outside a range is clamped

    func testASeedOutsideARangeIsClampedAndPutOnAStep() throws {
        let method = try XCTUnwrap(Vocabulary.Method.allCases.first { method in
            method.allows(.doseDg) && method.allows(.waterG) && method.allows(.waterTempC) && method.allows(.grindNormalised)
        })
        var draft = BrewDraft(method: method)
        let high = BrewReferenceSeed(
            dose: BrewNumberField.dose.range.maximum + 500,
            water: BrewNumberField.water.range.maximum + 5000,
            temperature: .celsius(Int(BrewNumberField.temperature.range.maximum) + 40),
            grind: BrewNumberField.grind.range.maximum + 3
        )
        for field in BrewSeedField.stepperFields {
            XCTAssertTrue(draft.apply(high, to: field), "\(field)")
        }
        for field in BrewNumberField.allCases {
            XCTAssertEqual(draft.value(of: field), field.range.maximum, "\(field)")
        }
        let low = BrewReferenceSeed(dose: -3, water: -1, temperature: .celsius(-20), grind: -0.2)
        for field in BrewSeedField.stepperFields {
            XCTAssertTrue(draft.apply(low, to: field), "\(field)")
        }
        for field in BrewNumberField.allCases {
            XCTAssertEqual(draft.value(of: field), field.range.minimum, "\(field)")
        }
        // Off a step: put on the nearest one.
        draft.apply(BrewReferenceSeed(dose: 18.04), to: .dose)
        XCTAssertEqual(try XCTUnwrap(draft.value(of: .dose)), 18, accuracy: 0.0001)
    }

    func testAFieldTheMethodDoesNotAllowIsNotSeeded() throws {
        let noTemperature = try XCTUnwrap(Vocabulary.Method.allCases.first { method in !method.allows(.waterTempC) && method.allows(.doseDg) })
        var draft = BrewDraft(method: noTemperature)
        XCTAssertFalse(draft.apply(BrewReferenceSeed(temperature: .celsius(93)), to: .temperature))
        XCTAssertNil(draft.waterTemperature)
        XCTAssertNotNil(draft.parameters)
    }

    // MARK: - Choosing a method in a blank form

    func testChoosingAMethodInABlankFormSeedsFromItsReferenceRecipe() throws {
        let set = try bundled()
        for method in seededMethods(set) {
            let store = try AccountStore.inMemory()
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            let model = try model(entry, store)
            XCTAssertNil(model.method)
            model.method = method
            let seed = try XCTUnwrap(set.seed(for: method))
            XCTAssertEqual(model.draft.value(of: .dose), seed.dose, method.rawValue)
            XCTAssertEqual(model.draft.value(of: .water), seed.water, method.rawValue)
            XCTAssertEqual(model.draft.value(of: .grind), seed.grind, method.rawValue)
            XCTAssertEqual(model.draft.waterTemperature, seed.temperature, method.rawValue)
            XCTAssertNil(model.draft.brewTimeS, "the brew time is the timer's")
            XCTAssertTrue(model.canSave)
        }
    }

    func testOneDoseTapAfterChoosingEspressoIsTheReferenceDosePlusOneStep() throws {
        let set = try bundled()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = .espresso
        let dose = try XCTUnwrap(BrewReferenceSeed(try XCTUnwrap(set.seedRecipe(for: .espresso))).dose)
        model.increment(.dose)
        XCTAssertEqual(try XCTUnwrap(model.draft.value(of: .dose)), dose + BrewNumberField.dose.range.multipleOf, accuracy: 0.0001)
    }

    func testAFieldTheRecipeDoesNotDefineStaysUnsetAndStartsAtTheMiddleAsBefore() throws {
        let set = try bundled()
        // A method whose recipe has no temperature (moka pot, cezve) keeps it unset; a method without any recipe
        // or other first values (batch filter; a machine method has its wheels, M9-T6) seeds nothing at all.
        let without = try XCTUnwrap(Vocabulary.Method.allCases.first { method in set.seed(for: method) == nil })
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = without
        for field in BrewNumberField.allCases {
            XCTAssertNil(model.draft.value(of: field), "\(without.rawValue) \(field)")
        }
        XCTAssertEqual(model.draft, BrewDraft(method: without), "unchanged for a method without reference recipes")
        if without.allows(.doseDg) {
            model.increment(.dose)
            XCTAssertEqual(model.draft.value(of: .dose), BrewNumberField.dose.range.middle, "the first tap starts at the middle, as before")
        }
    }

    // MARK: - Changing the method

    func testChangingTheMethodSeedsAgainOnlyTheFieldsThePersonDidNotTouch() throws {
        let set = try bundled()
        let methods = seededMethods(set).filter { method in method.allows(.doseDg) && method.allows(.waterG) && method.allows(.grindNormalised) }
        let first = try XCTUnwrap(methods.first)
        let second = try XCTUnwrap(methods.first { method in
            guard method != first, let a = set.seedRecipe(for: first), let b = set.seedRecipe(for: method) else {
                return false
            }
            return BrewReferenceSeed(a).water != BrewReferenceSeed(b).water
        })
        let secondSeed = BrewReferenceSeed(try XCTUnwrap(set.seedRecipe(for: second)))

        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = first
        // The person sets the dose and clears the grind.
        model.increment(.dose)
        model.increment(.dose)
        let ownDose = try XCTUnwrap(model.draft.value(of: .dose))
        model.clear(.grind)

        model.method = second
        XCTAssertEqual(model.draft.value(of: .dose), ownDose, "a dose the person set is not overwritten")
        XCTAssertNil(model.draft.value(of: .grind), "a field the person cleared stays cleared")
        XCTAssertEqual(model.draft.value(of: .water), secondSeed.water, "an untouched field follows the new method")
        XCTAssertEqual(model.draft.waterTemperature, second.allows(.waterTempC) || second.allows(.waterTempSpecial) ? secondSeed.temperature : nil)
    }

    func testATemperatureThePersonChoseIsKept() throws {
        let set = try bundled()
        let methods = seededMethods(set).filter { method in method.allows(.waterTempC) }
        let first = try XCTUnwrap(methods.first)
        let second = try XCTUnwrap(methods.dropFirst().first)
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = first
        model.temperatureChoice = .notSet
        model.method = second
        XCTAssertEqual(model.temperatureChoice, .notSet, "the person switched the temperature off")
    }

    func testAnUntouchedSeedOfTheOldMethodGoesWhenTheNewMethodHasNone() throws {
        let set = try bundled()
        let seeded = try XCTUnwrap(seededMethods(set).first)
        let without = try XCTUnwrap(Vocabulary.Method.allCases.first { method in set.seed(for: method) == nil })
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = seeded
        XCTAssertNotNil(model.draft.value(of: .dose))
        model.method = without
        XCTAssertEqual(model.draft, BrewDraft(method: without), "no number of another method's recipe stays")
    }

    // MARK: - A copied brew wins

    func testACopiedBrewIsNeverSeeded() throws {
        let set = try bundled()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z"))
        try store.addBrew(&earlier, shelfEntry: entry)
        let model = try model(entry, store, start: .lastBrew)
        XCTAssertEqual(model.startedFrom, .lastBrew)
        let copied = model.draft
        XCTAssertEqual(copied, BrewDraft(earlier))

        // Another method that allows the copied dose and water: they stay the brew's, not the recipe's.
        let other = try XCTUnwrap(seededMethods(set).first { method in
            method != copied.method && method.allows(.doseDg) && method.allows(.waterG)
        })
        model.method = other
        XCTAssertEqual(model.draft.value(of: .dose), copied.value(of: .dose))
        XCTAssertEqual(model.draft.value(of: .water), copied.value(of: .water))
        var expected = copied
        expected.method = other
        XCTAssertEqual(model.draft, expected, "only what the method does not allow went, as before (M2-T26)")
    }

    // MARK: - Opening with a method already chosen (M14-T36)

    /// The owner's phone check of M14-T33: "when i open it is it not set, when i change the method is it set". A blank
    /// form of a bag with brews opens with the method of the bag's latest brew, and has that method's first values at
    /// once.
    func testABlankFormThatOpensWithAMethodIsSeededAtOnce() throws {
        let set = try bundled()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z"))
        try store.addBrew(&earlier, shelfEntry: entry)
        let brewed = try XCTUnwrap(earlier.method)
        let seed = try XCTUnwrap(set.seed(for: brewed), "the fixture's method has a reference recipe")
        let model = try model(entry, store)
        XCTAssertEqual(model.startedFrom, .blank)
        XCTAssertEqual(model.method, brewed, "the method of the bag's latest brew, without a pick")
        XCTAssertEqual(model.draft.value(of: .dose), seed.dose, "seeded on opening, not only on a change of the method")
        XCTAssertEqual(model.draft.value(of: .water), seed.water)
        XCTAssertEqual(model.draft.value(of: .grind), brewed.allows(.grindNormalised) ? seed.grind : nil)
        XCTAssertNil(model.draft.brewTimeS, "the brew time is the timer's")
        XCTAssertNil(model.draft.grinder, "nothing of the earlier brew is copied")
        // The same values as choosing that method in a form that opened without one.
        var other = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: "01JD00000000000000000SHEF2")
        try store.addShelfEntry(&other, bean: try XCTUnwrap(entry.bean), syncState: .synced)
        let chosen = try self.model(other, store)
        XCTAssertNil(chosen.method)
        chosen.method = brewed
        XCTAssertEqual(model.draft, chosen.draft, "opening with the method and choosing it give the same form")
        // One dose tap is the reference plus one step, without choosing a method.
        let dose = try XCTUnwrap(seed.dose)
        model.increment(.dose)
        XCTAssertEqual(try XCTUnwrap(model.draft.value(of: .dose)), dose + BrewNumberField.dose.range.multipleOf, accuracy: 0.0001)
        XCTAssertTrue(model.canSave)
    }

    func testChoosingAnotherMethodAfterOpeningSeedsAgainOnlyTheUntouchedFields() throws {
        let set = try bundled()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z"))
        try store.addBrew(&earlier, shelfEntry: entry)
        let brewed = try XCTUnwrap(earlier.method)
        let model = try model(entry, store)
        // Choosing the method it already has changes nothing.
        let opened = model.draft
        model.method = brewed
        XCTAssertEqual(model.draft, opened)
        // The person sets the dose; another method re-seeds the water and leaves the dose.
        model.increment(.dose)
        let ownDose = try XCTUnwrap(model.draft.value(of: .dose))
        let other = try XCTUnwrap(seededMethods(set).first { method in
            method != brewed && method.allows(.doseDg) && method.allows(.waterG)
        })
        model.method = other
        XCTAssertEqual(model.draft.value(of: .dose), ownDose, "a dose the person set is not overwritten")
        XCTAssertEqual(model.draft.value(of: .water), try XCTUnwrap(set.seed(for: other)).water, "an untouched field follows the new method")
        // Back to the method the form opened with: seeded from its reference recipe again, the dose still the person's.
        model.method = brewed
        XCTAssertEqual(model.draft.value(of: .dose), ownDose)
        XCTAssertEqual(model.draft.value(of: .water), try XCTUnwrap(set.seed(for: brewed)).water)
    }

    func testAFormThatOpensWithAMethodWithoutReferenceRecipesIsNotSeeded() throws {
        let set = try bundled()
        let without = try XCTUnwrap(Vocabulary.Method.allCases.first { method in set.seed(for: method) == nil })
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var input = try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z", rated: false)
        input.parameters = API.BrewParameters(method: without)
        var earlier = try StoredBrew(input)
        try store.addBrew(&earlier, shelfEntry: entry)
        let model = try model(entry, store)
        XCTAssertEqual(model.draft, BrewDraft(method: without), "unchanged for a method without first values (batch filter; the machine methods have their wheels, M9-T6)")
    }

    func testAFormWithACopiedBrewKeepsTheCopyOnOpening() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z"))
        try store.addBrew(&earlier, shelfEntry: entry)
        for start in [BrewStart.lastBrew, .ownLastBrew] {
            let model = try model(entry, store, start: start)
            XCTAssertEqual(model.draft, BrewDraft(earlier), "the copy wins over the reference: \(start)")
        }
    }

    /// M14-T33 (the owner's phone check of M14-T4): the reference recipe gives the first values of a blank form also
    /// for a method the phone has brews of. Those brews often hold the old untouched start (52.5 g), so the person's
    /// own latest value was no help.
    func testAMethodThePhoneHasABrewOfIsSeededInABlankForm() throws {
        let set = try bundled()
        let store = try AccountStore.inMemory()
        let first = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z"))
        try store.addBrew(&earlier, shelfEntry: first)
        let brewed = try XCTUnwrap(earlier.method)
        let seed = try XCTUnwrap(set.seed(for: brewed), "the fixture's method has a reference recipe")
        let bean = try XCTUnwrap(first.bean)
        var other = StoredShelfEntry(try StoreFixtures.shelfEntryInput(), serverID: "01JD00000000000000000SHEF2")
        try store.addShelfEntry(&other, bean: bean, syncState: .synced)

        // The first brew of the other bag: nothing preselected, nothing to copy.
        let model = try model(other, store)
        XCTAssertNil(model.method)
        model.method = brewed
        XCTAssertEqual(model.draft.value(of: .dose), seed.dose, "the reference dose, not nothing")
        XCTAssertEqual(model.draft.value(of: .water), seed.water)
        XCTAssertEqual(model.draft.value(of: .grind), seed.grind)
        // One tap is the reference value plus one step, not the earlier brew's value.
        let dose = try XCTUnwrap(seed.dose)
        model.increment(.dose)
        XCTAssertEqual(try XCTUnwrap(model.draft.value(of: .dose)), dose + BrewNumberField.dose.range.multipleOf, accuracy: 0.0001)
    }

    // MARK: - The common methods (M14-T33)

    func testEspressoSeedsDoseWaterTemperatureAndGrindFromTheBundle() throws {
        let set = try bundled()
        let recipe = try XCTUnwrap(set.seedRecipe(for: .espresso), "the bundle has espresso recipes")
        XCTAssertNotNil(recipe.parameters.doseDg)
        XCTAssertNotNil(recipe.parameters.waterG)
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = .espresso
        let seed = try XCTUnwrap(set.seed(for: .espresso))
        for field in BrewSeedField.stepperFields {
            XCTAssertTrue(seed.defines(field), "espresso has a first value for \(field)")
        }
        XCTAssertFalse(seed.defines(.machineStrength), "the wheels are a machine method's")
        XCTAssertFalse(seed.defines(.machineAmount))
        XCTAssertNil(model.draft.machineStrength)
        XCTAssertNil(model.draft.machineAmount)
        XCTAssertEqual(model.draft.value(of: .dose), seed.dose)
        XCTAssertEqual(model.draft.value(of: .water), seed.water)
        XCTAssertEqual(model.draft.value(of: .grind), seed.grind)
        XCTAssertEqual(model.draft.waterTemperature, seed.temperature)
        XCTAssertNotEqual(model.draft.value(of: .dose), BrewNumberField.dose.range.middle, "not the middle of the range")
    }

    func testMokaPotSeedsDoseWaterAndGrindAndHasNoTemperatureToSeed() throws {
        let set = try bundled()
        XCTAssertNotNil(set.seedRecipe(for: .mokaPot), "the bundle has moka pot recipes")
        let seed = try XCTUnwrap(set.seed(for: .mokaPot))
        XCTAssertTrue(seed.defines(.dose))
        XCTAssertTrue(seed.defines(.water))
        XCTAssertTrue(seed.defines(.grind))
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = .mokaPot
        XCTAssertEqual(model.draft.value(of: .dose), seed.dose)
        XCTAssertEqual(model.draft.value(of: .water), seed.water)
        XCTAssertEqual(model.draft.value(of: .grind), seed.grind)
        // A moka pot has no temperature field (the vocabulary's field rules), so no value is missing.
        XCTAssertFalse(Vocabulary.Method.mokaPot.allows(.waterTempC))
        XCTAssertFalse(Vocabulary.Method.mokaPot.allows(.waterTempSpecial))
        XCTAssertNil(model.draft.waterTemperature)
        XCTAssertTrue(model.canSave)
    }

    // MARK: - The machine methods (M9-T6, ADR 0071 addendum M9-T6)

    private var machineMethods: [Vocabulary.Method] {
        Vocabulary.Method.allCases.filter { method in method.allows(.machineStrength) && method.allows(.machineAmount) }
    }

    /// The middle step of each wheel is the middle of the vocabulary's list by `order`, whatever the file order.
    func testTheMiddleStepIsTheMiddleOfTheWheelByOrder() throws {
        let strengths = Vocabulary.MachineStrength.allCases.sorted { first, second in first.order < second.order }
        let amounts = Vocabulary.MachineAmount.allCases.sorted { first, second in first.order < second.order }
        XCTAssertEqual(Vocabulary.MachineStrength.steps, strengths)
        XCTAssertEqual(Vocabulary.MachineAmount.steps, amounts)
        XCTAssertEqual(Vocabulary.MachineStrength.middleStep, strengths[(strengths.count - 1) / 2])
        XCTAssertEqual(Vocabulary.MachineAmount.middleStep, amounts[(amounts.count - 1) / 2])
        // Five steps each in the bundled vocabulary: the third.
        XCTAssertEqual(strengths.count, 5)
        XCTAssertEqual(amounts.count, 5)
        XCTAssertEqual(Vocabulary.MachineStrength.middleStep?.order, 3)
        XCTAssertEqual(Vocabulary.MachineAmount.middleStep?.order, 3)
    }

    /// The set has no recipe of a machine method (nothing is invented from grams); the first values are the two
    /// wheels at their middle step, and no number of the method chosen before stays.
    func testAMachineMethodStartsWithBothWheelsAtTheirMiddleStep() throws {
        let set = try bundled()
        XCTAssertEqual(machineMethods.count, 2, "fully automatic and pod machine")
        for method in machineMethods {
            XCTAssertNil(set.seedRecipe(for: method), "\(method): the bundle has no recipe of a machine method")
            XCTAssertEqual(set.seed(for: method), .machineMiddle, "\(method)")
            let store = try AccountStore.inMemory()
            let entry = try StoreFixtures.syncedShelfEntry(in: store)
            let model = try model(entry, store)
            model.method = .espresso
            model.method = method
            XCTAssertEqual(model.draft.machineStrength, Vocabulary.MachineStrength.middleStep, "\(method)")
            XCTAssertEqual(model.draft.machineAmount, Vocabulary.MachineAmount.middleStep, "\(method)")
            var expected = BrewDraft(method: method)
            expected.setMachineStrength(Vocabulary.MachineStrength.middleStep)
            expected.setMachineAmount(Vocabulary.MachineAmount.middleStep)
            XCTAssertEqual(model.draft, expected, "\(method): no number of espresso stays and none is made up")
            XCTAssertNil(model.draft.waterTemperature, "\(method): no temperature is invented")
            XCTAssertTrue(model.canSave)
            // Back to a gram method: the wheels go, its reference values come.
            model.method = .espresso
            XCTAssertNil(model.draft.machineStrength)
            XCTAssertNil(model.draft.machineAmount)
            XCTAssertEqual(model.draft.value(of: .dose), try XCTUnwrap(set.seed(for: .espresso)).dose)
        }
    }

    /// A blank form that opens with a machine method (the bag's last one, M14-T36) has the wheels at once.
    func testABlankFormThatOpensWithAMachineMethodHasTheWheelsAtOnce() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var input = try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z", rated: false)
        input.parameters = API.BrewParameters(method: .podMachine)
        try store.addBrew(shelfEntry: entry) { try StoredBrew(input) }
        let model = try model(entry, store)
        XCTAssertEqual(model.startedFrom, .blank)
        XCTAssertEqual(model.draft.method, .podMachine)
        XCTAssertEqual(model.draft.machineStrength, Vocabulary.MachineStrength.middleStep)
        XCTAssertEqual(model.draft.machineAmount, Vocabulary.MachineAmount.middleStep)
    }

    /// A wheel the person set, or cleared, is theirs: another method change does not put the middle step back.
    func testATouchedWheelIsNeverOverwritten() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store)
        model.method = .fullyAutomatic
        let strong = try XCTUnwrap(Vocabulary.MachineStrength.steps.last)
        XCTAssertNotEqual(strong, Vocabulary.MachineStrength.middleStep)
        model.machineStrength = strong
        model.machineAmount = nil
        model.method = .podMachine
        XCTAssertEqual(model.draft.machineStrength, strong, "the person's own step stays")
        XCTAssertNil(model.draft.machineAmount, "a wheel the person cleared stays cleared")
        // A method without wheels drops them (its rules), and coming back does not seed over the person's choice.
        model.method = .espresso
        XCTAssertNil(model.draft.machineStrength)
        model.method = .fullyAutomatic
        XCTAssertNil(model.draft.machineStrength, "touched: not seeded again")
        XCTAssertNil(model.draft.machineAmount)
    }

    /// A repeat copies the previous brew's wheel positions; the middle step never replaces them, and a copied brew
    /// without wheels gets none.
    func testACopiedMachineBrewKeepsItsWheelsAndIsNeverSeeded() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let mild = try XCTUnwrap(Vocabulary.MachineStrength.steps.first)
        let long = try XCTUnwrap(Vocabulary.MachineAmount.steps.last)
        var input = try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z", rated: false)
        input.parameters = API.BrewParameters(method: .fullyAutomatic, machineStrength: mild, machineAmount: long)
        try store.addBrew(shelfEntry: entry) { try StoredBrew(input) }
        let repeated = try model(entry, store, start: .lastBrew)
        XCTAssertEqual(repeated.draft.machineStrength, mild)
        XCTAssertEqual(repeated.draft.machineAmount, long)
        XCTAssertEqual(repeated.draft.vocabularyVersion, Vocabulary.version)

        var bare = try StoreFixtures.brewInput(brewedAt: "2026-11-26T08:30:00.123Z", rated: false)
        bare.parameters = API.BrewParameters(method: .fullyAutomatic)
        try store.addBrew(shelfEntry: entry) { try StoredBrew(bare) }
        let copy = try model(entry, store, start: .lastBrew)
        XCTAssertNil(copy.draft.machineStrength, "the copy wins: nothing is seeded into a repeat")
        XCTAssertNil(copy.draft.machineAmount)
    }

    // MARK: - A value the recipe does not publish (M14-T33)

    func testAMissingValueIsInferredFromTheMethodsTypicalRange() throws {
        let spread = ReferenceSpread(p10: 1, median: 2, p90: 3)
        let typical = ReferenceRange(
            recipes: 5,
            doseG: ReferenceSpread(p10: 14, median: 16, p90: 20),
            waterG: ReferenceSpread(p10: 200, median: 250, p90: 300),
            ratioWaterPerDose: spread,
            waterTempC: ReferenceSpread(p10: 90, median: 93.5, p90: 96),
            brewTimeS: nil,
            grindNormalised: ReferenceSpread(p10: 4, median: 5.5, p90: 7)
        )
        let partial = BrewReferenceSeed(dose: 18)
        let filled = partial.inferring(from: typical)
        XCTAssertEqual(filled.dose, 18, "a published value is kept")
        XCTAssertEqual(filled.water, 250)
        XCTAssertEqual(filled.grind, 5.5)
        XCTAssertEqual(filled.temperature, .celsius(94), "whole degrees")
        // Nothing typical, nothing inferred.
        XCTAssertEqual(partial.inferring(from: nil), partial)
        let noTemperature = ReferenceRange(recipes: 5, doseG: spread, waterG: spread, ratioWaterPerDose: spread, waterTempC: nil, brewTimeS: nil, grindNormalised: nil)
        let stillMissing = partial.inferring(from: noTemperature)
        XCTAssertNil(stillMissing.temperature)
        XCTAssertNil(stillMissing.grind)
    }

    /// With the bundled set the inference changes no method's first values where its recipe publishes them, and it
    /// never puts a value on a field the method does not allow.
    func testTheBundledSeedsKeepTheirRecipesValuesAndRespectTheMethodsFields() throws {
        let set = try bundled()
        for method in seededMethods(set) {
            let recipe = BrewReferenceSeed(try XCTUnwrap(set.seedRecipe(for: method)))
            let seed = try XCTUnwrap(set.seed(for: method))
            if let dose = recipe.dose { XCTAssertEqual(seed.dose, dose, method.rawValue) }
            if let water = recipe.water { XCTAssertEqual(seed.water, water, method.rawValue) }
            if let grind = recipe.grind { XCTAssertEqual(seed.grind, grind, method.rawValue) }
            if let temperature = recipe.temperature { XCTAssertEqual(seed.temperature, temperature, method.rawValue) }
            var draft = BrewDraft(method: method)
            for field in BrewSeedField.allCases {
                draft.apply(seed, to: field)
            }
            let parameters = try XCTUnwrap(draft.parameters)
            XCTAssertEqual(parameters, parameters.conformingToMethodRules(), "\(method.rawValue): only fields the method allows")
        }
    }

    func testABrewThatIsBeingRemovedDoesNotHoldTheSeedBack() throws {
        let set = try bundled()
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var earlier = try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-25T08:30:00.123Z"))
        try store.addBrew(&earlier, shelfEntry: entry)
        let brewed = try XCTUnwrap(earlier.method)
        try store.markDeleted(earlier)
        let model = try model(entry, store)
        model.method = brewed
        XCTAssertEqual(model.draft.value(of: .dose), BrewReferenceSeed(try XCTUnwrap(set.seedRecipe(for: brewed))).dose)
    }

    func testAnEmptySetSeedsNothing() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let model = try model(entry, store, recipes: .empty)
        model.method = .espresso
        XCTAssertEqual(model.draft, BrewDraft(method: .espresso))
    }
}
