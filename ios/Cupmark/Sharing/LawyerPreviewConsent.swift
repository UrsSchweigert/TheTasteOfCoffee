import Foundation

/// The build switch of the consent screens of ADR 0112, 0113 and 0114: the three sharing answers, local-only mode, the
/// offers switch, the AI usage terms, the contributor row and the Deals places that follow it (ADR 0123). It began as the
/// lawyer preview's switch (ADR 0112 point 8) and kept its name; since the lawyer accepted the texts (owner report of
/// 2026-12-26, ADR 0126) it is on in every build: Debug, TestFlight, App Review and the App Store alike. It reads no
/// receipt and no stage, so App Review's install sees exactly what a TestFlight tester and a person from the App Store
/// see. The server's switches are not read here; they decide on the server what has data.
///
/// Off only in a UI-test launch (Debug only) that does not ask for it, so the UI tests of the screens as they were before
/// the preview keep running. The UI tests of the store case ask for it with their launch argument. Tests and
/// previews take a value (`init(isOn:)`). This is the one place the switch is read.
struct LawyerPreviewConsent: Equatable, Sendable {
    let isOn: Bool

    /// What every build has outside a UI-test launch, the App Store build included.
    static let builtIn = LawyerPreviewConsent(isOn: true)

    /// A switch with a fixed state, for tests and previews.
    init(isOn: Bool) {
        self.isOn = isOn
    }

    /// The switch of the running app.
    static var live: LawyerPreviewConsent {
        #if DEBUG
        // A UI-test launch has the switch off unless it asks for it, so the older UI tests see the app as it was.
        if let launched = UITestLawyerPreview.buildSwitch(arguments: ProcessInfo.processInfo.arguments) {
            return LawyerPreviewConsent(isOn: launched)
        }
        #endif
        return builtIn
    }
}
