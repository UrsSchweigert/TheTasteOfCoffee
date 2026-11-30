import CoreGraphics

/// The arithmetic of the in-carousel bag drag (M2-T78, ADR 0041): how far a dragged tile may go,
/// which place it is over, and how far the tiles between make room. Pure, so it is unit tested;
/// the gesture itself is in `HomeCarouselView`. Distances are in points on the screen (positive to
/// the right); "later" is the direction of the next bag, which is to the left in a right-to-left
/// layout. `step` is the width of a tile plus the gap between two tiles.
enum BagReorder {
    /// +1 when later bags lie to the right, -1 when they lie to the left.
    static func direction(isRightToLeft: Bool) -> CGFloat {
        isRightToLeft ? -1 : 1
    }

    /// The translation of the dragged tile, held inside the shelf: it cannot go before the first
    /// bag or past the last one.
    static func clampedTranslation(_ translation: CGFloat, from index: Int, count: Int, step: CGFloat, isRightToLeft: Bool) -> CGFloat {
        guard count > 0, step > 0, translation.isFinite else {
            return 0
        }
        let direction = direction(isRightToLeft: isRightToLeft)
        let towardEnd = CGFloat(max(0, count - 1 - index)) * step
        let towardStart = CGFloat(max(0, index)) * step
        let along = translation * direction
        return min(max(along, -towardStart), towardEnd) * direction
    }

    /// The number of places a translation moves a bag: positive toward later bags, negative toward
    /// earlier ones, rounded to the nearest place (half a step is the turning point).
    static func placesMoved(translation: CGFloat, step: CGFloat, isRightToLeft: Bool) -> Int {
        guard step > 0, translation.isFinite else {
            return 0
        }
        let places = (translation * direction(isRightToLeft: isRightToLeft) / step).rounded(.toNearestOrAwayFromZero)
        return Int(places)
    }

    /// The index the dragged bag would take, held to 0 ... count - 1.
    static func targetIndex(from index: Int, count: Int, translation: CGFloat, step: CGFloat, isRightToLeft: Bool) -> Int {
        guard count > 0 else {
            return index
        }
        let moved = index + placesMoved(translation: translation, step: step, isRightToLeft: isRightToLeft)
        return max(0, min(moved, count - 1))
    }

    /// How far the tile at `index` moves aside while the bag at `dragged` is over `target`: one
    /// step toward the place the dragged bag leaves; 0 for the dragged tile (it follows the
    /// finger) and for tiles it does not pass.
    static func shift(forIndex index: Int, dragged: Int, target: Int, step: CGFloat, isRightToLeft: Bool) -> CGFloat {
        let direction = direction(isRightToLeft: isRightToLeft)
        if target > dragged, index > dragged, index <= target {
            return -step * direction
        }
        if target < dragged, index >= target, index < dragged {
            return step * direction
        }
        return 0
    }
}
