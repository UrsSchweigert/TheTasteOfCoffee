import Foundation

/// The build switch of ADR 0102 point 8: whether the "ratings always count, subscribers may opt out" rule is built into
/// this build. It is off in every App Store build and on only in a Debug build (which also covers every UI-test build,
/// Debug only) or a build whose receipt is the sandbox receipt, which is what a TestFlight build has. Closed is the
/// default: no receipt, an unknown name or anything else is off. This is the one place the switch is read; the code
/// that needs it asks `SharingAlwaysOn.live` (or takes a value, in tests).
struct SharingAlwaysOn: Equatable, Sendable {
    /// What the running build says about itself. Injected in tests.
    struct Environment: Equatable, Sendable {
        /// True only when compiled with `DEBUG`.
        var isDebugBuild: Bool
        /// The file name of `Bundle.main.appStoreReceiptURL`, nil when there is none.
        var receiptFileName: String?
    }

    /// The receipt file name of TestFlight and StoreKit sandbox builds.
    static let sandboxReceiptFileName = "sandboxReceipt"

    let isOn: Bool

    init(_ environment: Environment) {
        isOn = environment.isDebugBuild || environment.receiptFileName == Self.sandboxReceiptFileName
    }

    /// The switch of the running app.
    static var live: SharingAlwaysOn {
        #if DEBUG
        // A UI-test launch has the switch off unless it asks for it, so every other test sees the app as it was.
        if let launched = UITestSharing.buildSwitch(arguments: ProcessInfo.processInfo.arguments) {
            return SharingAlwaysOn(Environment(isDebugBuild: launched, receiptFileName: nil))
        }
        let isDebug = true
        #else
        let isDebug = false
        #endif
        return SharingAlwaysOn(Environment(isDebugBuild: isDebug, receiptFileName: Bundle.main.appStoreReceiptURL?.lastPathComponent))
    }
}
