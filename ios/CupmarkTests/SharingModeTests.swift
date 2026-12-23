import XCTest
@testable import Cupmark

/// The lawyer preview's build switch (`LawyerPreviewConsent`, ADR 0112 point 8) and the two values derived from the stored
/// answers: `SharingMode` (ADR 0112 point 3) and `OffersState` (ADR 0113).
@MainActor
final class SharingModeTests: XCTestCase {
    private let on = LawyerPreviewConsent(isOn: true)
    private let off = LawyerPreviewConsent(isOn: false)

    // MARK: - The build switch

    func testTheSwitchIsOnInADebugBuildWhateverTheReceiptOrStage() {
        for receipt in [nil, "receipt", "sandboxReceipt"] {
            for stage in [nil, "dev", "prod"] {
                let environment = LawyerPreviewConsent.Environment(isDebugBuild: true, receiptFileName: receipt, stage: stage)
                XCTAssertTrue(LawyerPreviewConsent(environment).isOn, "\(String(describing: receipt)) \(String(describing: stage))")
            }
        }
    }

    func testTheSwitchIsOnInATestFlightBuildOfTheDevStage() {
        XCTAssertTrue(LawyerPreviewConsent(.init(isDebugBuild: false, receiptFileName: "sandboxReceipt", stage: "dev")).isOn)
    }

    func testTheSwitchIsOffInAnAppStoreBuildAndForAnythingUnknown() {
        let closed: [LawyerPreviewConsent.Environment] = [
            .init(isDebugBuild: false, receiptFileName: "receipt", stage: "dev"),
            .init(isDebugBuild: false, receiptFileName: "receipt", stage: "prod"),
            .init(isDebugBuild: false, receiptFileName: "sandboxReceipt", stage: "prod"),
            .init(isDebugBuild: false, receiptFileName: "sandboxReceipt", stage: nil),
            .init(isDebugBuild: false, receiptFileName: "sandboxReceipt", stage: "Dev"),
            .init(isDebugBuild: false, receiptFileName: nil, stage: "dev"),
            .init(isDebugBuild: false, receiptFileName: "", stage: "dev"),
            .init(isDebugBuild: false, receiptFileName: "SandboxReceipt", stage: "dev"),
        ]
        for environment in closed {
            XCTAssertFalse(LawyerPreviewConsent(environment).isOn, "\(environment)")
        }
    }

    #if DEBUG
    func testAUITestLaunchHasTheSwitchOffUnlessItAsks() {
        XCTAssertNil(UITestLawyerPreview.buildSwitch(arguments: ["Cupmark"]), "outside a UI-test launch the build decides")
        XCTAssertEqual(UITestLawyerPreview.buildSwitch(arguments: ["Cupmark", UITestLaunch.argument, "shelf"]), false)
        XCTAssertEqual(
            UITestLawyerPreview.buildSwitch(arguments: [UITestLaunch.argument, "shelf", UITestLawyerPreview.buildSwitchArgument, "on"]),
            true
        )
        XCTAssertEqual(
            UITestLawyerPreview.buildSwitch(arguments: [UITestLaunch.argument, "shelf", UITestLawyerPreview.buildSwitchArgument, "off"]),
            false
        )
        XCTAssertEqual(
            UITestLawyerPreview.buildSwitch(arguments: [UITestLaunch.argument, "shelf", UITestLawyerPreview.buildSwitchArgument]),
            false,
            "a name without a value is off"
        )
    }
    #endif

    // MARK: - The sharing mode

    /// Every combination of the three answers, with how many are given.
    private var everyCombination: [(answers: SharingAnswers, count: Int)] {
        var result: [(SharingAnswers, Int)] = []
        for community in [false, true] {
            for shelf in [false, true] {
                for roaster in [false, true] {
                    let count = [community, shelf, roaster].filter { $0 }.count
                    result.append((SharingAnswers(communityNumbers: community, shelfStatistics: shelf, roasterTalks: roaster), count))
                }
            }
        }
        return result
    }

    func testWithTheSwitchOnTheModeIsLocalOnlyUnlessAllThreeAnswersAreGiven() {
        let combinations = everyCombination
        XCTAssertEqual(combinations.count, 8)
        XCTAssertEqual(Set(combinations.map(\.count)), [0, 1, 2, 3])
        for (answers, count) in combinations {
            XCTAssertEqual(answers.givenCount, count, "\(answers)")
            XCTAssertEqual(answers.areAllGiven, count == 3, "\(answers)")
            XCTAssertEqual(SharingMode(answers: answers, previewSwitch: on), count == 3 ? .community : .localOnly, "\(count) answers: \(answers)")
        }
    }

    func testWithTheSwitchOffTheModeIsAlwaysCommunity() {
        for (answers, _) in everyCombination {
            XCTAssertEqual(SharingMode(answers: answers, previewSwitch: off), .community, "\(answers)")
        }
    }

    func testTheModeReadsTheStoredProfile() {
        XCTAssertEqual(SharingMode(nil, previewSwitch: on), .localOnly, "no profile: nothing answered")
        XCTAssertEqual(SharingMode(nil, previewSwitch: off), .community)

        let profile = StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: false)
        XCTAssertEqual(SharingAnswers(profile), .none, "absent answers read as false")
        XCTAssertEqual(SharingMode(profile, previewSwitch: on), .localOnly)

        profile.contributeToAggregates = true
        XCTAssertEqual(SharingAnswers(profile).givenCount, 1)
        XCTAssertEqual(SharingMode(profile, previewSwitch: on), .localOnly)
        profile.isContributingShelfStatistics = true
        XCTAssertEqual(SharingAnswers(profile).givenCount, 2)
        XCTAssertEqual(SharingMode(profile, previewSwitch: on), .localOnly)
        profile.isContributingRoasterTalks = true
        XCTAssertEqual(SharingAnswers(profile).givenCount, 3)
        XCTAssertEqual(SharingMode(profile, previewSwitch: on), .community)
        XCTAssertFalse(SharingMode(profile, previewSwitch: on).isLocalOnly)

        profile.contributeShelfStatistics = false
        XCTAssertEqual(SharingMode(profile, previewSwitch: on), .localOnly, "turning one answer off is local only at once")
        XCTAssertTrue(SharingMode(profile, previewSwitch: on).isLocalOnly)
        XCTAssertEqual(SharingMode(profile, previewSwitch: off), .community)
    }

    func testNoOtherAnswerCountsAsASharingAnswer() {
        let profile = StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true)
        profile.isContributingShelfStatistics = true
        profile.isReceivingOffers = true
        profile.isUsingAICoach = true
        profile.isAllowingCoachReview = true
        profile.isSharingOptedOut = false
        profile.agreementsVersion = 1

        XCTAssertEqual(SharingAnswers(profile).givenCount, 2)
        XCTAssertEqual(SharingMode(profile, previewSwitch: on), .localOnly)
    }

    // MARK: - The offers state

    func testTheOffersStateFollowsTheOffersAnswerOnlyWithTheSwitchOn() {
        XCTAssertEqual(OffersState(offers: true, previewSwitch: on), .on)
        XCTAssertEqual(OffersState(offers: false, previewSwitch: on), .off)
        XCTAssertEqual(OffersState(offers: true, previewSwitch: off), .asBefore)
        XCTAssertEqual(OffersState(offers: false, previewSwitch: off), .asBefore)
        XCTAssertTrue(OffersState.on.allowsOffers)
        XCTAssertTrue(OffersState.asBefore.allowsOffers, "with the switch off nothing changes")
        XCTAssertFalse(OffersState.off.allowsOffers)
    }

    func testTheOffersStateReadsTheStoredProfileAndNoSharingAnswer() {
        XCTAssertEqual(OffersState(nil, previewSwitch: on), .off, "no profile: not said yes")
        XCTAssertEqual(OffersState(nil, previewSwitch: off), .asBefore)

        let profile = StoredProfile(localeID: VocabularyLanguage.en.rawValue, contributeToAggregates: true)
        profile.isContributingShelfStatistics = true
        profile.isContributingRoasterTalks = true
        XCTAssertEqual(OffersState(profile, previewSwitch: on), .off, "absent reads as no, whatever the sharing answers")

        profile.offers = true
        XCTAssertEqual(OffersState(profile, previewSwitch: on), .on)
        profile.contributeToAggregates = false
        XCTAssertEqual(OffersState(profile, previewSwitch: on), .on, "independent of the sharing mode")
        profile.offers = false
        XCTAssertEqual(OffersState(profile, previewSwitch: on), .off)
        XCTAssertEqual(OffersState(profile, previewSwitch: off), .asBefore)
    }
}
