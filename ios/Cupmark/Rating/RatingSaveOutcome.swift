import Foundation

/// What the rating screen does after Save was tapped (M19-T71, moved out of `RatingScreen` unchanged): a refused save
/// stays; a written rating shows its short card (M14-T17); saving with nothing to write, or a card that cannot be made,
/// leaves at once.
enum RatingSaveOutcome: Equatable {
    case stay
    case show(RatingResult)
    case leave

    /// `result` is asked only for a rating that was written.
    static func after(saved: Bool, hadChanges: Bool, result: () -> RatingResult?) -> RatingSaveOutcome {
        guard saved else {
            return .stay
        }
        if hadChanges, let card = result() {
            return .show(card)
        }
        return .leave
    }
}
