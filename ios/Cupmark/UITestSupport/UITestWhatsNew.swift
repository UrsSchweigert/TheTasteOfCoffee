#if DEBUG
import Foundation

/// "What's new" (M7-T136) in UI-test launches. Without `-CupmarkUITestWhatsNew` it is never offered, so every other UI
/// test sees the title screen as before. With it, the hidden version is kept in a throwaway suite, which
/// `-CupmarkUITestWhatsNewReset` empties at the start of the launch (a relaunch leaves it out, to see that the screen
/// shows at every start). `-CupmarkUITestWhatsNewHidden <version>` puts the hidden version there (an older one, as after an update); with
/// neither, the suite holds no version at all, which an update from a build without this screen looks like too (a first
/// install is what the welcome decides: `-CupmarkUITestWelcome` with its reset). The device's defaults are not touched.
enum UITestWhatsNew {
    static let argument = "-CupmarkUITestWhatsNew"
    static let resetArgument = "-CupmarkUITestWhatsNewReset"
    static let hiddenArgument = "-CupmarkUITestWhatsNewHidden"
    static let suiteName = "CupmarkUITestWhatsNew"

    static func setting(arguments: [String] = ProcessInfo.processInfo.arguments) -> WhatsNewSetting {
        guard arguments.contains(argument), let suite = UserDefaults(suiteName: suiteName) else {
            return WhatsNewSetting(defaults: .standard, isOffered: false)
        }
        if arguments.contains(resetArgument) {
            suite.removePersistentDomain(forName: suiteName)
        }
        if let index = arguments.firstIndex(of: hiddenArgument), arguments.indices.contains(index + 1) {
            suite.set(arguments[index + 1], forKey: WhatsNewSetting.key)
        }
        return WhatsNewSetting(defaults: suite)
    }
}
#endif
