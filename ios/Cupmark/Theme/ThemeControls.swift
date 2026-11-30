import SwiftUI
import UIKit

extension Theme {
    /// The look of the system's segmented control (the intensity, buy again and roast level pickers),
    /// which has no SwiftUI colour hooks and would stay system white and grey (M2-T79c). The chosen
    /// segment is `Accent` with `OnAccent` text (8.2:1 light, 9.5:1 dark, `check-ios-colours.mjs`);
    /// the others are `TextPrimary` on `FormBackground` (13.8:1 light, 15.4:1 dark). Called once, from
    /// the root view's first `onAppear` (`applyControlAppearanceOnce`, M2-T81), not from `App.init`. This is the only place that touches the UIKit appearance, and it sets colours only.
    @MainActor
    static func applyControlAppearance() {
        let segmented = UISegmentedControl.appearance()
        // The colour sets by name: the dynamic colours follow light and dark mode without a trait lookup.
        func named(_ name: String, fallback: Color) -> UIColor {
            UIColor(named: name) ?? UIColor(fallback)
        }
        segmented.selectedSegmentTintColor = named("AccentColor", fallback: accent)
        segmented.backgroundColor = named("FormBackground", fallback: formBackground)
        segmented.setTitleTextAttributes([.foregroundColor: named("OnAccent", fallback: onAccent)], for: .selected)
        segmented.setTitleTextAttributes([.foregroundColor: named("TextPrimary", fallback: textPrimary)], for: .normal)
        // The date picker's popover is UIKit and may ignore SwiftUI's `.tint` (M2-T81): colours only.
        UIDatePicker.appearance().tintColor = named("AccentColor", fallback: accent)
    }

    @MainActor private static var controlAppearanceApplied = false

    /// Sets the control appearance the first time it is called and does nothing after (M2-T81): the root view calls
    /// it in `onAppear`, which can run again.
    @MainActor
    static func applyControlAppearanceOnce() {
        guard !controlAppearanceApplied else {
            return
        }
        controlAppearanceApplied = true
        applyControlAppearance()
    }
}
