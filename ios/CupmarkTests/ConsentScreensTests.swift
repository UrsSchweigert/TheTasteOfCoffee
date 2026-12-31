import XCTest
@testable import Cupmark

/// The consent screen before Sign in with Apple and the flow around it (ADR 0112 point 1, ADR 0113): the screen's model
/// (three unticked boxes that never tick each other, an offers switch of its own, a Continue that is always possible),
/// the choice kept on the phone until the profile exists, the rules of where the screen shows, the gate that puts the
/// choice on the profile, and the texts (the number in them is the minimum of raters).
@MainActor
final class ConsentScreensTests: XCTestCase {
    private let on = LawyerPreviewConsent(isOn: true)
    private let off = LawyerPreviewConsent(isOn: false)
    private var suites: [String] = []

    override func tearDown() async throws {
        for name in suites {
            UserDefaults(suiteName: name)?.removePersistentDomain(forName: name)
        }
        suites = []
        // No super call: see `AgreementsStoreTests`.
    }

    private func pendingStore() throws -> PendingConsentStore {
        let name = "ConsentScreensTests-\(UUID().uuidString)"
        suites.append(name)
        return PendingConsentStore(defaults: try XCTUnwrap(UserDefaults(suiteName: name)))
    }

    private func gate(store: AccountStore, pending: PendingConsentStore) throws -> OnboardingGateModel {
        let name = "ConsentScreensTests-markers-\(UUID().uuidString)"
        suites.append(name)
        let markers = SharingNoticeMarker(defaults: try XCTUnwrap(UserDefaults(suiteName: name)))
        return OnboardingGateModel(store: store, preferredLanguages: { ["en"] }, marker: markers, pendingConsent: pending)
    }

    private let allThree = SharingAnswers(communityNumbers: true, shelfStatistics: true, roasterTalks: true)

    // MARK: - The screen's model

    func testEveryBoxAndTheSwitchStartOffAndContinueIsPossible() {
        let model = ConsentScreenModel()
        for box in ConsentBox.allCases {
            XCTAssertFalse(model.isTicked(box), "\(box) is unticked at first")
        }
        XCTAssertFalse(model.offers)
        XCTAssertTrue(model.canContinue, "nothing ticked: Continue is possible")
        XCTAssertTrue(model.isLocalOnly)
        XCTAssertEqual(model.choice, ConsentChoice(answers: .none, offers: false, version: ConsentTextVersion.current))
    }

    func testTickingOneBoxNeverTicksAnotherAndNeverTheOffersSwitch() {
        for ticked in ConsentBox.allCases {
            let model = ConsentScreenModel()
            model.toggle(ticked)
            for box in ConsentBox.allCases {
                XCTAssertEqual(model.isTicked(box), box == ticked, "ticking \(ticked) only ticks \(ticked)")
            }
            XCTAssertFalse(model.offers)
            XCTAssertTrue(model.canContinue)
            XCTAssertTrue(model.isLocalOnly, "one box is local-only")
            XCTAssertEqual(model.answers.givenCount, 1)
            model.toggle(ticked)
            XCTAssertEqual(model.answers, .none, "a second tap unticks it")
        }
    }

    func testTheOffersSwitchIsIndependentOfTheThreeAnswers() {
        let model = ConsentScreenModel()
        model.offers = true
        XCTAssertEqual(model.answers, .none)
        XCTAssertTrue(model.isLocalOnly)
        XCTAssertTrue(model.choice.offers)
        for box in ConsentBox.allCases {
            model.toggle(box)
        }
        XCTAssertEqual(model.answers, allThree)
        XCTAssertFalse(model.isLocalOnly, "all three: community features")
        model.offers = false
        XCTAssertEqual(model.answers, allThree, "the switch never changes the boxes")
        XCTAssertFalse(model.choice.offers)
    }

    func testTheModelHasNoControlThatTicksAllBoxesAtOnce() {
        // The only mutators are `toggle(_:)` for one box and the offers switch: ticking every box takes three taps.
        let model = ConsentScreenModel()
        model.toggle(.community)
        model.toggle(.shelf)
        XCTAssertEqual(model.answers.givenCount, 2)
        XCTAssertTrue(model.isLocalOnly)
    }

    // MARK: - The choice kept on the phone

    func testTheChoiceIsKeptUntilTheProfileHasIt() throws {
        let store = try pendingStore()
        XCTAssertFalse(store.hasLeftScreen)
        XCTAssertNil(store.pending)
        let choice = ConsentChoice(answers: SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true), offers: true)
        store.leave(with: choice)
        XCTAssertTrue(store.hasLeftScreen)
        XCTAssertEqual(store.pending, choice)
        store.clearPending()
        XCTAssertNil(store.pending)
        XCTAssertTrue(store.hasLeftScreen, "that the screen was left stays")
        store.forget()
        XCTAssertFalse(store.hasLeftScreen)
    }

    func testANoIsKeptAsANo() throws {
        let store = try pendingStore()
        store.leave(with: ConsentChoice(answers: .none, offers: false))
        let pending = try XCTUnwrap(store.pending, "an all-no choice is still a choice")
        XCTAssertEqual(pending.answers, .none)
        XCTAssertEqual(pending.version, ConsentTextVersion.current)
    }

    func testTheMarkersForgetItWithTheLocalData() throws {
        let name = "ConsentScreensTests-forget-\(UUID().uuidString)"
        suites.append(name)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        let store = PendingConsentStore(defaults: defaults)
        store.leave(with: ConsentChoice(answers: allThree, offers: true))
        SharingNoticeMarker(defaults: defaults).forget()
        XCTAssertFalse(store.hasLeftScreen)
        XCTAssertNil(store.pending)
    }

    // MARK: - Where the screen shows

    func testTheScreenComesBeforeSignInOnlyWithTheSwitchOnAndOnlyOnce() {
        XCTAssertTrue(ConsentFlowRules.showsBeforeSignIn(previewSwitch: on, hasLeftScreen: false, awaitsDeletion: false))
        XCTAssertFalse(ConsentFlowRules.showsBeforeSignIn(previewSwitch: off, hasLeftScreen: false, awaitsDeletion: false), "switch off: as before")
        XCTAssertFalse(ConsentFlowRules.showsBeforeSignIn(previewSwitch: on, hasLeftScreen: true, awaitsDeletion: false))
        XCTAssertFalse(ConsentFlowRules.showsBeforeSignIn(previewSwitch: on, hasLeftScreen: false, awaitsDeletion: true), "a sign-in that only finishes a deletion")
    }

    private func step(
        preview: LawyerPreviewConsent? = nil,
        profile: Bool,
        answered: Bool = false,
        pending: ConsentChoice? = nil,
        server: ServerProfileAnswer = .missing,
        serverSwitch: AgreementsSyncState.ServerSwitch = .unknown,
        waited: Bool = false
    ) -> ConsentStep? {
        ConsentFlowRules.step(
            previewSwitch: preview ?? on,
            hasLocalProfile: profile,
            hasAnsweredScreen: answered,
            pending: pending,
            server: server,
            serverSwitch: serverSwitch,
            waitedLongEnough: waited
        )
    }

    func testWithTheSwitchOffTheFlowIsAsBefore() {
        for profile in [false, true] {
            for pending in [nil, ConsentChoice(answers: allThree, offers: true)] {
                XCTAssertNil(step(preview: off, profile: profile, pending: pending))
            }
        }
    }

    func testANewAccountIsAskedOrMadeFromWhatWasChosenBeforeSignIn() {
        XCTAssertEqual(step(profile: false), .ask(createsProfile: true))
        XCTAssertEqual(step(profile: false, server: .unreachable), .ask(createsProfile: true))
        let chosen = ConsentChoice(answers: .none, offers: false)
        XCTAssertEqual(step(profile: false, pending: chosen), .createProfile(chosen))
        // The server has a profile (the pull stores it) or has not answered yet: onboarding's own decision waits.
        XCTAssertNil(step(profile: false, server: .found))
        XCTAssertNil(step(profile: false, server: .notYet))
        XCTAssertEqual(step(profile: false, server: .notYet, waited: true), .ask(createsProfile: true))
    }

    func testAPersonWithAProfileAndNoAnswerSeesTheScreenOnce() {
        XCTAssertEqual(step(profile: true, serverSwitch: .on), .ask(createsProfile: false))
        XCTAssertEqual(step(profile: true, serverSwitch: .unknown), .checking, "the server's switch is not known yet")
        XCTAssertEqual(step(profile: true, serverSwitch: .unknown, waited: true), .ask(createsProfile: false))
        XCTAssertNil(step(profile: true, answered: true, serverSwitch: .on), "once answered, never again")
        // ADR 0126: a person signed in before the screen existed is asked too, also with the server's switch off (prod).
        XCTAssertEqual(step(profile: true, serverSwitch: .off), .ask(createsProfile: false), "the server's off keeps nobody from the screen")
        let chosen = ConsentChoice(answers: allThree, offers: false)
        XCTAssertEqual(step(profile: true, pending: chosen, serverSwitch: .unknown), .apply(chosen))
    }

    // MARK: - The gate puts the choice on the profile

    func testAskingStoresTheAnswersAsNosAndLeavesLocalOnlyModeOn() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        let pending = try pendingStore()
        let gate = try gate(store: store, pending: pending)
        XCTAssertEqual(gate.consentStep(server: .missing), .ask(createsProfile: true))

        let model = ConsentScreenModel()
        gate.commit(model.choice)

        let profile = try XCTUnwrap(try store.profile())
        XCTAssertFalse(profile.contributeToAggregates)
        XCTAssertFalse(profile.isContributingShelfStatistics)
        XCTAssertFalse(profile.isContributingRoasterTalks)
        XCTAssertFalse(profile.isReceivingOffers)
        XCTAssertEqual(profile.agreementsVersion, ConsentTextVersion.current)
        XCTAssertTrue(profile.hasAnsweredConsentScreen, "a no with a version is an answer")
        XCTAssertEqual(store.sharingMode(), .localOnly)
        XCTAssertEqual(try store.outboxOperations().filter { $0.resourceRaw == OutboxResource.profile.rawValue }.count, 1, "one profile write is queued")
        XCTAssertNil(gate.consentStep(server: .missing), "answered: the screen does not come back")
        XCTAssertTrue(pending.hasLeftScreen)
    }

    func testAllThreeBoxesGiveCommunityMode() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        let gate = try gate(store: store, pending: try pendingStore())
        let model = ConsentScreenModel()
        for box in ConsentBox.allCases {
            model.toggle(box)
        }
        model.offers = true
        gate.commit(model.choice)
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertTrue(profile.isContributingShelfStatistics)
        XCTAssertTrue(profile.isContributingRoasterTalks)
        XCTAssertTrue(profile.isReceivingOffers)
        XCTAssertEqual(store.sharingMode(), .community)
    }

    func testTheProfileWriteCarriesTheChoiceMadeBeforeSignIn() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        let pending = try pendingStore()
        let chosen = ConsentChoice(answers: SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true), offers: true)
        pending.leave(with: chosen)
        let gate = try gate(store: store, pending: pending)

        XCTAssertEqual(gate.consentStep(server: .missing), .createProfile(chosen))
        gate.commit(chosen)

        let profile = try XCTUnwrap(try store.profile())
        let body = try profile.apiProfile(carryingAnswers: store.shared.agreements.carriesAnswers)
        XCTAssertEqual(body.consent.contributeToAggregates, true)
        XCTAssertEqual(body.consent.contributeShelfStatistics, false)
        XCTAssertEqual(body.consent.contributeRoasterTalks, true)
        XCTAssertEqual(body.consent.offers, true)
        XCTAssertEqual(body.consent.agreementsVersion, ConsentTextVersion.current)
        XCTAssertNil(pending.pending, "the choice is no longer waiting")
        XCTAssertEqual(store.sharingMode(), .localOnly, "two of three")
    }

    func testAnExistingProfileWithoutAnAnswerTakesTheChoiceInOneSave() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        let pending = try pendingStore()
        let gate = try gate(store: store, pending: pending)
        XCTAssertEqual(gate.consentStep(server: .found), .checking, "the server's switch is not known yet")
        store.shared.agreements.learn(from: API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false), agreements: API.Agreements()), isRead: true)
        XCTAssertEqual(gate.consentStep(server: .found), .ask(createsProfile: false))

        gate.commit(ConsentChoice(answers: allThree, offers: false))

        let profile = try XCTUnwrap(try store.profile())
        XCTAssertTrue(profile.contributeToAggregates)
        XCTAssertEqual(store.sharingMode(), .community)
        XCTAssertEqual(profile.syncState, .pendingUpdate)
        XCTAssertNil(gate.consentStep(server: .found))
    }

    func testAProfileThatAnsweredDropsTheChoiceKeptBeforeSignIn() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        try store.setSharingAnswers(.none, version: 1)
        let pending = try pendingStore()
        pending.leave(with: ConsentChoice(answers: allThree, offers: true))
        let gate = try gate(store: store, pending: pending)
        XCTAssertNil(gate.consentStep(server: .found), "the server's answers win")
        XCTAssertNil(pending.pending)
        XCTAssertFalse(try XCTUnwrap(try store.profile()).contributeToAggregates, "nothing was put on it")
    }

    // MARK: - Answers from before the screen

    /// A synced profile with a yes to the community numbers and to the shelf statistics, and no text version.
    private func storeWithOldAnswers(previewSwitch: LawyerPreviewConsent) throws -> AccountStore {
        let store = try AccountStore.inMemory(previewSwitch: previewSwitch)
        try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: true)))
        let profile = try XCTUnwrap(try store.profile())
        profile.contributeShelfStatistics = true
        try store.context.save()
        return store
    }

    private func learnServerSwitch(on isOn: Bool, in store: AccountStore) {
        let answer = API.Profile(
            locale: .en,
            consent: API.Consent(contributeToAggregates: true),
            agreements: isOn ? API.Agreements() : nil
        )
        store.shared.agreements.learn(from: answer, isRead: true)
    }

    func testOldAnswersDoNotCountAsAnAnswerToTheScreenAndUploadsStayHeld() throws {
        let store = try storeWithOldAnswers(previewSwitch: on)
        let gate = try gate(store: store, pending: try pendingStore())
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertFalse(profile.hasAnsweredConsentScreen)
        XCTAssertEqual(store.outboxGate(), .profileOnly, "nothing goes before the server's switch is known")
        XCTAssertEqual(gate.consentStep(server: .found), .checking)

        learnServerSwitch(on: true, in: store)
        XCTAssertEqual(gate.consentStep(server: .found), .ask(createsProfile: false))
        XCTAssertEqual(store.outboxGate(), .profileOnly, "nothing but the profile until the screen is answered")

        gate.commit(ConsentChoice(answers: allThree, offers: false))
        XCTAssertNil(gate.consentStep(server: .found), "once")
        XCTAssertEqual(store.outboxGate(), .profileFirst)
    }

    func testOldAnswersWithTheServerSwitchOffAreAskedAndStillHoldUploads() throws {
        let store = try storeWithOldAnswers(previewSwitch: on)
        let gate = try gate(store: store, pending: try pendingStore())
        learnServerSwitch(on: false, in: store)
        XCTAssertEqual(gate.consentStep(server: .found), .ask(createsProfile: false), "ADR 0126: the server's off keeps nobody from the screen")
        XCTAssertEqual(store.outboxGate(), .profileOnly, "a server off never releases what an answer holds")
    }

    /// An existing install in a store build (ADR 0126): signed in before the screen, a profile with no answer at all.
    /// Whatever the server says about its switch, the screen is asked and nothing but the profile write goes before it.
    func testAStoreBuildAsksAPersonWithNoAnswerAndHoldsUploadsWhateverTheServerSays() throws {
        for serverOn in [false, true] {
            let store = try AccountStore.inMemory(previewSwitch: .builtIn)
            try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
            let gate = try gate(store: store, pending: try pendingStore())
            XCTAssertEqual(store.outboxGate(), .profileOnly, "before the first pull")
            XCTAssertEqual(gate.consentStep(server: .found), .checking, "a moment's wait for the first pull")
            learnServerSwitch(on: serverOn, in: store)
            XCTAssertEqual(gate.consentStep(server: .found), .ask(createsProfile: false), "server \(serverOn)")
            XCTAssertEqual(store.outboxGate(), .profileOnly, "server \(serverOn)")
            XCTAssertEqual(store.sharingMode(), .localOnly, "server \(serverOn)")
            gate.commit(ConsentChoice(answers: allThree, offers: false))
            XCTAssertNil(gate.consentStep(server: .found))
            XCTAssertEqual(store.outboxGate(), .profileFirst, "server \(serverOn): the three answers open it")
        }
    }

    func testTheChoiceMadeBeforeSignInReplacesOldAnswers() throws {
        let store = try storeWithOldAnswers(previewSwitch: on)
        let pending = try pendingStore()
        let chosen = ConsentChoice(answers: .none, offers: false)
        pending.leave(with: chosen)
        let gate = try gate(store: store, pending: pending)
        XCTAssertEqual(gate.consentStep(server: .found), .apply(chosen))
        XCTAssertEqual(pending.pending, chosen, "still waiting")
        gate.commit(chosen)
        XCTAssertFalse(try XCTUnwrap(try store.profile()).contributeToAggregates)
        XCTAssertNil(pending.pending)
    }

    func testOldAnswersWithTheBuildSwitchOffChangeNothing() throws {
        let store = try storeWithOldAnswers(previewSwitch: off)
        let gate = try gate(store: store, pending: try pendingStore())
        XCTAssertNil(gate.consentStep(server: .found))
        XCTAssertEqual(store.outboxGate(), .asBefore)
    }

    // MARK: - The older shelf statistics sheet

    private func shelfChoice(store: AccountStore) throws -> ShelfStatisticsChoiceModel {
        let name = "ConsentScreensTests-choice-\(UUID().uuidString)"
        suites.append(name)
        let marker = ShelfStatisticsChoiceMarker(defaults: try XCTUnwrap(UserDefaults(suiteName: name)))
        let model = ShelfStatisticsChoiceModel(store: store, marker: marker, isBuildOn: true)
        model.refresh()
        return model
    }

    func testTheShelfStatisticsSheetStaysAwayWhileTheScreenCoversIt() throws {
        let store = try storeWithOldAnswers(previewSwitch: on)
        XCTAssertFalse(try shelfChoice(store: store).isShowing, "the server's switch is not known yet")
        learnServerSwitch(on: true, in: store)
        XCTAssertFalse(try shelfChoice(store: store).isShowing)
        try store.setSharingAnswers(.none, version: ConsentTextVersion.current)
        learnServerSwitch(on: false, in: store)
        XCTAssertFalse(try shelfChoice(store: store).isShowing, "answered on the screen")
    }

    func testTheShelfStatisticsSheetIsAsBeforeOnlyWithTheBuildSwitchOff() throws {
        XCTAssertTrue(try shelfChoice(store: try storeWithOldAnswers(previewSwitch: off)).isShowing)
        // ADR 0126: the server's off no longer brings the older sheet back; the consent screen asks instead.
        let serverOff = try storeWithOldAnswers(previewSwitch: on)
        learnServerSwitch(on: false, in: serverOff)
        XCTAssertFalse(try shelfChoice(store: serverOff).isShowing)
    }

    func testWithTheSwitchOffTheGateHasNoConsentStep() throws {
        let store = try AccountStore.inMemory(previewSwitch: off)
        let gate = try gate(store: store, pending: try pendingStore())
        XCTAssertNil(gate.consentStep(server: .missing))
        XCTAssertNil(gate.consentStep(server: .unreachable))
    }

    func testAnOutOfRangeVersionStoresNothing() throws {
        let store = try AccountStore.inMemory(previewSwitch: on)
        XCTAssertThrowsError(try store.setProfile(
            OnboardingRules.profile(agreed: false, preferredLanguages: ["en"]),
            answering: ConsentChoice(answers: .none, offers: false, version: 0)
        ))
        XCTAssertNil(try store.profile())
    }

    // MARK: - The texts

    private func texts(_ language: String) throws -> Bundle {
        let app = Bundle(for: AppBundleToken.self)
        let path = try XCTUnwrap(app.path(forResource: language, ofType: "lproj"), "no \(language) strings in the app")
        return try XCTUnwrap(Bundle(path: path))
    }

    func testTheNumberInTheTextIsTheMinimumOfRaters() throws {
        let number = CommunityState.minimumRaters
        let english = try texts("en").localizedString(forKey: "consent.line.who.body", value: nil, table: nil)
        let german = try texts("de").localizedString(forKey: "consent.line.who.body", value: nil, table: nil)
        XCTAssertTrue(english.contains("at least \(number) different people"), english)
        XCTAssertTrue(german.contains("mindestens \(number) verschiedene Personen"), german)
    }

    func testEveryTextOfTheScreenHasEnglishAndGermanAndNoneSaysOperator() throws {
        let keys = [
            "consent.title", "consent.mission", "consent.line.add.title", "consent.line.add.body", "consent.line.shelf.title",
            "consent.line.shelf.body", "consent.line.who.title", "consent.line.who.body", "consent.line.use.title",
            "consent.line.use.body", "consent.line.change.title", "consent.line.change.body", "consent.box.community",
            "consent.box.shelf", "consent.box.roasters", "consent.note.all_three", "consent.button.continue",
            "consent.offers.switch", "consent.offers.note", "consent.localonly.note", "consent.localonly.action",
            "consent.box.ticked", "consent.box.not_ticked", "consent.box.hint", "consent.save_failed", "consent.localonly.hint",
        ]
        let english = try texts("en")
        let german = try texts("de")
        for key in keys {
            let en = english.localizedString(forKey: key, value: "MISSING", table: nil)
            let de = german.localizedString(forKey: key, value: "MISSING", table: nil)
            XCTAssertNotEqual(en, "MISSING", key)
            XCTAssertNotEqual(de, "MISSING", key)
            XCTAssertNotEqual(en, de, "\(key) is translated")
            for text in [en, de] {
                XCTAssertNil(text.range(of: "operator", options: .caseInsensitive), key)
                XCTAssertNil(text.range(of: "Betreiber"), key)
            }
        }
    }

    func testTheGermanTextsUseDuNotSie() throws {
        let german = try texts("de")
        for key in ["consent.mission", "consent.line.change.body", "consent.box.community", "consent.offers.note", "consent.localonly.note"] {
            let text = german.localizedString(forKey: key, value: nil, table: nil)
            XCTAssertNil(text.range(of: " Sie ") ?? text.range(of: "Ihre"), "\(key) uses du")
        }
        XCTAssertEqual(german.localizedString(forKey: "consent.title", value: nil, table: nil), "Kaffee wird gemeinsam besser")
    }
}
