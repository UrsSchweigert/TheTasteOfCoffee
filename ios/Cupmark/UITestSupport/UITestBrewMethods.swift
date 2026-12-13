#if DEBUG
import Foundation

/// Settings > Brewing methods (M9-T5) in UI-test launches: a throwaway suite, emptied at the start of every launch,
/// so a test starts with the basic list and the device's own choice is never read or written.
/// `-CupmarkUITestAdvancedMethods` starts the launch with "Advanced brewing techniques" on, for a test that picks an
/// advanced method without going through Settings.
enum UITestBrewMethods {
    static let advancedArgument = "-CupmarkUITestAdvancedMethods"
    static let suiteName = "CupmarkUITestBrewMethods"

    /// The settings of a UI-test launch; nil for any other launch.
    static func settings(arguments: [String] = ProcessInfo.processInfo.arguments) -> BrewMethodSettings? {
        guard UITestLaunch(arguments: arguments) != nil, let suite = UserDefaults(suiteName: suiteName) else {
            return nil
        }
        suite.removePersistentDomain(forName: suiteName)
        let settings = BrewMethodSettings(defaults: suite)
        settings.allAdvanced = arguments.contains(advancedArgument)
        return settings
    }
}
#endif
