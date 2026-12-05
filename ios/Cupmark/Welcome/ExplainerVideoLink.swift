import Foundation
import SwiftUI

/// The address of the explainer video (M2-T124): a settings value (`CUPMARK_EXPLAINER_VIDEO_URL` in
/// `Config/*.xcconfig`, through `CupmarkExplainerVideoURL` of `Config/Info.plist`), opened in the browser. No player or
/// SDK is embedded (invariant 7). The value is empty until the owner has published the video, and an empty, unexpanded
/// or non-`https` value is nil: the welcome's link and the Settings row are then not shown, so they never point to a
/// page that does not exist.
enum ExplainerVideoLink {
    static let key = "CupmarkExplainerVideoURL"

    static func load(from bundle: Bundle = .main) -> URL? {
        LegalLinks.url(bundle.infoDictionary?[key])
    }
}

private struct ExplainerVideoURLKey: EnvironmentKey {
    static let defaultValue: URL? = ExplainerVideoLink.load()
}

private struct WelcomeSettingKey: EnvironmentKey {
    static let defaultValue = WelcomeSetting.standard
}

extension EnvironmentValues {
    /// The explainer video's address; nil while there is none. A UI-test launch sets one.
    var explainerVideoURL: URL? {
        get { self[ExplainerVideoURLKey.self] }
        set { self[ExplainerVideoURLKey.self] = newValue }
    }

    /// Where "Do not show again" of the welcome is kept; the device's defaults in the app, a throwaway suite or none
    /// in UI tests.
    var welcomeSetting: WelcomeSetting {
        get { self[WelcomeSettingKey.self] }
        set { self[WelcomeSettingKey.self] = newValue }
    }
}
