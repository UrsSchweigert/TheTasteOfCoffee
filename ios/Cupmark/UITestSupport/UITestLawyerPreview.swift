#if DEBUG
import Foundation

/// The lawyer preview build switch (`LawyerPreviewConsent`, ADR 0112 point 8) in UI-test launches. Without
/// `-CupmarkUITestLawyerPreview on` a UI-test launch has the switch off, so every other UI test sees the app as it was.
/// Nothing is sent and nothing is stored.
enum UITestLawyerPreview {
    static let buildSwitchArgument = "-CupmarkUITestLawyerPreview"

    /// The build switch of a UI-test launch: nil outside one (the build decides), else on only when asked for.
    static func buildSwitch(arguments: [String]) -> Bool? {
        guard arguments.contains(UITestLaunch.argument) else {
            return nil
        }
        guard let index = arguments.firstIndex(of: buildSwitchArgument), index + 1 < arguments.endIndex else {
            return false
        }
        return arguments[index + 1] == "on"
    }

    /// `-CupmarkUITestSharingAnswers all|none`: the answers the seeded store of a screen shown on its own holds (the
    /// launches through `RootView` ask the person instead). Without it the store has no answer.
    static let answersArgument = "-CupmarkUITestSharingAnswers"
    /// `-CupmarkUITestOffers on`: the seeded store also holds a yes to offers (ADR 0113).
    static let offersArgument = "-CupmarkUITestOffers"
    /// `-CupmarkUITestExploreBean on`: the Explore launch opens the bean page of the first fixture bean at once.
    static let exploreBeanArgument = "-CupmarkUITestExploreBean"

    /// Gives a seeded store the answers the launch names, `all` three or `none`, with the current text version.
    @MainActor
    static func seedAnswers(_ store: AccountStore, arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard isOn(arguments: arguments), let index = arguments.firstIndex(of: answersArgument), index + 1 < arguments.endIndex else {
            return
        }
        let given = arguments[index + 1] == "all"
        let answers = SharingAnswers(communityNumbers: given, shelfStatistics: given, roasterTalks: given)
        _ = try? store.setSharingAnswers(answers, version: ConsentTextVersion.current)
        if let offers = arguments.firstIndex(of: offersArgument), offers + 1 < arguments.endIndex, arguments[offers + 1] == "on" {
            _ = try? store.setOffersAnswer(true, version: ConsentTextVersion.current)
        }
    }

    /// `-CupmarkUITestCoachConsent on` seeds the person's yes to the coach; while the lawyer preview is on that yes is also a
    /// yes to the current AI usage terms (their version), so a test of an answer does not go through the terms sheet. The
    /// version goes in as the person's own edit, like the answers of `seedAnswers`. Without the consent argument, or with the switch off, nothing is added.
    @MainActor
    static func seedAITerms(_ store: AccountStore, arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard isOn(arguments: arguments), UITestCoach.seededConsent(arguments: arguments) == true else {
            return
        }
        if let profile = (try? store.profile()) ?? nil {
            try? store.update(profile) { $0.aiTermsVersion = AITermsVersion.current }
        }
    }

    /// Whether the Explore launch opens the bean page.
    static func opensExploreBean(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        guard let index = arguments.firstIndex(of: exploreBeanArgument), index + 1 < arguments.endIndex else {
            return false
        }
        return arguments[index + 1] == "on"
    }

    /// Whether `arguments` are a UI-test launch with the build switch asked for.
    static func isOn(arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        buildSwitch(arguments: arguments) == true
    }
}
#endif
