import SwiftUI

// The ghost of a bag being made, skeleton cards and the nearby text shadow (M19-T73: moved out of `Theme.swift`, unchanged).

/// The silhouette of a bag whose look is being made (M14-T60, reworked in M14-T63): a dark base with a teal tint, a teal
/// shimmer and a teal glow round the bag's shape. Teal means loading or waiting only (ADR 0032 amendment). The numbers
/// are here; the views only use them.
extension Theme {
    /// The teal tint over the silhouette's dark base (`busy` at this strength). The base is `espresso`, opaque, so the
    /// stock bag's printed label is hidden under it.
    static let ghostTintOpacity = 0.4
    /// The shimmer band's brightest `busy` (clear at both ends).
    static let ghostShimmerOpacity = 0.55
    /// The glow round the silhouette: `busy` breathing between the low and the high opacity; the resting opacity is
    /// used under Reduce Motion (a still glow).
    static let ghostGlowLowOpacity = 0.35
    static let ghostGlowHighOpacity = 0.85
    static let ghostGlowRestingOpacity = 0.6
    /// The grain over the tint (M14-T64): `busy` at this strength, shown through the grain's own speckle, so the grain is
    /// lighter than the tint where it lies.
    static let ghostGrainOpacity = 0.25
    /// The grain drifts sideways by this much, one way in `ghostGrainDriftDuration` (it goes back and forth). Not under
    /// Reduce Motion.
    static let ghostGrainDrift: CGFloat = 24
    static let ghostGrainDriftDuration: TimeInterval = 4

    /// The dark teal tint over the silhouette's base.
    static var ghostTint: Color {
        busy.opacity(ghostTintOpacity)
    }

    /// The grain's colour; its speckle is the image's alpha (`Theme.Art.ghostGrain`).
    static var ghostGrainColour: Color {
        busy.opacity(ghostGrainOpacity)
    }

    /// The glow's colour; its opacity is the breathing (`ghostGlow...Opacity`).
    static var ghostGlow: Color {
        busy
    }
}

/// The shimmer band of a bag's silhouette (M14-T60): `Theme.busy`, clear at both ends. Here, not in the bag view, because
/// colours and gradients are named in the theme only (`scripts/check-ios-colours.mjs`). Decorative.
struct GhostShimmerBand: View {
    var body: some View {
        Rectangle()
            .fill(LinearGradient(colors: [.clear, Theme.busy.opacity(Theme.ghostShimmerOpacity), .clear], startPoint: .leading, endPoint: .trailing))
    }
}

/// A placeholder card of a title-screen section that is still loading (M14-T76): a `Surface` card in the final size of the
/// section, with a `Theme.busy` shimmer sweeping across it once every `period` seconds. With `sweeps` false (Reduce
/// Motion) it stays still. Loading only, never decoration (ADR 0032 amendment); no text, no touches, not read by VoiceOver.
struct SkeletonCard: View {
    let cornerRadius: CGFloat
    /// The shimmer moves (not under Reduce Motion).
    let sweeps: Bool
    /// One sweep across the card, in seconds.
    let period: TimeInterval
    /// Where the sweep is now: -1 at the left edge, 1 at the right.
    @State private var sweep: CGFloat = -1

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                Rectangle().fill(Theme.surface)
                if sweeps {
                    GhostShimmerBand()
                        .frame(width: proxy.size.width * 0.4, height: proxy.size.height * 1.6)
                        .rotationEffect(.degrees(20))
                        .offset(x: sweep * proxy.size.width * 0.8)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
            }
        }
        .onAppear {
            guard sweeps else {
                return
            }
            withAnimation(.linear(duration: period).repeatForever(autoreverses: false)) {
                sweep = 1
            }
        }
    }
}

/// The grain of a bag's silhouette while its look is made (M14-T64): a tile of speckles in `Theme.ghostGrainColour` over
/// the tint, so the silhouette looks alive. It drifts sideways slowly and goes back and forth; with `drifts` false (Reduce
/// Motion) it stays still. The tile is drawn one drift wider than the bag and centred, so it covers the bag at every
/// point of the drift. Here, not in the bag view, because colours are named in the theme only. Decorative.
struct GhostGrain: View {
    let width: CGFloat
    let height: CGFloat
    /// The grain drifts (not under Reduce Motion).
    let drifts: Bool
    /// Where the drift is now: 0 at its start, `Theme.ghostGrainDrift` at its end.
    @State private var drift: CGFloat = 0

    var body: some View {
        let extra = Theme.ghostGrainDrift
        Image(decorative: Theme.Art.ghostGrain)
            .resizable(resizingMode: .tile)
            .renderingMode(.template)
            .foregroundStyle(Theme.ghostGrainColour)
            .frame(width: width + extra, height: height)
            .offset(x: drift - extra / 2)
            .allowsHitTesting(false)
            .onAppear {
                guard drifts else {
                    return
                }
                withAnimation(.linear(duration: Theme.ghostGrainDriftDuration).repeatForever(autoreverses: true)) {
                    drift = extra
                }
            }
    }
}

/// The soft shadow under a nearby tile's cream text (M14-T65, `nearbyTextShadow()`): two stacked shadows on the text only. Here, not in the tile, because colours are named in the theme only (`scripts/check-ios-colours.mjs`).
struct NearbyTextShadow: ViewModifier {
    func body(content: Content) -> some View {
        content
            .shadow(color: .black.opacity(Theme.nearbyTextShadowNearOpacity), radius: Theme.nearbyTextShadowNearRadius)
            .shadow(color: .black.opacity(Theme.nearbyTextShadowFarOpacity), radius: Theme.nearbyTextShadowFarRadius)
    }
}
