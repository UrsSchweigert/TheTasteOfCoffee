import Foundation

/// The build switch of ADR 0102 point 8: the "ratings always count, subscribers may opt out" rule. ADR 0112 superseded
/// that rule (sharing is a free choice of three answers, with a local-only mode), and the lawyer accepted the ADR 0112
/// texts (owner report of 2026-12-26). So the switch is off in every build (ADR 0124): no opt-out sent, no "your
/// subscription ended" notice, no "sharing always on" onboarding page and no What's new release about it. It reads no
/// receipt. The code behind it is removed with the contract fields in M22-F3 (ADR 0112 point 10); until then a UI-test
/// launch (Debug only) can still ask for it (`UITestSharing`), so the tests of that code keep running.
/// This is the one place the switch is read; the code that needs it asks `SharingAlwaysOn.live` (or takes a value, in
/// tests).
struct SharingAlwaysOn: Equatable, Sendable {
    let isOn: Bool

    /// What every build has outside a UI-test launch, the App Store build included.
    static let builtIn = SharingAlwaysOn(isOn: false)

    /// A switch with a fixed state, for tests.
    init(isOn: Bool) {
        self.isOn = isOn
    }

    /// The switch of the running app.
    static var live: SharingAlwaysOn {
        #if DEBUG
        // A UI-test launch has the switch off unless it asks for it.
        if let launched = UITestSharing.buildSwitch(arguments: ProcessInfo.processInfo.arguments) {
            return SharingAlwaysOn(isOn: launched)
        }
        #endif
        return builtIn
    }
}
