#if DEBUG
import Foundation

/// The sharing rule (ADR 0102) in UI-test launches. Without `-CupmarkUITestSharing on` the build switch is off, so every
/// other UI test sees the screens as they were. The server's `sharing` answer is a stub, not a request:
/// `-CupmarkUITestSharingServer on` gives the launch's stores the state a pull would have learned, with the opt-out
/// available only for the launch's `subscribed` entitlement (`-CupmarkUITestEntitlement`). `-CupmarkUITestSharingLapse`
/// raises the "subscription ended" notice, and `-CupmarkUITestSharingKeepMarker` keeps the notice marker of an earlier
/// launch (otherwise it is forgotten at the start, so a test never sees the one before it). Nothing is sent.
enum UITestSharing {
    static let buildSwitchArgument = "-CupmarkUITestSharing"
    static let serverArgument = "-CupmarkUITestSharingServer"
    static let lapseArgument = "-CupmarkUITestSharingLapse"
    static let keepMarkerArgument = "-CupmarkUITestSharingKeepMarker"

    /// Whether `name` is followed by `on`.
    private static func isOn(_ name: String, in arguments: [String]) -> Bool {
        guard let index = arguments.firstIndex(of: name), index + 1 < arguments.endIndex else {
            return false
        }
        return arguments[index + 1] == "on"
    }

    /// The build switch of a UI-test launch: nil outside one (the build decides), else on only when asked for.
    static func buildSwitch(arguments: [String]) -> Bool? {
        guard arguments.contains(UITestLaunch.argument) else {
            return nil
        }
        return isOn(buildSwitchArgument, in: arguments)
    }

    /// The stubbed profile answer of the launch, nil while the server switch is "off".
    static func stubbedAnswer(entitlement: Entitlement, arguments: [String]) -> API.Profile? {
        guard isOn(serverArgument, in: arguments) else {
            return nil
        }
        let isSubscribed = entitlement.state == .subscribed
        return API.Profile(
            locale: VocabularyLanguage.current,
            consent: API.Consent(contributeToAggregates: false),
            entitlement: API.Entitlement(state: entitlement.state),
            sharing: API.Sharing(countsInAggregates: true, optOutAvailable: isSubscribed)
        )
    }

    /// Gives `store` what a pull would have learned in this launch. Without the server argument it learns nothing.
    @MainActor
    static func seed(_ store: AccountStore, entitlement: Entitlement, arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard SharingAlwaysOn.live.isOn else {
            return
        }
        if let answer = stubbedAnswer(entitlement: entitlement, arguments: arguments) {
            store.shared.sharing.learn(from: answer)
        }
        if arguments.contains(lapseArgument), store.shared.sharing.isActive {
            store.shared.sharing.markLapse()
        }
    }

    /// Forgets the notice marker at the start of a launch, unless the launch keeps it.
    static func forgetMarker(arguments: [String] = ProcessInfo.processInfo.arguments) {
        guard !arguments.contains(keepMarkerArgument) else {
            return
        }
        SharingNoticeMarker.standard.forget()
    }
}
#endif
