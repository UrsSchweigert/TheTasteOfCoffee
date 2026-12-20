import Foundation
import SwiftUI

/// The bag while its look is made or is revealed (M14-T63): the silhouette of the bag, a dark base with a teal tint, a
/// teal shimmer sweeping across it and, once the grace is over, a teal glow of the same shape round it. The alpha of the
/// bag's own picture is the mask, so the shape is the bag's, and the dark base hides the stock bag's printed label.
/// Every layer has the bag's frame and is drawn centred on it, so nothing is offset by hand. Decoration only: hidden
/// from VoiceOver, no touches, nothing moved around it.
struct BagSilhouetteLayer: View {
    /// The bag's picture; only its alpha is used.
    let alpha: Image
    let width: CGFloat
    let height: CGFloat
    /// The glow is drawn (after the grace).
    let glowing: Bool
    /// The shimmer sweeps and the glow breathes (not under Reduce Motion).
    let animated: Bool
    /// The layer's opacity: 1 while the look is made, fading as the look is revealed.
    let opacity: Double

    var body: some View {
        ZStack {
            if glowing {
                BagGlow(alpha: alpha, width: width, height: height, breathes: animated)
                    .transition(.opacity)
            }
            BagSilhouette(alpha: alpha, width: width, height: height, shimmers: animated)
        }
        .frame(width: width, height: height)
        .opacity(opacity)
        .animation(.easeInOut(duration: BagPopInTiming.glowFadeIn), value: glowing)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The silhouette: the espresso base, the teal tint over it, the grain (M14-T64) and the shimmer band, all masked by the
/// bag's alpha.
private struct BagSilhouette: View {
    let alpha: Image
    let width: CGFloat
    let height: CGFloat
    let shimmers: Bool
    /// The shimmer's place: -1 at the left of the bag, 1 at the right.
    @State private var sweep: CGFloat = -1

    var body: some View {
        ZStack {
            Rectangle().fill(Theme.espresso)
            Rectangle().fill(Theme.ghostTint)
            // The grain between the tint and the shimmer, inside the clip and the mask (M14-T64).
            GhostGrain(width: width, height: height, drifts: shimmers)
            if shimmers {
                GhostShimmerBand()
                    .frame(width: width * 0.4, height: height * 1.6)
                    .rotationEffect(.degrees(20))
                    .offset(x: sweep * width * 0.8)
            }
        }
        .frame(width: width, height: height)
        .clipped()
        .mask {
            alpha.resizable().frame(width: width, height: height)
        }
        .onAppear {
            guard shimmers else {
                return
            }
            withAnimation(.linear(duration: BagPopInTiming.shimmerPeriod).repeatForever(autoreverses: false)) {
                sweep = 1
            }
        }
    }
}

/// The glow round the silhouette (M14-T63): the same shape, in `Theme.busy`, blurred, breathing slowly. The blur is
/// drawn outside the bag's frame; the parents' clips leave room for it (`BagGlowReachClip`).
private struct BagGlow: View {
    let alpha: Image
    let width: CGFloat
    let height: CGFloat
    let breathes: Bool
    @State private var lit = false

    var body: some View {
        Rectangle()
            .fill(Theme.ghostGlow)
            .frame(width: width, height: height)
            .mask {
                alpha.resizable().frame(width: width, height: height)
            }
            .blur(radius: BagPopInTiming.glowBlurRadius)
            .compositingGroup()
            .opacity(breathes ? (lit ? Theme.ghostGlowHighOpacity : Theme.ghostGlowLowOpacity) : Theme.ghostGlowRestingOpacity)
            .onAppear {
                guard breathes else {
                    return
                }
                withAnimation(.easeInOut(duration: BagPopInTiming.glowBreath).repeatForever(autoreverses: true)) {
                    lit = true
                }
            }
    }
}

/// The one flash of light at the reveal (M14-T63): a cream copy of the silhouette, added to what is under it
/// (`plusLighter`), that swells once and fades. Decoration only.
struct BagFlash: View {
    let alpha: Image
    let width: CGFloat
    let height: CGFloat
    /// 0 before the flash, 1 when it has swelled and faded.
    let progress: Double

    var body: some View {
        Rectangle()
            .fill(Theme.cream)
            .frame(width: width, height: height)
            .mask {
                alpha.resizable().frame(width: width, height: height)
            }
            .modifier(BagFlashEffect(progress: progress))
            .compositingGroup()
            .blendMode(.plusLighter)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// The flash's swell and fade as a function of its progress (0 to 1): it grows a little and is brightest in the middle.
struct BagFlashEffect: AnimatableModifier {
    var progress: Double

    nonisolated var animatableData: Double {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        content
            .scaleEffect(1 + BagPopInTiming.flashGrowth * CGFloat(progress))
            .opacity(sin(progress * Double.pi) * BagPopInTiming.flashPeakOpacity)
    }
}

/// The reveal of the look as one layer (M14-T63): the bag and its label grow from `startScale` to full size and fade in,
/// as the progress runs from 0 to 1 (a spring may overshoot the size a little). With Reduce Motion the layer only fades.
struct BagPopRevealEffect: AnimatableModifier {
    var progress: Double
    let startScale: CGFloat
    let reduceMotion: Bool

    nonisolated var animatableData: Double {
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
                .scaleEffect(startScale + (1 - startScale) * CGFloat(progress))
                .opacity(clamped)
        }
    }
}

/// The clip of a row of bags (M14-T63): the row's own frame, grown up and down by the glow's reach, so the glow of a bag
/// at the row's edge is not cut. Sideways the clip stays the frame's, so the bags off the page stay hidden.
struct BagGlowReachClip: Shape {
    func path(in rect: CGRect) -> Path {
        Path(rect.insetBy(dx: 0, dy: -BagPopInTiming.glowReach))
    }
}

#if DEBUG
/// UI tests only (the `BagFigureMarker.argument` launch): an element `<prefix>-ghost` while a bag shows its glow, so a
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
