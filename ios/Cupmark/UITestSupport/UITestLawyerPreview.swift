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
}
#endif
