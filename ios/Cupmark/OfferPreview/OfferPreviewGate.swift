import Foundation

/// M2-T175 (owner, 2026-12-07), REMOVED BY M2-T176 before the public launch: when the hidden "offer preview"
/// may be used. It is open only in a build that is not an App Store build: a Debug build (which also covers every
/// UI-test build, Debug only) or a build whose receipt is the sandbox receipt, which is what a TestFlight build has
/// (Apple names the receipt file `sandboxReceipt` there and `receipt` in the App Store). In a Release build the
/// Debug signal is the constant `false`, so an App Store build can only be opened by a sandbox receipt, which the
/// App Store never gives. Closed is the default: no receipt, an unknown name or anything else is closed.
struct OfferPreviewGate: Equatable, Sendable {
    /// What the running build says about itself. Injected in tests.
    struct Environment: Equatable, Sendable {
        /// True only when compiled with `DEBUG`.
        var isDebugBuild: Bool
        /// The file name of `Bundle.main.appStoreReceiptURL`, nil when there is none.
        var receiptFileName: String?
    }

    /// The receipt file name of TestFlight and StoreKit sandbox builds.
    static let sandboxReceiptFileName = "sandboxReceipt"

    let isOpen: Bool

    init(_ environment: Environment) {
        isOpen = environment.isDebugBuild || environment.receiptFileName == Self.sandboxReceiptFileName
    }

    /// The gate of the running app.
    static var live: OfferPreviewGate {
        #if DEBUG
        let isDebug = true
        #else
        let isDebug = false
        #endif
        return OfferPreviewGate(Environment(isDebugBuild: isDebug, receiptFileName: Bundle.main.appStoreReceiptURL?.lastPathComponent))
    }
}
