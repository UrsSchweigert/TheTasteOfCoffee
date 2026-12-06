import SwiftUI
import UIKit

/// The page swipe of the shelf scene (M2-T170). From iOS 18 a SwiftUI drag inside a scroll view keeps the scroll view
/// from scrolling once it has begun, even when it is simultaneous: a quick vertical flick that starts on the scene
/// reaches the drag's minimum distance in its first move, the drag begins, and the list does not scroll (seen in the
/// simulator at 1,500 points a second and faster, every time; the slower swipe of the UI test only now and then, under
/// load). There a UIKit pan is used that begins only when the finger moves clearly sideways (the shelf's rule,
/// `HomeShelfSwipe.horizontalDominance`), as the bean rows do (M2-T140); a vertical drag is then the list's. iOS 17 keeps the SwiftUI drag.
struct ShelfPageSwipe: ViewModifier {
    /// The SwiftUI drag of iOS 17.
    let drag: AnyGesture<Void>
    /// The pan of iOS 18 began where the finger went down, in the window: the drag is the shelf's from here.
    let onBegan: @MainActor (CGPoint) -> Void
    /// The finger moved: its translation and where the drag started, in the window.
    let onChanged: @MainActor (CGSize, CGPoint) -> Void
    /// The finger lifted: translation, start and sideways speed in points a second.
    let onEnded: @MainActor (CGSize, CGPoint, CGFloat) -> Void
    /// The system took the touch (an incoming call, another gesture): the row springs back.
    let onCancelled: @MainActor () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.gesture(ShelfSidewaysPan(onBegan: onBegan, onChanged: onChanged, onEnded: onEnded, onCancelled: onCancelled))
        } else {
            // Simultaneous, so the list still scrolls when the finger starts on the scene.
            content.simultaneousGesture(drag)
        }
    }
}

/// A pan that begins only when it moves clearly sideways (`ShelfPageSwipe`).
@available(iOS 18.0, *)
private struct ShelfSidewaysPan: UIGestureRecognizerRepresentable {
    let onBegan: @MainActor (CGPoint) -> Void
    let onChanged: @MainActor (CGSize, CGPoint) -> Void
    let onEnded: @MainActor (CGSize, CGPoint, CGFloat) -> Void
    let onCancelled: @MainActor () -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator {
        Coordinator()
    }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        let moved = recognizer.translation(in: nil)
        let translation = CGSize(width: moved.x, height: moved.y)
        let location = recognizer.location(in: nil)
        switch recognizer.state {
        case .began:
            // Where the finger went down: the pan begins after it has moved, so take the movement back off. The pan
            // begins only when `gestureRecognizerShouldBegin` found it sideways, and the touch is the pan's from now
            // on (the list cannot scroll any more), so the drag is the shelf's from here, as the bean rows' pan
            // trusts its own start (BeanRatingControl, M2-T140); its first move does not decide again.
            let start = CGPoint(x: location.x - moved.x, y: location.y - moved.y)
            context.coordinator.start = start
            onBegan(start)
            onChanged(translation, start)
        case .changed:
            onChanged(translation, context.coordinator.start)
        case .ended:
            onEnded(translation, context.coordinator.start, recognizer.velocity(in: nil).x)
        case .cancelled, .failed:
            onCancelled()
        default:
            break
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        /// Where the current pan started, in the window.
        var start = CGPoint.zero

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else {
                return true
            }
            // The shelf's own rule for a swipe (`HomeShelfSwipe.isHorizontal`): clearly sideways, else the list's.
            return HomeShelfSwipe.panBegins(velocity: pan.velocity(in: pan.view), moved: pan.translation(in: pan.view))
        }
    }
}
