import Foundation
import SwiftUI

/// The ghost of a look that is still being made (M14-T60): a soft outline with a fill on the label spot and, unless
/// Reduce Motion is on, one shimmer band that sweeps across it. Decoration only: hidden from VoiceOver, no touches,
/// and it moves nothing around it. Added only while the ghost shows, so no shimmer runs for a bag that shows none.
struct BagGhostOutline: View {
    /// The label spot, in the bag's own coordinates.
    let frame: CGRect
    let reduceMotion: Bool
    /// The shimmer's place: -1 at the left edge of the outline, 1 at the right edge.
    @State private var sweep: CGFloat = -1

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: max(frame.width * 0.06, 2), style: .continuous)
        ZStack {
            shape.fill(Theme.ghostFill)
            if !reduceMotion {
                GhostShimmerBand()
                    .frame(width: frame.width * 0.4, height: frame.height * 1.6)
                    .rotationEffect(.degrees(20))
                    .offset(x: sweep * frame.width * 0.8)
                    .mask(shape)
            }
            shape.stroke(Theme.ghostOutline, lineWidth: Theme.ghostOutlineWidth)
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(shape)
        .offset(x: frame.minX, y: frame.minY)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear {
            guard !reduceMotion else {
                return
            }
            withAnimation(.linear(duration: BagPopInTiming.shimmerPeriod).repeatForever(autoreverses: false)) {
                sweep = 1
            }
        }
    }
}

/// The pulse of light over a label as it pops in (M14-T60, owner 2026-12-11: no particles): a soft cream glow that
/// swells once and fades, over `BagPopInTiming.pulseDuration`. M14-T62: brighter (`plusLighter`) and running a little
/// past the label's edge, so it reads on cream and on kraft. Decoration only, hidden from VoiceOver.
struct BagPulseGlow: View {
    let frame: CGRect
    @State private var progress: Double = 0

    var body: some View {
        let glow = frame.insetBy(
            dx: -frame.width * BagPopInTiming.pulseOutset,
            dy: -frame.height * BagPopInTiming.pulseOutset
        )
        PulseGlowFill(radius: max(glow.width, glow.height) * 0.6, cornerRadius: max(glow.width * 0.06, 2))
            .frame(width: glow.width, height: glow.height)
            .blendMode(.plusLighter)
            .modifier(BagPulseEffect(progress: progress))
            .offset(x: glow.minX, y: glow.minY)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onAppear {
                withAnimation(.easeInOut(duration: BagPopInTiming.pulseDuration)) {
                    progress = 1
                }
            }
    }
}

/// The pulse's swell and fade as a function of its progress (0 to 1): the glow grows a little and fades in and out.
struct BagPulseEffect: AnimatableModifier {
    var progress: Double

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        content
            .scaleEffect(0.95 + 0.15 * progress)
            .opacity(sin(progress * Double.pi) * BagPopInTiming.pulsePeakOpacity)
    }
}

/// The arrival of a label or a whole picture: from `startScale` to full size and from invisible to visible, as the
/// spring's progress runs from 0 to 1 (it may overshoot, so the scale may pass 1 for a moment). With Reduce Motion the
/// progress is only the opacity and the scale stays 1.
struct BagPopRevealEffect: AnimatableModifier {
    var progress: Double
    let startScale: CGFloat
    let anchor: UnitPoint
    let reduceMotion: Bool

    var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    @ViewBuilder
    func body(content: Content) -> some View {
        let clamped = min(max(progress, 0), 1)
        if reduceMotion {
            content.opacity(clamped)
        } else {
            content
                .scaleEffect(startScale + (1 - startScale) * CGFloat(progress), anchor: anchor)
                .opacity(min(max(progress / BagPopInTiming.opacityShare, 0), 1))
        }
    }
}

#if DEBUG
/// UI tests only (the `BagFigureMarker.argument` launch): an element `<prefix>-ghost` while a bag shows its ghost, so a
/// test can see that a finished bag shows none. Nothing in a launch without the argument, nothing in a Release build.
struct BagPopInMarker: View {
    let showsGhost: Bool
    let prefix: String?

    var body: some View {
        if showsGhost, let prefix, ProcessInfo.processInfo.arguments.contains(BagFigureMarker.argument) {
            Color.clear
                .frame(width: 1, height: 1)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityIdentifier("\(prefix)-ghost")
        }
    }
}
#endif
