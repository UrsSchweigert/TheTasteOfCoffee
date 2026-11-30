import SwiftUI
import UIKit

extension Theme {
    /// The look of the system's segmented control (the intensity, buy again and roast level pickers),
    /// which has no SwiftUI colour hooks and would stay system white and grey (M2-T79c). The chosen
    /// segment is `Accent` with `OnAccent` text (8.2:1 light, 9.5:1 dark, `check-ios-colours.mjs`);
    /// the others are `TextPrimary` on `FormBackground` (13.8:1 light, 15.4:1 dark). Called once at
    /// launch. This is the only place that touches the UIKit appearance, and it sets colours only.
    @MainActor
    static func applyControlAppearance() {
        let segmented = UISegmentedControl.appearance()
        segmented.selectedSegmentTintColor = UIColor(accent)
        segmented.backgroundColor = UIColor(formBackground)
        segmented.setTitleTextAttributes([.foregroundColor: UIColor(onAccent)], for: .selected)
        segmented.setTitleTextAttributes([.foregroundColor: UIColor(textPrimary)], for: .normal)
    }
}
