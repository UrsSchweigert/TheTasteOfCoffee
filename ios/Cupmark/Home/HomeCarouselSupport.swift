import SwiftUI

// The carousel's helper types (M19-T73: moved out of `HomeCarouselView.swift`, unchanged).

import SwiftUI

/// The width of the carousel's row (the width the list offers it), read by `HomeCarouselView`.
struct CarouselRowWidthKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

/// The look and tap of a tile (M2-T123): plain (no tint), and only a real tap triggers the button. A
/// `Button`'s own tap also fires when a finger slides a little and lifts inside it, so a swipe could
/// trigger it; `onTapGesture` fails as soon as the finger moves. It also keeps the list row from
/// taking the touch.
struct ShelfTileButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .onTapGesture {
                configuration.trigger()
            }
    }
}

/// When a horizontal swipe's drag was last seen, and whose it is. A class, so writing it during a drag redraws
/// nothing. The shelf scene's, and the bag screen's title area's (M2-T144).
final class ShelfDragClock {
    var lastDragAt = Date.distantPast
    /// Decided where the drag starts: the shelf's (horizontal) or the list's; nil between drags.
    var isHorizontal: Bool?
    /// Where that drag started, so a decision never carries over to another drag.
    var start: CGPoint?

    /// Whether a tap now is a tap of its own, not part or the end of a swipe.
    var allowsTap: Bool {
        isHorizontal != true && HomeShelfSwipe.allowsTap(lastDragAt: lastDragAt, now: Date())
    }

    /// The UIKit pan of iOS 18 began at `start` (M2-T170). It begins only when `HomeShelfSwipe.panBegins` said
    /// sideways, and from then on the touch is the pan's and not the list's, so the drag is the shelf's from its start:
    /// a jittery or slightly diagonal first move must not hand it to a list that can no longer scroll.
    func begin(at start: CGPoint, now: Date = Date()) {
        lastDragAt = now
        self.start = start
        isHorizontal = true
    }

    /// The finger moved by `translation` from `start`: whether the shelf follows it. The first move of a drag that no
    /// pan decided (the SwiftUI drag of iOS 17) decides its direction once, by `HomeShelfSwipe.isHorizontal`.
    func moved(_ translation: CGSize, start: CGPoint, now: Date = Date()) -> Bool {
        lastDragAt = now
        if self.start != start {
            self.start = start
            isHorizontal = nil
        }
        let decided = isHorizontal ?? HomeShelfSwipe.isHorizontal(translation)
        isHorizontal = decided
        return decided
    }
}

/// One request to move VoiceOver's focus to the bag made primary; `count` makes a repeat a new request.
struct PrimaryFocus: Equatable {
    let bagID: UUID
    let count: Int
}
