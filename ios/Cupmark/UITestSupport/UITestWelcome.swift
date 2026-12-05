#if DEBUG
import Foundation

/// The welcome (M2-T124) in UI-test launches. Without `-CupmarkUITestWelcome` it is never offered, so every other UI
/// test sees the title screen as before. With it, "Do not show again" is kept in a throwaway suite, which
/// `-CupmarkUITestWelcomeReset` empties at the start of the launch (a test that relaunches leaves it out, to see the
/// choice kept). `-CupmarkUITestExplainerVideo` gives an explainer video address, so the link and the Settings row
/// show; the device's defaults and the build setting are not touched.
enum UITestWelcome {
    static let argument = "-CupmarkUITestWelcome"
    static let resetArgument = "-CupmarkUITestWelcomeReset"
    static let videoArgument = "-CupmarkUITestExplainerVideo"
    static let suiteName = "CupmarkUITestWelcome"
    /// A stand-in address; a UI test never opens it.
    static let videoAddress = "https://www.example.com/cupmark-explainer"

    static func setting(arguments: [String] = ProcessInfo.processInfo.arguments) -> WelcomeSetting {
        guard arguments.contains(argument), let suite = UserDefaults(suiteName: suiteName) else {
            return WelcomeSetting(defaults: .standard, isOffered: false)
        }
        if arguments.contains(resetArgument) {
            suite.removePersistentDomain(forName: suiteName)
        }
        return WelcomeSetting(defaults: suite)
    }

    static func videoURL(arguments: [String] = ProcessInfo.processInfo.arguments) -> URL? {
        arguments.contains(videoArgument) ? URL(string: videoAddress) : nil
    }
}
#endif
