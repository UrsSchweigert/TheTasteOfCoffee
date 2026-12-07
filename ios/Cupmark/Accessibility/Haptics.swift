import UIKit

/// The moments of the app that are felt (M14-T7). Nothing else plays a haptic.
enum HapticMoment: Equatable, Sendable {
    /// A rating bean was set to another value: a light tick.
    case ratingBeanSet
    /// A brew was written to the store: success.
    case brewSaved
    /// A rating was written to the store: success.
    case ratingSaved
    /// The brew timer started: a tick.
    case timerStarted
    /// The brew timer stopped: a tick.
    case timerStopped
    /// A bag was made the primary one on the shelf (the haptic the carousel always had, M2-T123).
    case bagMadePrimary
}

/// Plays the haptic of a moment (M14-T7). The models and the shelf carousel hold one, so a unit test
/// gives them `HapticsSpy` and reads what was played.
protocol Haptics: Sendable {
    @MainActor
    func play(_ moment: HapticMoment)
}

/// The haptics of the system's own feedback generators (invariant 7: no SDK). They follow the
/// system's haptics setting and do nothing on a device without a Taptic Engine, so there is no
/// switch of the app's own.
struct SystemHaptics: Haptics {
    @MainActor
    func play(_ moment: HapticMoment) {
        switch moment {
        case .ratingBeanSet:
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case .timerStarted, .timerStopped:
            UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
        case .bagMadePrimary:
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case .brewSaved, .ratingSaved:
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        }
    }
}

/// Records the moments instead of playing them: for unit tests.
@MainActor
final class HapticsSpy: Haptics {
    private(set) var played: [HapticMoment] = []

    nonisolated init() {}

    func play(_ moment: HapticMoment) {
        played.append(moment)
    }
}
