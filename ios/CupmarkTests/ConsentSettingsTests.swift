import XCTest
@testable import Cupmark

/// The sharing group of Settings, the Deals row, the offer label, the AI usage terms and the four coach features under the
/// lawyer preview's build switch (ADR 0112, 0113, 0114). With the switch off every one of them behaves as before.
@MainActor
final class ConsentSettingsTests: XCTestCase {
    private let on = LawyerPreviewConsent(isOn: true)
    private let off = LawyerPreviewConsent(isOn: false)

    override func tearDown() async throws {
        CoachAvailability.shared.set(false)
    }

    private func store(_ preview: LawyerPreviewConsent, withProfile: Bool = true) throws -> AccountStore {
        let store = try AccountStore.inMemory(previewSwitch: preview)
        if withProfile {
            try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
        }
        return store
    }

    private func profile(_ store: AccountStore) throws -> StoredProfile {
        try XCTUnwrap(try store.profile())
    }

    /// What the person's own answers queued: nothing before an answer, the profile write after one.
    private func queued(_ store: AccountStore) throws -> Int {
        try store.outboxOperations().count
    }

    /// The profile as the server last wrote it: nothing queued, marked synced.
    private func settle(_ store: AccountStore) throws {
        try store.writeAndSave {
            let profile = try XCTUnwrap(try store.profile())
            try store.removeOutboxOperations(for: profile.localID)
            profile.syncState = .synced
        }
    }

    /// Sets what an older build or another phone left on the profile, without queuing a write.
    private func leave(_ store: AccountStore, _ change: @escaping (StoredProfile) -> Void) throws {
        try store.writeAndSave {
            change(try XCTUnwrap(try store.profile()))
        }
    }

    // MARK: - The sharing switches

    func testEachSwitchIsOffAtFirstAndTurningOnOnlyAsksUntilConfirmed() throws {
        for item in SharingSwitch.allCases {
            let store = try store(on)
            let model = SharingAnswersModel(store: store)
            XCTAssertFalse(model.isOn(item), "\(item) is off at first")
            model.request(item, on: true)
            XCTAssertEqual(model.pending, item, "\(item) asks first")
            XCTAssertFalse(model.isOn(item), "nothing is stored before the confirm")
            XCTAssertEqual(try queued(store), 0, "nothing is queued before the confirm")
            XCTAssertNil(try profile(store).agreementsVersion)
        }
    }

    func testConfirmStoresTheAnswerWithTheTextVersionAndQueuesTheProfileWrite() throws {
        for item in SharingSwitch.allCases {
            let store = try store(on)
            let model = SharingAnswersModel(store: store)
            model.request(item, on: true)
            model.confirmPending()
            XCTAssertNil(model.pending)
            XCTAssertTrue(model.isOn(item), "\(item) is on")
            XCTAssertFalse(model.saveFailed)
            let stored = try profile(store)
            XCTAssertEqual(stored.agreementsVersion, ConsentTextVersion.current)
            XCTAssertEqual(try queued(store), 1, "the profile write is queued")
            // Only this answer is on: no other switch moved.
            for other in SharingSwitch.allCases where other != item {
                XCTAssertFalse(model.isOn(other), "\(other) did not move")
            }
        }
    }

    func testCancelLeavesTheAnswerAsItWas() throws {
        for item in SharingSwitch.allCases {
            let store = try store(on)
            let model = SharingAnswersModel(store: store)
            model.request(item, on: true)
            model.cancelPending()
            XCTAssertNil(model.pending)
            XCTAssertFalse(model.isOn(item))
            XCTAssertEqual(try queued(store), 0)
            XCTAssertNil(try profile(store).agreementsVersion)
        }
    }

    func testTurningOffAppliesAtOnceWithNoSheet() throws {
        for item in SharingSwitch.allCases {
            let store = try store(on)
            let model = SharingAnswersModel(store: store)
            model.request(item, on: true)
            model.confirmPending()
            try settle(store)
            model.request(item, on: false)
            XCTAssertNil(model.pending, "no sheet to turn off")
            XCTAssertFalse(model.isOn(item), "\(item) is off")
            XCTAssertEqual(try queued(store), 1, "the write is queued")
            XCTAssertNotEqual(try profile(store).syncState, .synced)
        }
    }

    func testTheSameValueAgainWritesNothing() throws {
        let store = try store(on)
        let model = SharingAnswersModel(store: store)
        model.request(.shelf, on: false)
        XCTAssertNil(model.pending)
        XCTAssertEqual(try queued(store), 0)
    }

    func testDroppingBelowThreeAnswersMakesTheAppLocalOnlyAtOnce() throws {
        let store = try store(on)
        let model = SharingAnswersModel(store: store)
        for item in [SharingSwitch.community, .shelf, .roasters] {
            model.request(item, on: true)
            model.confirmPending()
        }
        XCTAssertFalse(model.isLocalOnly)
        XCTAssertEqual(store.sharingMode(), .community)
        model.request(.roasters, on: false)
        XCTAssertTrue(model.isLocalOnly)
        XCTAssertEqual(store.sharingMode(), .localOnly, "the community screens follow at once")
        model.request(.roasters, on: true)
        model.confirmPending()
        XCTAssertEqual(store.sharingMode(), .community)
    }

    func testTheOffersSwitchIsNotOneOfTheThreeAnswers() throws {
        let store = try store(on)
        let model = SharingAnswersModel(store: store)
        model.request(.offers, on: true)
        model.confirmPending()
        XCTAssertTrue(model.offers)
        XCTAssertEqual(model.answers, SharingAnswers.none)
        XCTAssertEqual(store.sharingMode(), .localOnly, "offers never open the community")
        XCTAssertTrue(try profile(store).isReceivingOffers)
    }

    func testAChangeTheStoreCannotSaveSnapsTheSwitchBackAndSaysSo() throws {
        let store = try store(on, withProfile: false)
        let model = SharingAnswersModel(store: store)
        model.request(.community, on: true)
        model.confirmPending()
        XCTAssertTrue(model.saveFailed)
        XCTAssertFalse(model.isOn(.community), "the switch is back where it was")
        // The next change clears the note.
        model.request(.shelf, on: true)
        XCTAssertFalse(model.saveFailed)
    }

    func testAChangeFromAnotherDeviceShowsAfterReload() throws {
        let store = try store(on)
        let model = SharingAnswersModel(store: store)
        try store.setSharingAnswers(SharingAnswers(communityNumbers: true, shelfStatistics: false, roasterTalks: true), version: 1)
        model.reload()
        XCTAssertTrue(model.isOn(.community))
        XCTAssertFalse(model.isOn(.shelf))
        XCTAssertTrue(model.isOn(.roasters))
    }

    // MARK: - The layout

    func testWithTheSwitchOnTheSharingGroupStandsOnceAndTheOldRowsAreGone() {
        let rows = SettingsLayout.rows(in: .privacy, previewSwitch: on)
        XCTAssertEqual(rows.filter { $0 == .consent }.count, 1, "the sharing group stands once")
        XCTAssertFalse(rows.contains(.shelfStatistics), "the shelf statistics switch is replaced")
        XCTAssertEqual(rows.firstIndex(of: .coachReview), rows.firstIndex(of: .coach).map { $0 + 1 })
        XCTAssertEqual(Set(rows), [.consent, .coach, .coachReview, .notes, .signOut, .deleteAccount])
        for group in SettingsLayout.groups where group != .privacy {
            XCTAssertEqual(SettingsLayout.rows(in: group, previewSwitch: on), SettingsLayout.rows(in: group))
        }
    }

    func testWithTheSwitchOffTheRowsAreAsBefore() {
        for group in SettingsLayout.groups {
            XCTAssertEqual(SettingsLayout.rows(in: group, previewSwitch: off), SettingsLayout.rows(in: group))
        }
        XCTAssertEqual(SettingsLayout.rows(in: .privacy), [.consent, .shelfStatistics, .coach, .coachReview, .notes, .signOut, .deleteAccount])
    }

    // MARK: - The Deals row and the label

    func testATapOnTheDealsRowTurnsOffersOnWithTheSameAnswerAndVersionAsOnboarding() throws {
        let tapped = try store(on)
        XCTAssertTrue(try tapped.turnOffersOnFromDealsRow())
        let onboarded = try store(on)
        try onboarded.setConsentChoice(ConsentChoice(answers: .none, offers: true))
        XCTAssertTrue(try profile(tapped).isReceivingOffers)
        XCTAssertEqual(try profile(tapped).agreementsVersion, try profile(onboarded).agreementsVersion)
        XCTAssertEqual(try profile(tapped).agreementsVersion, ConsentTextVersion.current)
        XCTAssertEqual(try queued(tapped), 1, "the profile write is queued")
        XCTAssertEqual(OffersState(try profile(tapped), previewSwitch: on), .on)
        // The Settings switch shows the new state.
        XCTAssertTrue(SharingAnswersModel(store: tapped).offers)
    }

    func testADealsTapAgainWritesNothingNewAndWithTheSwitchOffChangesNothing() throws {
        let store = try store(on)
        try store.turnOffersOnFromDealsRow()
        try settle(store)
        try store.turnOffersOnFromDealsRow()
        XCTAssertEqual(try queued(store), 0, "an answer that is yes already writes nothing")
        let plain = try self.store(off)
        XCTAssertTrue(try plain.turnOffersOnFromDealsRow())
        XCTAssertFalse(try profile(plain).isReceivingOffers, "with the switch off the row changes no answer")
        XCTAssertNil(try profile(plain).agreementsVersion)
        XCTAssertEqual(try queued(plain), 0)
    }

    func testNoOfferCardOfAnyKindShowsWhileOffersAreOffAndAllShowWhenOnOrAsBefore() {
        for kind in OfferCardKind.allCases {
            XCTAssertFalse(kind.isShown(in: OffersState(offers: false, previewSwitch: on)), "\(kind) hidden with offers off")
            XCTAssertTrue(kind.isShown(in: OffersState(offers: true, previewSwitch: on)), "\(kind) shown with offers on")
            XCTAssertTrue(kind.isShown(in: OffersState(offers: false, previewSwitch: off)), "\(kind) as before with the switch off")
        }
    }

    func testEveryOfferCardKindHasTheWerbungLabelInBothLanguages() throws {
        let app = Bundle(for: AppBundleToken.self)
        XCTAssertFalse(OfferCardKind.allCases.isEmpty)
        for language in ["en", "de"] {
            let bundle = try XCTUnwrap(app.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)))
            for kind in OfferCardKind.allCases {
                XCTAssertEqual(bundle.localizedString(forKey: kind.labelKey, value: nil, table: nil), "Werbung", "\(kind) \(language)")
            }
        }
    }

    // MARK: - The AI terms rule

    func testTheRuleNeedsTheCurrentVersionOnlyWhileTheSwitchIsOn() throws {
        // A profile of its own, outside any store, so the test can set every state.
        let stored = StoredProfile(localeID: "en", contributeToAggregates: false)
        stored.aiCoach = true
        XCTAssertTrue(AITermsRule.isGiven(stored, previewSwitch: off), "as before: a plain yes")
        XCTAssertFalse(AITermsRule.isGiven(stored, previewSwitch: on), "a yes with no version asks the terms once")
        stored.aiTermsVersion = AITermsVersion.current
        XCTAssertTrue(AITermsRule.isGiven(stored, previewSwitch: on))
        stored.aiTermsVersion = AITermsVersion.current - 1
        XCTAssertFalse(AITermsRule.isGiven(stored, previewSwitch: on), "an older version asks again")
        stored.aiTermsVersion = AITermsVersion.current + 1
        XCTAssertTrue(AITermsRule.isGiven(stored, previewSwitch: on))
        stored.aiCoach = false
        XCTAssertFalse(AITermsRule.isGiven(stored, previewSwitch: on))
        XCTAssertFalse(AITermsRule.isGiven(nil, previewSwitch: on))
        XCTAssertFalse(AITermsRule.isGiven(nil, previewSwitch: off))
    }

    func testAgreeingStoresTheAnswerAndTheVersionAndWithdrawingKeepsTheVersion() throws {
        let store = try store(on)
        XCTAssertFalse(store.isAICoachAgreed())
        XCTAssertTrue(try store.giveAICoachAnswer())
        XCTAssertTrue(try profile(store).isUsingAICoach)
        XCTAssertEqual(try profile(store).aiTermsVersion, AITermsVersion.current)
        XCTAssertEqual(try queued(store), 1)
        XCTAssertTrue(store.isAICoachAgreed())
        XCTAssertTrue(try store.withdrawAICoachAnswer())
        XCTAssertFalse(try profile(store).isUsingAICoach, "withdrawing is at once")
        XCTAssertEqual(try profile(store).aiTermsVersion, AITermsVersion.current)
        XCTAssertFalse(store.isAICoachAgreed())
    }

    func testWithTheSwitchOffAgreeingIsTheOldConsentAndStoresNoVersion() throws {
        let store = try store(off)
        XCTAssertTrue(try store.giveAICoachAnswer())
        XCTAssertTrue(try profile(store).isUsingAICoach)
        XCTAssertNil(try profile(store).aiTermsVersion)
        XCTAssertTrue(store.isAICoachAgreed())
        XCTAssertTrue(try store.withdrawAICoachAnswer())
        XCTAssertFalse(store.isAICoachAgreed())
    }

    func testTheSettingsModelFollowsTheTermsAndKeepsTheServersDate() throws {
        let store = try store(on)
        let model = CoachSettingsModel(store: store)
        XCTAssertTrue(model.usesTerms)
        XCTAssertTrue(model.showsCoachRow, "the row stands for everyone while the preview is on")
        XCTAssertFalse(model.isCoachOn)
        XCTAssertNil(model.termsAnsweredAt)
        model.setCoach(true)
        XCTAssertTrue(model.isCoachOn)
        XCTAssertEqual(try profile(store).aiTermsVersion, AITermsVersion.current)
        let date = Date(timeIntervalSince1970: 1_800_000_000)
        try leave(store) { $0.aiTermsAt = date }
        model.reload()
        XCTAssertEqual(model.termsAnsweredAt, date)
        model.setCoach(false)
        XCTAssertFalse(model.isCoachOn)
        XCTAssertNil(model.termsAnsweredAt, "no date shows for an answer that was withdrawn")
        XCTAssertFalse(try profile(store).isUsingAICoach)
    }

    func testTheSettingsModelWithTheSwitchOffIsTheOldRow() throws {
        let model = CoachSettingsModel(store: try store(off))
        XCTAssertFalse(model.usesTerms)
        XCTAssertFalse(model.showsCoachRow, "no paid access, nothing agreed: no row, as before")
        model.setCoach(true)
        XCTAssertTrue(model.isCoachOn)
        XCTAssertNil(model.termsAnsweredAt)
    }

    // MARK: - Explain this and the shop ranking (the card)

    private func dialInRequest() throws -> API.CoachExplanationRequest {
        API.CoachExplanationRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            parameters: try StoreFixtures.parameters(),
            intensities: [API.CoachIntensityReading(dimension: .acidity, direction: .tooHigh)],
            changeIds: [.grindFiner]
        )
    }

    private func card(_ service: FakeCoachService, store: AccountStore) async throws -> CoachCardModel {
        let model = CoachCardModel(service: service, store: store, request: try dialInRequest(), pause: { _ in })
        await model.loadStatus(hasPaidAccess: true)
        return model
    }

    func testWithoutTheAnswerATapShowsTheTermsAndNothingIsSent() async throws {
        let service = FakeCoachService()
        let store = try store(on)
        let model = try await card(service, store: store)
        XCTAssertTrue(model.usesTermsSheet)
        model.explainTapped()
        XCTAssertEqual(model.phase, .consent, "the terms sheet comes first")
        XCTAssertTrue(service.requests.isEmpty)
        model.decline()
        XCTAssertEqual(model.phase, .idle)
        XCTAssertTrue(model.hasDeclinedTerms, "the short note and the description show")
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(service.requests.isEmpty, "Not now sends nothing")
        XCTAssertFalse(try profile(store).isUsingAICoach, "and stores nothing")
        // The sheet does not come back by itself; the next tap on the button asks again and clears the note.
        model.explainTapped()
        XCTAssertEqual(model.phase, .consent)
        XCTAssertFalse(model.hasDeclinedTerms)
    }

    func testAnOlderVersionOfTheTermsAsksAgainWithoutASend() async throws {
        let service = FakeCoachService()
        let store = try store(on)
        // A yes from before the terms existed has no version.
        try leave(store) { $0.aiCoach = true }
        let model = try await card(service, store: store)
        model.explainTapped()
        XCTAssertEqual(model.phase, .consent, "a yes with no or an older version asks the terms again")
        XCTAssertTrue(service.requests.isEmpty)
    }

    func testAgreeingOnTheTermsStoresTheAnswerAndThenAsksOnce() async throws {
        let outcome = CoachOutcome.explanation(API.CoachExplanation(
            topic: .preparation, changeIds: [.grindFiner], text: "Grind a little finer.", language: .en,
            creditsLeftThisMonth: 41, creditsAllowanceThisMonth: 150
        ))
        let service = FakeCoachService(outcomes: [.success(outcome)])
        let store = try store(on)
        let model = try await card(service, store: store)
        model.explainTapped()
        model.agree()
        XCTAssertEqual(try profile(store).aiTermsVersion, AITermsVersion.current)
        XCTAssertTrue(try profile(store).isUsingAICoach)
        for _ in 0..<300 where model.phase == .loading || model.phase == .consent {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(service.requests.count, 1)
    }

    func testWithTheAnswerTheCardAsksAtOnceAsToday() async throws {
        let service = FakeCoachService()
        let store = try store(on)
        try store.giveAICoachAnswer()
        let model = try await card(service, store: store)
        model.explainTapped()
        XCTAssertNotEqual(model.phase, .consent)
        for _ in 0..<300 where service.requests.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(service.requests.count, 1)
    }

    func testTheShopRankingCardFollowsTheSameRule() async throws {
        let service = FakeCoachService()
        let store = try store(on)
        let shop = API.CoachShopRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            candidates: [],
            taste: API.CoachShopTaste(ratedBrews: 3, wellRatedBrews: 1)
        )
        let model = CoachCardModel(service: service, store: store, request: nil, shopRequest: shop, pause: { _ in })
        await model.loadStatus(hasPaidAccess: true)
        model.explainTapped()
        XCTAssertEqual(model.phase, .consent)
        XCTAssertTrue(service.shopRequests.isEmpty)
    }

    func testWithTheSwitchOffTheCardUsesTheOlderConsentSheetAsBefore() async throws {
        let service = FakeCoachService()
        let store = try store(off)
        let model = try await card(service, store: store)
        XCTAssertFalse(model.usesTermsSheet)
        model.explainTapped()
        XCTAssertEqual(model.phase, .consent)
        model.decline()
        XCTAssertFalse(model.hasDeclinedTerms, "no new note with the switch off")
        model.explainTapped()
        model.agree()
        XCTAssertNil(try profile(store).aiTermsVersion, "the older consent stores no version")
    }

    // MARK: - Help me brew (the steps and the typed question)

    private func guide(_ service: FakeBrewStepService, store: AccountStore) throws -> BrewGuideModel {
        let method = try XCTUnwrap(Vocabulary.Method(rawValue: "espresso"))
        return BrewGuideModel(
            content: try XCTUnwrap(TutorialContent(methodID: "espresso")),
            method: method,
            language: .en,
            parameters: API.BrewParameters(method: method, doseDg: 180, waterG: 360, waterTemperature: .celsius(93), brewTimeS: 28, grindNormalised: 4.5),
            vocabularyVersion: Vocabulary.version,
            availability: .available(creditsLeft: 42, allowance: 150),
            service: service,
            gate: .stored(in: store),
            sleep: { _ in }
        )
    }

    func testWithoutTheAnswerHelpMeBrewSendsNothingAndShowsNoQuestionField() async throws {
        let service = FakeBrewStepService()
        let store = try store(on)
        let model = try guide(service, store: store)
        XCTAssertTrue(model.usesTermsSheet)
        model.start()
        XCTAssertTrue(model.isShowingConsent, "the terms sheet comes first")
        XCTAssertFalse(model.offersQuestion, "no question field before the answer")
        XCTAssertFalse(model.askQuestion("How fine?"), "a question is never sent without the answer")
        model.next()
        model.next()
        model.decline()
        XCTAssertTrue(model.hasDeclinedTerms)
        XCTAssertFalse(model.offersQuestion)
        XCTAssertFalse(model.askQuestion("How fine?"))
        XCTAssertNil(model.currentDisplay.coachText)
        XCTAssertTrue(model.currentDisplay.showsFixedText, "the plain step text stays")
        model.next()
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertTrue(service.requests.isEmpty, "nothing was sent")
        XCTAssertEqual(service.otherCalls, 0)
        XCTAssertFalse(try profile(store).isUsingAICoach)
    }

    func testAnOlderVersionStopsTheGuideAskingUntilTheTermsAreAgainAgreed() async throws {
        let service = FakeBrewStepService()
        let store = try store(on)
        try leave(store) { $0.aiCoach = true }
        let model = try guide(service, store: store)
        model.start()
        XCTAssertTrue(model.isShowingConsent, "a yes with no version asks the terms again")
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertTrue(service.requests.isEmpty)
    }

    func testWithTheAnswerTheGuideAsksTheStepAndTheQuestionFieldShows() async throws {
        let step = Result<CoachBrewOutcome, APIError>.success(.step(API.CoachBrewStep(
            topic: .preparation, text: "Warm the cup first.", brewSession: "01HZX0000000000000000000A",
            stepsLeft: 11, language: .en, creditsLeftThisMonth: 39, creditsAllowanceThisMonth: 150
        )))
        let service = FakeBrewStepService([step])
        let store = try store(on)
        try store.giveAICoachAnswer()
        let model = try guide(service, store: store)
        model.start()
        XCTAssertFalse(model.isShowingConsent)
        for _ in 0..<300 where service.requests.isEmpty {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(service.requests.count, 1)
        for _ in 0..<300 where !model.offersQuestion {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertTrue(model.offersQuestion)
        XCTAssertFalse(model.hasDeclinedTerms)
        model.stop()
    }

    func testAgreeingInTheGuideStoresTheTermsAnswer() async throws {
        let service = FakeBrewStepService()
        let store = try store(on)
        let model = try guide(service, store: store)
        model.start()
        await model.agree()
        XCTAssertEqual(try profile(store).aiTermsVersion, AITermsVersion.current)
        XCTAssertTrue(store.isAICoachAgreed())
        model.stop()
    }

    func testWithTheSwitchOffTheGuideIsAsBefore() async throws {
        let service = FakeBrewStepService()
        let store = try store(off)
        let model = try guide(service, store: store)
        XCTAssertFalse(model.usesTermsSheet)
        model.start()
        XCTAssertTrue(model.isShowingConsent)
        model.decline()
        XCTAssertFalse(model.hasDeclinedTerms, "no new note with the switch off")
        model.stop()
    }
}
