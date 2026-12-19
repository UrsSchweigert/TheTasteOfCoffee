import SwiftUI

/// The coach's route in the SwiftUI environment, for a launch or a test that answers it itself. Nil means the app's own
/// `APIClient` (`\.apiClient`) is used; with neither, nothing is asked and the coach shows nothing.
private struct CoachServiceEnvironmentKey: EnvironmentKey {
    static let defaultValue: (any CoachService)? = nil
}

extension EnvironmentValues {
    var coachService: (any CoachService)? {
        get { self[CoachServiceEnvironmentKey.self] }
        set { self[CoachServiceEnvironmentKey.self] = newValue }
    }
}

extension EnvironmentValues {
    /// The coach's route to use: the one set for a launch or a test, otherwise the app's own client.
    var resolvedCoachService: (any CoachService)? {
        coachService ?? apiClient
    }
}
