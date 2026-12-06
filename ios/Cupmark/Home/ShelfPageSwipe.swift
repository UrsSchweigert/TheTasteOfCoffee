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
    /// The finger moved: its translation and where the drag started, in the window.
    let onChanged: @MainActor (CGSize, CGPoint) -> Void
    /// The finger lifted: translation, start and sideways speed in points a second.
    let onEnded: @MainActor (CGSize, CGPoint, CGFloat) -> Void
    /// The system took the touch (an incoming call, another gesture): the row springs back.
    let onCancelled: @MainActor () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.gesture(ShelfSidewaysPan(onChanged: onChanged, onEnded: onEnded, onCancelled: onCancelled))
        } else {
            // Simultaneous, so the list still scrolls when the finger starts on the scene.
            content.simultaneousGesture(drag)
        }
    }
}

/// A pan that begins only when it moves clearly sideways (`ShelfPageSwipe`).
@available(iOS 18.0, *)
private struct ShelfSidewaysPan: UIGestureRecognizerRepresentable {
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
            // Where the pan begins; its translation starts at zero here, so the first move decides the direction
            // (a zero translation would read as "not sideways" and lose the swipe).
            context.coordinator.start = CGPoint(x: location.x - moved.x, y: location.y - moved.y)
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
            let velocity = pan.velocity(in: pan.view)
            let moved = pan.translation(in: pan.view)
            let sideways = abs(velocity.x) + abs(moved.x)
            let upright = abs(velocity.y) + abs(moved.y)
            // The shelf's own rule for a swipe (`HomeShelfSwipe.isHorizontal`): clearly sideways, else the list's.
            return sideways > 0 && sideways >= HomeShelfSwipe.horizontalDominance * upright
        }
    }
}
