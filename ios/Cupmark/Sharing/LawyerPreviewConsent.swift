import Foundation

/// The build switch of ADR 0112 point 8: whether the lawyer preview of the three sharing answers, the offers answer and
/// the AI usage terms (ADR 0112, 0113, 0114) is built into this build. It is on in a Debug build (which also covers every
/// UI-test build, Debug only) and in a TestFlight build of the dev stage (the sandbox receipt, and `CupmarkStage` says
/// `dev`); it is off in every App Store build (the App Store gives the receipt `receipt`, never `sandboxReceipt`) and in a
/// TestFlight build of any other stage. Closed is the default: no receipt, an unknown name, a missing stage or anything
/// else is off. This is the one place the switch is read; the code that needs it asks `LawyerPreviewConsent.live` (or
/// takes a value, in tests). With the switch off nothing in the app changes.
struct LawyerPreviewConsent: Equatable, Sendable {
    /// What the running build says about itself. Injected in tests.
    struct Environment: Equatable, Sendable {
        /// True only when compiled with `DEBUG`.
        var isDebugBuild: Bool
        /// The file name of `Bundle.main.appStoreReceiptURL`, nil when there is none.
        var receiptFileName: String?
        /// The `CupmarkStage` value of the Info.plist, nil when there is none.
        var stage: String?
    }

    /// The receipt file name of TestFlight and StoreKit sandbox builds.
    static let sandboxReceiptFileName = "sandboxReceipt"

    let isOn: Bool

    init(_ environment: Environment) {
        let isDevTestFlight = environment.receiptFileName == Self.sandboxReceiptFileName && environment.stage == Stage.dev.rawValue
        isOn = environment.isDebugBuild || isDevTestFlight
    }

    /// A switch with a fixed state, for tests and previews.
    init(isOn: Bool) {
        self.isOn = isOn
    }

    /// The switch of the running app.
    static var live: LawyerPreviewConsent {
        #if DEBUG
        // A UI-test launch has the switch off unless it asks for it, so every other test sees the app as it was.
        if let launched = UITestLawyerPreview.buildSwitch(arguments: ProcessInfo.processInfo.arguments) {
            return LawyerPreviewConsent(isOn: launched)
        }
        let isDebug = true
        #else
        let isDebug = false
        #endif
        return LawyerPreviewConsent(Environment(
            isDebugBuild: isDebug,
            receiptFileName: Bundle.main.appStoreReceiptURL?.lastPathComponent,
            stage: Bundle.main.object(forInfoDictionaryKey: StageConfig.InfoKey.stage.rawValue) as? String
        ))
    }
}
