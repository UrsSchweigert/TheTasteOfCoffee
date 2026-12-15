import XCTest
@testable import Cupmark

/// How a machine brew is shown (M9-T7, ADR 0071): by the names of its wheel steps ("Strong, Long") where another
/// brew shows its dose and ratio, in the summary (bag screen, repeat and recipe rows), the brew list and the Brew
/// Shot viewer, in English and German. A fully automatic brew logged in grams before vocabulary 7 has no wheel and
/// keeps showing its grams.
///
/// The step labels are the contract's (`VocabularyStore`); the tests read them from there and name a label only to
/// show the task's own example.
@MainActor
final class MachineStepsTests: XCTestCase {
    private let root = BrewPhotoFixtures.temporaryDirectory()

    override func tearDown() {
        try? FileManager.default.removeItem(at: root)
        super.tearDown()
    }

    private var appBundle: Bundle { Bundle(for: AppBundleToken.self) }

    private func vocabulary() throws -> VocabularyStore {
        try VocabularyStore.load(from: appBundle)
    }

    private func languageBundle(_ language: VocabularyLanguage) throws -> Bundle {
        let path = try XCTUnwrap(appBundle.path(forResource: language.rawValue, ofType: "lproj"))
        return try XCTUnwrap(Bundle(path: path))
    }

    private func locale(_ language: VocabularyLanguage) -> Locale {
        Locale(identifier: language == .en ? "en_US" : "de_DE")
    }

    private func step<Step: MachineWheelStep>(_ id: String, _ type: Step.Type = Step.self) throws -> Step {
        try XCTUnwrap(Step(rawValue: id), id)
    }

    /// A machine brew with the two wheels, of the bundled version.
    private func wheelBrew(
        _ method: Vocabulary.Method = .fullyAutomatic,
        strength: Vocabulary.MachineStrength?,
        amount: Vocabulary.MachineAmount?,
        brewedAt: String = "2026-11-25T08:30:00.123Z"
    ) throws -> StoredBrew {
        var input = try StoreFixtures.brewInput(brewedAt: brewedAt, rated: false)
        input.parameters = API.BrewParameters(method: method, waterTemperature: method.allows(.waterTempC) ? .celsius(92) : nil, machineStrength: strength, machineAmount: amount)
        return try StoredBrew(input)
    }

    /// A fully automatic brew in grams, as a build with vocabulary 6 logged it.
    private func gramBrew(brewedAt: String = "2026-11-20T08:30:00.123Z") throws -> StoredBrew {
        var input = try StoreFixtures.brewInput(brewedAt: brewedAt, rated: false)
        input.vocabularyVersion = Vocabulary.version - 1
        input.parameters = API.BrewParameters(method: .fullyAutomatic, doseDg: 90, waterG: 120, waterTemperature: .celsius(92), grindNormalised: 3)
        XCTAssertFalse(input.parameters.violatesMethodRules(ofVersion: input.vocabularyVersion), "the fixture is a valid brew of the older version")
        XCTAssertTrue(input.parameters.violatesMethodRules, "and one the bundled rules would refuse")
        return try StoredBrew(input)
    }

    private func line(_ summary: BrewSummary, _ language: VocabularyLanguage) throws -> String {
        let vocabulary = try vocabulary()
        let bundle = try languageBundle(language)
        return summary.detailLine(
            locale: locale(language),
            machine: { steps in steps.text(in: vocabulary, language: language, bundle: bundle) },
            special: { special in VocabularyLabels.label(for: special, in: vocabulary, language: language) }
        )
    }

    // MARK: - The text of the steps

    func testTheStepNamesAreTheVocabularysLabelsStrengthThenAmount() throws {
        let vocabulary = try vocabulary()
        let strong: Vocabulary.MachineStrength = try step("strong")
        let long: Vocabulary.MachineAmount = try step("long")
        let steps = try XCTUnwrap(MachineSteps(strength: strong, amount: long))
        // The task's example. The labels are the contract's, as they are: "Strong" and "Long".
        XCTAssertEqual(steps.text(in: vocabulary, language: .en, bundle: try languageBundle(.en)), "Strong, Long")
        XCTAssertEqual(steps.text(in: vocabulary, language: .de, bundle: try languageBundle(.de)), "Stark, Lang")
        for language in VocabularyLanguage.allCases {
            let bundle = try languageBundle(language)
            for strength in Vocabulary.MachineStrength.allCases {
                for amount in Vocabulary.MachineAmount.allCases {
                    let text = try XCTUnwrap(MachineSteps(strength: strength, amount: amount)).text(in: vocabulary, language: language, bundle: bundle)
                    let strengthLabel = try vocabulary.label(for: strength, language: language)
                    let amountLabel = try vocabulary.label(for: amount, language: language)
                    XCTAssertEqual(text, "\(strengthLabel), \(amountLabel)", "\(language) \(strength) \(amount)")
                    XCTAssertFalse(text.contains(strength.rawValue + "_"), "an id is never shown")
                }
            }
        }
    }

    func testOneWheelAloneIsShownAloneAndNoWheelIsNoSteps() throws {
        let vocabulary = try vocabulary()
        let mild: Vocabulary.MachineStrength = try step("mild")
        let coffee: Vocabulary.MachineAmount = try step("coffee")
        XCTAssertNil(MachineSteps(strength: nil, amount: nil))
        XCTAssertEqual(try XCTUnwrap(MachineSteps(strength: mild, amount: nil)).text(in: vocabulary, language: .en), try vocabulary.label(for: mild, language: .en))
        XCTAssertEqual(try XCTUnwrap(MachineSteps(strength: nil, amount: coffee)).text(in: vocabulary, language: .de), try vocabulary.label(for: coffee, language: .de))
        XCTAssertNil(BrewDraft(method: .fullyAutomatic).machineSteps)
        XCTAssertNil(BrewDraft(method: .espresso).machineSteps)
    }

    // MARK: - The summary (bag screen, repeat and recipe rows, recipe detail)

    func testTheSummaryOfAMachineBrewShowsTheStepNamesInEnglishAndGerman() throws {
        let strong: Vocabulary.MachineStrength = try step("strong")
        let long: Vocabulary.MachineAmount = try step("long")
        let summary = BrewSummary(BrewDraft(try wheelBrew(strength: strong, amount: long)))
        XCTAssertEqual(summary.method, .fullyAutomatic)

        let english = try line(summary, .en)
        XCTAssertEqual(english, ["Strong, Long", BrewFormat.value(92, of: .temperature, locale: locale(.en))].joined(separator: L10n.recipeSummarySeparator))
        let german = try line(summary, .de)
        XCTAssertTrue(german.hasPrefix("Stark, Lang"), german)
        // No gram and no ratio stands beside the steps.
        XCTAssertNil(summary.draft.value(of: .dose))
        XCTAssertNil(summary.draft.ratio)
        XCTAssertFalse(english.contains("1:"), english)

        // The pod machine has no temperature: the steps alone.
        let pod = BrewSummary(BrewDraft(try wheelBrew(.podMachine, strength: strong, amount: long)))
        XCTAssertEqual(try line(pod, .en), "Strong, Long")
        XCTAssertEqual(try line(pod, .de), "Stark, Lang")
    }

    func testAnOldFullyAutomaticBrewInGramsStillShowsItsGrams() throws {
        let summary = BrewSummary(BrewDraft(try gramBrew()))
        XCTAssertNil(summary.draft.machineSteps)
        XCTAssertEqual(summary.draft.vocabularyVersion, Vocabulary.version - 1, "it keeps its version and its rules")
        for language in VocabularyLanguage.allCases {
            let details = summary.details(locale: locale(language), machine: { _ in "steps" }, special: { _ in "special" })
            XCTAssertEqual(details.first, BrewFormat.value(9, of: .dose, locale: locale(language)), "\(language)")
            XCTAssertEqual(details.dropFirst().first, BrewFormat.ratio(120.0 / 9.0, locale: locale(language)), "\(language)")
            XCTAssertFalse(details.contains("steps"), "\(language): no step name for a brew without wheels")
        }
    }

    func testTheLastBrewOfTheBagAndARecipeShowTheSteps() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let strength: Vocabulary.MachineStrength = try step("extra_strong")
        let amount: Vocabulary.MachineAmount = try step("ristretto")
        try store.addBrew(shelfEntry: entry) { try gramBrew() }
        XCTAssertNil(BagLastBrew(of: entry)?.summary.draft.machineSteps, "the gram brew is the last one: grams")
        var brew = try wheelBrew(strength: strength, amount: amount)
        try store.addBrew(&brew, shelfEntry: entry)

        // The bag screen's "last brew" row.
        let last = try XCTUnwrap(BagLastBrew(of: entry))
        XCTAssertEqual(last.id, brew.localID)
        XCTAssertEqual(last.summary.draft.machineSteps, MachineSteps(strength: strength, amount: amount))
        // The repeat row and a recipe kept from the brew.
        let start = BrewStartModel(shelfEntry: entry.localID, store: store)
        start.reload()
        XCTAssertEqual(start.lastBrew?.draft.machineSteps, MachineSteps(strength: strength, amount: amount))
        let recipe = try store.saveRecipe(try brew.apiParameters(), storedWith: brew.vocabularyVersion)
        XCTAssertEqual(BrewSummary(BrewDraft(recipe)).draft.machineSteps, MachineSteps(strength: strength, amount: amount))
    }

    // MARK: - The brew list of the bag

    func testTheBrewListShowsTheStepsOfAMachineBrewAndNoneForAGramBrew() throws {
        let store = try AccountStore.inMemory()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let strength: Vocabulary.MachineStrength = try step("medium")
        let amount: Vocabulary.MachineAmount = try step("espresso")
        try store.addBrew(shelfEntry: entry) { try gramBrew() }
        try store.addBrew(shelfEntry: entry) { try StoredBrew(try StoreFixtures.brewInput(brewedAt: "2026-11-22T08:30:00.123Z", rated: false)) }
        try store.addBrew(shelfEntry: entry) { try wheelBrew(.podMachine, strength: strength, amount: amount) }

        let model = BrewListModel(shelfEntry: entry.localID, store: store)
        model.reload()

        XCTAssertEqual(model.rows.map(\.method), [.podMachine, try StoreFixtures.parameters().method, .fullyAutomatic], "newest first")
        XCTAssertEqual(model.rows.map(\.machineSteps), [MachineSteps(strength: strength, amount: amount), nil, nil])
        let vocabulary = try vocabulary()
        // The amount step "espresso" is the wheel's, shown by its own label, not the method's.
        XCTAssertEqual(model.rows.first?.machineSteps?.text(in: vocabulary, language: .de, bundle: try languageBundle(.de)), "Mittel, Espresso")
        XCTAssertEqual(model.rows.first?.machineSteps?.text(in: vocabulary, language: .en, bundle: try languageBundle(.en)), "Medium, Espresso")
    }

    // MARK: - The Brew Shot viewer (the details of a brew)

    private func viewer(_ store: AccountStore, _ photo: StoredBrewPhoto, _ language: VocabularyLanguage) throws -> BrewPhotoViewerModel {
        let model = BrewPhotoViewerModel(
            store: store,
            photo: photo.localID,
            vocabulary: try vocabulary(),
            language: language,
            locale: locale(language),
            calendar: try StoreFixtures.calendar("UTC"),
            bundle: try languageBundle(language)
        )
        model.reload()
        return model
    }

    private func photoStore() throws -> AccountStore {
        let files = BrewPhotoFolders(root: root.appending(path: "BrewPhotos", directoryHint: .isDirectory)).files(for: AccountID(subject: "machine-steps-tests"))
        return try AccountStore.inMemory(brewPhotoFiles: files)
    }

    func testTheViewerShowsStrengthAndAmountOfAMachineBrewInBothLanguages() throws {
        let store = try photoStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        let strong: Vocabulary.MachineStrength = try step("strong")
        let long: Vocabulary.MachineAmount = try step("long")
        var brew = try wheelBrew(strength: strong, amount: long)
        try store.addBrew(&brew, shelfEntry: entry)
        let photo = try store.addBrewPhoto(to: brew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: 1))

        let english = try XCTUnwrap(try viewer(store, photo, .en).content)
        XCTAssertEqual(english.details.map(\.field), [.method, .strength, .amount, .temperature])
        XCTAssertEqual(english.details.map(\.title), ["Method", "Strength", "Amount", "Temperature"])
        XCTAssertEqual(english.details.map(\.value).dropFirst().prefix(2), ["Strong", "Long"])
        let german = try XCTUnwrap(try viewer(store, photo, .de).content)
        XCTAssertEqual(german.details.map(\.title), ["Methode", "Stärke", "Menge", "Temperatur"])
        XCTAssertEqual(german.details.map(\.value).dropFirst().prefix(2), ["Stark", "Lang"])
        XCTAssertEqual(german.details.map(\.spokenValue).dropFirst().prefix(2), ["Stark", "Lang"], "VoiceOver reads the step's name")
    }

    func testTheViewerShowsTheGramsOfAnOldFullyAutomaticBrew() throws {
        let store = try photoStore()
        let entry = try StoreFixtures.syncedShelfEntry(in: store)
        var brew = try gramBrew()
        try store.addBrew(&brew, shelfEntry: entry)
        let photo = try store.addBrewPhoto(to: brew, jpeg: try BrewPhotoFixtures.photo(), createdAt: BrewPhotoFixtures.at(minute: 1))

        let content = try XCTUnwrap(try viewer(store, photo, .en).content)
        XCTAssertEqual(content.details.map(\.field), [.method, .dose, .ratio, .temperature, .grind])
        XCTAssertEqual(content.details.first { detail in detail.field == .dose }?.value, BrewFormat.value(9, of: .dose, locale: locale(.en)))
    }
}
