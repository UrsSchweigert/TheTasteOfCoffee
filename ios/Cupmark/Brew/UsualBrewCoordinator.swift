import Foundation

/// The bridge between the App Shortcut and the home screen. The shortcut can run before the home screen exists (the
/// app was closed), and the store belongs to the signed-in account, so the home screen registers what to do while it
/// is the screen and the shortcut waits a few seconds for it. The work itself is `UsualBrew.save`, the same call as
/// the "Same again" button; the intent adds nothing of its own.
@MainActor
final class UsualBrewCoordinator {
    static let shared = UsualBrewCoordinator()

    /// What the home screen does when asked: saves the usual brew of its target bag and opens the rating.
    typealias Handler = @MainActor () -> UsualBrew.Outcome

    private var handler: Handler?
    private var owner: UUID?

    init() {}

    /// Makes `handler` the answer, for the screen that holds `owner`. A newer registration replaces an older one.
    func register(owner: UUID, _ handler: @escaping Handler) {
        self.owner = owner
        self.handler = handler
    }

    /// Removes the handler only when `owner` registered it: an old screen going away never wipes the registration of a
    /// newer one.
    func unregister(owner: UUID) {
        guard self.owner == owner else {
            return
        }
        self.owner = nil
        handler = nil
    }

    /// Runs the registered handler. Without one it looks again every `interval` for up to `attempts` times (the app is
    /// starting), then answers `.notReady`.
    func request(attempts: Int = 40, interval: Duration = .milliseconds(250)) async -> UsualBrew.Outcome {
        var left = attempts
        while true {
            if let handler {
                return handler()
            }
            guard left > 0 else {
                return .notReady
            }
            left -= 1
            try? await Task.sleep(for: interval)
        }
    }
}
