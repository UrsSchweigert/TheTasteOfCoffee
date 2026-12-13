import Foundation

/// The countdown of the brew timer (M14-T68): the time the timer counts down from, chosen by the person from a wheel
/// (no typing, invariant 1) or set by default for the method of the brew.
///
/// The wheel offers a closed list of steps (`steps`): every 5 seconds up to 10 minutes, then every 15 minutes up to 24
/// hours (a cold brew). The default is the method's typical brew time from the bundled reference recipes
/// (`ReferenceRange.brewTimeS`, its median, on the nearest step); a method without a published time takes a fixed
/// default of its class (`fallbackSeconds`). Nothing here is stored or sent: the brew time saved is still the elapsed
/// time the timer measured (`BrewTimerModel.stop`).
enum BrewCountdown {
    /// The steps the wheel offers, in seconds, ascending: 5 s to 10 minutes, then 15 minutes to 24 hours.
    static let steps: [Int] = stride(from: 5, through: 600, by: 5).map { $0 } + stride(from: 900, through: 86_400, by: 900).map { $0 }

    /// The target before any method is chosen: three minutes, the middle of a filter brew.
    static let defaultSeconds = 180

    /// The nearest step to `seconds`, kept within the first and the last step. A value that is not a number (NaN) is the
    /// first step.
    static func snapped(_ seconds: Double) -> Int {
        guard let first = steps.first, let last = steps.last else {
            return defaultSeconds
        }
        guard seconds.isFinite else {
            return first
        }
        guard seconds > Double(first) else {
            return first
        }
        guard seconds < Double(last) else {
            return last
        }
        return steps.min { left, right in
            abs(Double(left) - seconds) != abs(Double(right) - seconds)
                ? abs(Double(left) - seconds) < abs(Double(right) - seconds)
                : left < right
        } ?? first
    }

    /// The fixed default of a method's class, for a method without a published brew time (and for no method at all).
    /// Exhaustive over the vocabulary, so a new method must choose its class here.
    static func fallbackSeconds(for method: Vocabulary.Method?) -> Int {
        guard let method else {
            return defaultSeconds
        }
        switch method {
        case .espresso:
            return 30
        case .fullyAutomatic, .podMachine:
            return 60
        case .aeropress, .siphon:
            return 120
        case .mokaPot, .cezve, .frenchPress:
            return 240
        case .v60, .chemex, .kalita, .batchFilter:
            return 180
        case .coldBrew:
            return 43_200
        }
    }

    /// The default countdown for a method: the median brew time of its reference recipes when it has one, else its
    /// class's fixed default. Always one of `steps`.
    static func defaultSeconds(method: Vocabulary.Method?, typical: ReferenceRange?) -> Int {
        if let median = typical?.brewTimeS?.median {
            return snapped(median)
        }
        return snapped(Double(fallbackSeconds(for: method)))
    }
}
