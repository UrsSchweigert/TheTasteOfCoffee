import XCTest
@testable import Cupmark

/// The three screens of the sharing rule (ADR 0102): which notice shows and when, onboarding's second screen, and the
/// Settings row. The decision logic is tested without a view.
@MainActor
final class SharingScreensTests: XCTestCase {
    private var suites: [String] = []

    override func tearDown() async throws {
        for name in suites {
            UserDefaults(suiteName: name)?.removePersistentDomain(forName: name)
        }
        suites = []
        // No super call: XCTest's own async tearDown does nothing, and calling it from the main actor would send
        // `self` off it, which Swift 6.1 rejects.
    }

    // MARK: - Fixtures

    private func marker() -> SharingNoticeMarker {
        let name = "SharingScreensTests-\(UUID().uuidString)"
        suites.append(name)
        return SharingNoticeMarker(defaults: UserDefaults(suiteName: name) ?? .standard)
    }

    private let subscribed = API.Sharing(countsInAggregates: true, optOutAvailable: true)
    private let notAvailable = API.Sharing(countsInAggregates: true, optOutAvailable: false)

    private func answer(_ sharing: API.Sharing?, state: API.EntitlementState = .free) -> API.Profile {
        API.Profile(
            locale: .en,
            consent: API.Consent(contributeToAggregates: false),
            entitlement: API.Entitlement(state: state),
            sharing: sharing
        )
    }

    /// A store that has learned `sharing` (nil: the server switch is off) under the build switch `isSwitchOn`.
    private func makeStore(isSwitchOn: Bool = true, learned sharing: API.Sharing? = nil, withProfile: Bool = true, contribute: Bool = false, optOut: Bool? = nil) throws -> AccountStore {
        let state = SharingSyncState(isSwitchOn: isSwitchOn)
        let store = try AccountStore.inMemory(sharing: state)
        if withProfile {
            try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: contribute)))
            if let optOut {
                try store.update(try XCTUnwrap(try store.profile())) { $0.isSharingOptedOut = optOut }
            }
        }
        state.learn(from: answer(sharing, state: sharing?.optOutAvailable == true ? .subscribed : .free))
        return store
    }

    // MARK: - The decision, which notice and when

    private func situation(
        build: Bool = true, server: Bool = true, lapse: Bool = false, profile: Bool = true, contribution: Bool = false, seen: Bool = false
    ) -> SharingNoticeRules.Situation {
        SharingNoticeRules.Situation(
            isBuildSwitchOn: build, isServerSwitchOn: server, isLapseDue: lapse,
            hasProfile: profile, storedContribution: contribution, hasSeenNotice: seen
        )
    }

    func testAPersonFromBeforeWithSharingOffGetsTheTesterNotice() {
        XCTAssertEqual(SharingNoticeRules.notice(for: situation()), .tester)
    }

    func testAPersonWhoHadAgreedSeesNothing() {
        XCTAssertNil(SharingNoticeRules.notice(for: situation(contribution: true)))
    }

    func testTheLapseTextWinsWhenBothApply() {
        XCTAssertEqual(SharingNoticeRules.notice(for: situation(lapse: true)), .lapse)
    }

    func testALapseShowsEvenAfterTheTesterNoticeWasSeen() {
        XCTAssertEqual(SharingNoticeRules.notice(for: situation(lapse: true, seen: true)), .lapse)
    }

    func testTheTesterNoticeComesOnce() {
        XCTAssertNil(SharingNoticeRules.notice(for: situation(seen: true)))
    }

    func testNothingShowsWithASwitchOff() {
        XCTAssertNil(SharingNoticeRules.notice(for: situation(build: false)))
        XCTAssertNil(SharingNoticeRules.notice(for: situation(server: false)))
        XCTAssertNil(SharingNoticeRules.notice(for: situation(build: false, server: false, lapse: true)))
        XCTAssertNil(SharingNoticeRules.notice(for: situation(server: false, lapse: true)))
    }

    func testNoProfileMeansNoTesterNotice() {
        XCTAssertNil(SharingNoticeRules.notice(for: situation(profile: false)))
    }

    // MARK: - The model

    func testTheModelShowsTheTesterNoticeAndRecordsIt() throws {
        let store = try makeStore(learned: subscribed)
        let seen = marker()
        let model = SharingNoticeModel(store: store, marker: seen)

        model.refresh()
        XCTAssertEqual(model.current, .tester)
        XCTAssertFalse(seen.hasSeen(SharingNotice.version, account: nil), "shown is not yet confirmed")

        model.confirm()
        XCTAssertNil(model.current)
        XCTAssertTrue(seen.hasSeen(SharingNotice.version, account: nil))

        model.refresh()
        XCTAssertNil(model.current, "it does not come back")
        store.shared.sharing.learn(from: answer(subscribed, state: .subscribed))
        model.refresh()
        XCTAssertNil(model.current, "also not after a new pull")
    }

    func testTwoNoticesAtOnceShowTheLapseTextAndOneConfirmEndsBoth() throws {
        let store = try makeStore(learned: notAvailable)
        store.shared.sharing.markLapse()
        let seen = marker()
        let model = SharingNoticeModel(store: store, marker: seen)

        model.refresh()
        XCTAssertEqual(model.current, .lapse)
        model.confirm()

        XCTAssertFalse(store.shared.sharing.isLapseNoticeDue)
        model.refresh()
        XCTAssertNil(model.current, "the tester text does not follow")
    }

    func testTheNoticeStaysWhileShownEvenIfTheStateChanges() throws {
        let store = try makeStore(learned: subscribed)
        let model = SharingNoticeModel(store: store, marker: marker())
        model.refresh()
        XCTAssertEqual(model.current, .tester)

        store.shared.sharing.markLapse()
        model.refresh()

        XCTAssertEqual(model.current, .tester, "the text on screen does not change under the reader")
    }

    func testAnOfflineLapseIsShownWhenThePullFinallyLearnsIt() throws {
        let store = try makeStore(learned: nil, optOut: true)
        let model = SharingNoticeModel(store: store, marker: marker())
        model.refresh()
        XCTAssertNil(model.current, "nothing is known offline")

        store.shared.sharing.learn(from: answer(notAvailable))
        store.shared.sharing.markLapse()
        model.refresh()

        XCTAssertEqual(model.current, .lapse)
    }

    func testAPersonFromBeforeOnAPhoneWhereAnotherPersonConfirmedStillGetsTheNotice() throws {
        let seen = marker()
        let anna = AccountID(subject: "anna-subject")
        let ben = AccountID(subject: "ben-subject")
        seen.markSeen(SharingNotice.version, account: anna)

        func store(for account: AccountID) throws -> AccountStore {
            let state = SharingSyncState(isSwitchOn: true)
            let store = try AccountStore.inMemory(sharing: state, accountID: account)
            try store.addSyncedProfile(API.Profile(locale: .en, consent: API.Consent(contributeToAggregates: false)))
            state.learn(from: answer(subscribed, state: .subscribed))
            return store
        }
        let annas = SharingNoticeModel(store: try store(for: anna), marker: seen)
        annas.refresh()
        XCTAssertNil(annas.current)
        let bens = SharingNoticeModel(store: try store(for: ben), marker: seen)
        bens.refresh()
        XCTAssertEqual(bens.current, .tester)
    }

    func testTheModelShowsNothingWithTheServerSwitchOffOrTheBuildSwitchOff() throws {
        let serverOff = try makeStore(learned: nil)
        let serverModel = SharingNoticeModel(store: serverOff, marker: marker())
        serverModel.refresh()
        XCTAssertNil(serverModel.current)

        let buildOff = try makeStore(isSwitchOn: false, learned: subscribed)
        let buildModel = SharingNoticeModel(store: buildOff, marker: marker())
        buildModel.refresh()
        XCTAssertNil(buildModel.current)
    }

    func testAPersonWhoJustWentThroughOnboardingNeverSeesTheTesterNotice() throws {
        let store = try makeStore(learned: subscribed, withProfile: false)
        let seen = marker()
        let onboarding = OnboardingModel(store: store, usesSharingScreen: true, marker: seen)
        onboarding.next()
        onboarding.next()
        XCTAssertTrue(onboarding.finished)

        let model = SharingNoticeModel(store: store, marker: seen)
        model.refresh()

        XCTAssertNil(model.current)
    }

    // MARK: - Onboarding

    func testWithTheSharingScreenSkipOnTheFirstPageLandsOnTheSecond() throws {
        let store = try makeStore(withProfile: false)
        let model = OnboardingModel(store: store, usesSharingScreen: true, marker: marker())
        XCTAssertTrue(model.showsSkip)

        model.skipTapped()

        XCTAssertEqual(model.page, .consent)
        XCTAssertFalse(model.finished, "nothing is stored by a skip")
        XCTAssertNil(try store.profile())
        XCTAssertFalse(model.showsSkip, "the sharing screen has no Skip")
    }

    func testContinueOnTheSharingScreenStoresNoChoiceAboutTheRatings() throws {
        let store = try makeStore(withProfile: false)
        let seen = marker()
        let model = OnboardingModel(store: store, usesSharingScreen: true, marker: seen)
        model.agrees = true // not reachable on screen; it must not count

        model.next()
        model.next()

        XCTAssertTrue(model.finished)
        let profile = try XCTUnwrap(try store.profile())
        XCTAssertFalse(profile.contributeToAggregates)
        XCTAssertNil(profile.sharingOptOut)
        XCTAssertTrue(seen.hasSeen(SharingNotice.version, account: nil))
    }

    func testAClosedAppLeavesNoProfileSoOnboardingComesBack() throws {
        let store = try makeStore(withProfile: false)
        let model = OnboardingModel(store: store, usesSharingScreen: true, marker: marker())
        model.next()
        XCTAssertEqual(model.page, .consent)

        XCTAssertNil(try store.profile())
        let gate = OnboardingGateModel(store: store, usesSharingScreen: true, marker: marker())
        XCTAssertEqual(gate.decision(server: .missing), .onboarding)
    }

    func testWithTheSwitchOffOnboardingIsAsToday() throws {
        let store = try makeStore(withProfile: false)
        let seen = marker()
        let model = OnboardingModel(store: store, usesSharingScreen: false, marker: seen)
        XCTAssertTrue(model.showsSkip)
        model.next()
        XCTAssertTrue(model.showsSkip, "Skip is on every page")
        model.agrees = true
        model.next()

        XCTAssertTrue(try XCTUnwrap(try store.profile()).contributeToAggregates, "the agree control still decides")
        XCTAssertFalse(seen.hasSeen(SharingNotice.version, account: nil), "nothing is recorded")

        let skipped = try makeStore(withProfile: false)
        let skipping = OnboardingModel(store: skipped, usesSharingScreen: false, marker: seen)
        skipping.skipTapped()
        XCTAssertTrue(skipping.finished, "Skip still finishes at once")
    }

    // MARK: - The Settings row

    func testTheRowIsTheOptInWhileASwitchIsOff() throws {
        let serverOff = SharingRowModel(store: try makeStore(learned: nil))
        XCTAssertEqual(serverOff.presentation(preview: nil), .optIn)
        XCTAssertEqual(serverOff.presentation(preview: .paid), .optIn, "the preview does not change a row that is off")

        let buildOff = SharingRowModel(store: try makeStore(isSwitchOn: false, learned: subscribed))
        XCTAssertEqual(buildOff.presentation(preview: nil), .optIn)
    }

    func testASubscriberGetsTheSwitchAndEveryoneElseTheExplanation() throws {
        XCTAssertEqual(SharingRowModel(store: try makeStore(learned: subscribed)).presentation(preview: nil), .subscriberSwitch)
        // Free, trial and expired all have `opt_out_available` false.
        XCTAssertEqual(SharingRowModel(store: try makeStore(learned: notAvailable)).presentation(preview: nil), .explanation)
    }

    func testThePreviewShowsTheOtherTierOnTheScreenOnly() throws {
        let free = try makeStore(learned: notAvailable)
        let model = SharingRowModel(store: free)
        XCTAssertEqual(model.presentation(preview: .paid), .subscriberSwitch)

        model.setSharing(false, preview: .paid)

        XCTAssertFalse(model.isSharing(preview: .paid))
        XCTAssertNil(try free.profile()?.sharingOptOut, "the preview stores nothing")
        XCTAssertTrue(try free.outboxOperations().isEmpty, "and queues nothing")
        XCTAssertEqual(SharingRowModel(store: try makeStore(learned: subscribed)).presentation(preview: .free), .explanation)
    }

    func testTheSubscribersSwitchStoresTheOptOutAndQueuesTheWrite() throws {
        let store = try makeStore(learned: subscribed)
        let model = SharingRowModel(store: store)
        XCTAssertTrue(model.isSharing(preview: nil), "sharing is on by default")

        model.setSharing(false, preview: nil)
        XCTAssertFalse(model.isSharing(preview: nil))
        XCTAssertEqual(try store.profile()?.sharingOptOut, true)
        let queued = try store.outboxOperations().count
        XCTAssertEqual(queued, 1)

        model.setSharing(false, preview: nil)
        XCTAssertEqual(try store.outboxOperations().count, queued, "the same value again writes nothing")

        model.setSharing(true, preview: nil)
        XCTAssertTrue(model.isSharing(preview: nil), "turning it on again is one change")
        XCTAssertEqual(try store.profile()?.sharingOptOut, false)
    }

    func testARefusalSnapsTheSwitchBackAndShowsTheExplanation() throws {
        let store = try makeStore(learned: subscribed, optOut: true)
        let model = SharingRowModel(store: store)
        XCTAssertEqual(model.presentation(preview: nil), .subscriberSwitch)
        XCTAssertFalse(model.isSharing(preview: nil))

        // What the sync does with a 403: clear the stored opt-out and learn that the opt-out is not offered.
        try store.update(try XCTUnwrap(try store.profile())) { $0.isSharingOptedOut = false }
        store.shared.sharing.learnRefusal()
        model.reload()

        XCTAssertEqual(model.presentation(preview: nil), .explanation)
        XCTAssertTrue(model.isSharing(preview: nil))
    }

    func testAPurchaseAsksForOnePullUntilTheServerAgrees() throws {
        let store = try makeStore(learned: notAvailable)
        let model = SharingRowModel(store: store)
        let subscribedNow = Entitlement(state: .subscribed)

        XCTAssertTrue(model.needsPull(for: subscribedNow), "the entitlement is ahead of the server's answer")
        XCTAssertFalse(model.needsPull(for: subscribedNow), "once per state")

        store.shared.sharing.learn(from: answer(subscribed, state: .subscribed))
        model.reload()
        XCTAssertFalse(model.needsPull(for: subscribedNow), "the answer caught up")
        XCTAssertEqual(model.presentation(preview: nil), .subscriberSwitch)
    }

    func testNoPullWithoutTheRule() throws {
        let off = SharingRowModel(store: try makeStore(learned: nil))
        XCTAssertFalse(off.needsPull(for: Entitlement(state: .subscribed)))
        let free = SharingRowModel(store: try makeStore(learned: notAvailable))
        XCTAssertFalse(free.needsPull(for: .free))
        XCTAssertFalse(free.needsPull(for: Entitlement(state: .trial)))
    }

    #if DEBUG
    // MARK: - The UI-test switches

    func testTheBuildSwitchOfAUITestLaunchIsOffUnlessAsked() {
        XCTAssertNil(UITestSharing.buildSwitch(arguments: ["app"]), "outside a UI-test launch the build decides")
        XCTAssertEqual(UITestSharing.buildSwitch(arguments: [UITestLaunch.argument, "settings"]), false)
        XCTAssertEqual(UITestSharing.buildSwitch(arguments: [UITestLaunch.argument, "settings", UITestSharing.buildSwitchArgument, "on"]), true)
    }

    func testTheStubbedAnswerOffersTheOptOutOnlyToASubscriber() throws {
        let on = [UITestSharing.serverArgument, "on"]
        XCTAssertNil(UITestSharing.stubbedAnswer(entitlement: .free, arguments: []))
        XCTAssertEqual(UITestSharing.stubbedAnswer(entitlement: Entitlement(state: .subscribed), arguments: on)?.sharing?.optOutAvailable, true)
        XCTAssertEqual(UITestSharing.stubbedAnswer(entitlement: Entitlement(state: .trial), arguments: on)?.sharing?.optOutAvailable, false)
        XCTAssertEqual(UITestSharing.stubbedAnswer(entitlement: .free, arguments: on)?.sharing?.optOutAvailable, false)
    }

    private func decoded(_ answer: (status: Int, body: Data)?) throws -> API.Profile {
        let answer = try XCTUnwrap(answer)
        XCTAssertEqual(answer.status, 200)
        return try JSONDecoder().decode(API.Profile.self, from: answer.body)
    }

    private func put(optOut: Bool?, arguments: [String]) throws -> (status: Int, body: Data)? {
        let body = try JSONEncoder().encode(API.ProfileInput(
            locale: VocabularyLanguage.current,
            consent: API.Consent(contributeToAggregates: false, sharingOptOut: optOut)
        ))
        return UITestSharingNetwork.answer(method: "PUT", path: "/profile", body: { body }, arguments: arguments)
    }

    func testTheStubbedNetworkIsSilentWithoutItsArgument() {
        UITestSharingNetwork.reset()
        XCTAssertNil(UITestSharingNetwork.answer(method: "GET", path: "/profile", body: { nil }, arguments: []))
        XCTAssertNil(UITestSharingNetwork.answer(method: "GET", path: "/shelf", body: { nil }, arguments: []))
    }

    func testANewPersonHasNoProfileUntilThePutAndIsThenCountedWithNoOptOut() throws {
        UITestSharingNetwork.reset()
        defer { UITestSharingNetwork.reset() }
        let arguments = [UITestSharingNetwork.argument, "new"]
        XCTAssertEqual(UITestSharingNetwork.answer(method: "GET", path: "/profile", body: { nil }, arguments: arguments)?.status, 404)
        XCTAssertEqual(UITestSharingNetwork.answer(method: "GET", path: "/shelf", body: { nil }, arguments: arguments)?.status, 200)
        let profile = try decoded(put(optOut: nil, arguments: arguments))
        XCTAssertEqual(profile.sharing, API.Sharing(countsInAggregates: true, optOutAvailable: false))
        XCTAssertEqual(try decoded(UITestSharingNetwork.answer(method: "GET", path: "/profile", body: { nil }, arguments: arguments)).entitlement?.state, .free)
    }

    func testASubscriberOptsOutAndTheNextAnswerIsLapsed() throws {
        UITestSharingNetwork.reset()
        defer { UITestSharingNetwork.reset() }
        let arguments = [UITestSharingNetwork.argument, "existing", UITestLaunch.entitlementArgument, "subscribed"]
        let first = try decoded(UITestSharingNetwork.answer(method: "GET", path: "/profile", body: { nil }, arguments: arguments))
        XCTAssertEqual(first.sharing, API.Sharing(countsInAggregates: true, optOutAvailable: true))
        let written = try decoded(put(optOut: true, arguments: arguments))
        XCTAssertEqual(written.sharing, API.Sharing(countsInAggregates: false, optOutAvailable: true), "the write is answered as a subscriber")
        let lapsed = try decoded(UITestSharingNetwork.answer(method: "GET", path: "/profile", body: { nil }, arguments: arguments))
        XCTAssertEqual(lapsed.sharing, API.Sharing(countsInAggregates: true, optOutAvailable: false), "then the subscription has ended")
        XCTAssertEqual(lapsed.entitlement?.state, .free)
    }

    func testTheBodyOfARequestIsReadFromItsBytesOrItsStream() throws {
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://api.cupmark.test/profile")))
        request.httpBody = Data("abc".utf8)
        XCTAssertEqual(UITestSharingNetwork.bodyData(of: request), Data("abc".utf8))
        request.httpBody = nil
        request.httpBodyStream = InputStream(data: Data("streamed".utf8))
        XCTAssertEqual(UITestSharingNetwork.bodyData(of: request), Data("streamed".utf8))
    }
    #endif
}

/// The new texts, in both languages (ADR 0102 point 6 and the honesty checklist of the texts page).
final class SharingTextsTests: XCTestCase {
    private static let keys = [
        "onboarding.sharing.title", "onboarding.sharing.short.shared", "onboarding.sharing.short.seen", "onboarding.sharing.short.never",
        "onboarding.sharing.subscribers_off", "onboarding.sharing.message", "settings.sharing.free.title", "settings.sharing.free.message",
        "settings.sharing.paid.toggle", "settings.sharing.paid.message", "sharing.notice.lapse.title", "sharing.notice.lapse.message",
        "sharing.notice.tester.title", "sharing.notice.tester.message", "sharing.notice.confirm",
    ]

    private func table(_ language: String) throws -> [String: String] {
        let app = Bundle(for: AppBundleToken.self)
        let path = try XCTUnwrap(app.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: language))
        return try XCTUnwrap(NSDictionary(contentsOfFile: path) as? [String: String])
    }

    func testEveryTextExistsInBothLanguages() throws {
        for language in ["en", "de"] {
            let strings = try table(language)
            for key in Self.keys {
                XCTAssertFalse((strings[key] ?? "").isEmpty, "\(key) in \(language)")
            }
        }
    }

    func testNoTextCallsTheSharingAConsent() throws {
        let words = ["consent", "agree", "accept", "allow", "zustimmung", "zustimmen", "einverstanden", "erlauben"]
        for language in ["en", "de"] {
            let strings = try table(language)
            for key in Self.keys {
                let text = (strings[key] ?? "").lowercased()
                for word in words {
                    XCTAssertFalse(text.contains(word), "\(key) in \(language) has \"\(word)\"")
                }
            }
        }
    }

    func testTheFullTextNamesThePurposeAndWhatRoastersGet() throws {
        XCTAssertTrue(try XCTUnwrap(table("en")["onboarding.sharing.message"]).contains("negotiate deals and discounts with roasters"))
        XCTAssertTrue(try XCTUnwrap(table("de")["onboarding.sharing.message"]).contains("mit Röstereien über Angebote und Rabatte zu verhandeln"))
    }
}
