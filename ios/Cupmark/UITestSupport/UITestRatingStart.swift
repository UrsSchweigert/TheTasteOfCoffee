#if DEBUG
import SwiftUI

private struct UITestRatingStartsAtNoteKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Set by the UI-test harness for the `rating-at-note` launch (M4-T22): the rating screen scrolls
    /// to its note row once it is shown. False in the app.
    var uiTestRatingStartsAtNote: Bool {
        get { self[UITestRatingStartsAtNoteKey.self] }
        set { self[UITestRatingStartsAtNoteKey.self] = newValue }
    }
}
#endif
