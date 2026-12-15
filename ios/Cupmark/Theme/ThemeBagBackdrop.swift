import SwiftUI

// The bag screen's backdrop (M19-T73: moved out of `Theme.swift`, unchanged).

// MARK: - The bag screen's backdrop (M2-T145)

/// When the layer behind a bag's screen is drawn at all. (Until M2-T177 the layer was a flat tint in the bag's shelf
/// colour, `BagTint`; the colours and their strengths went with M2-T196.)
enum BagBackdropRule {
    /// With Reduce Transparency or Increase Contrast there is no layer: the screen is as plain as every other.
    static func isShown(reduceTransparency: Bool, increasedContrast: Bool) -> Bool {
        !reduceTransparency && !increasedContrast
    }
}

/// What lies between the screen background and the content of a bag's screen: a soft blur of the bag graphic as it sits
/// on the shelf (M2-T177, owner 2026-12-07): the generated look once it exists, else the stock art, dimmed by a fixed
/// amount (`Theme.bagBackdropDimOpacity`) so cream text keeps its contrast on any bag. Never the photo taken. With Reduce Transparency or Increase Contrast there is
/// nothing. Decorative: hidden from VoiceOver, and it takes no touches.
private struct BagBackdrop: ViewModifier {
    let choice: BagGraphicChoice?
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    /// The blur and the dimming of the layer, in one place for the audits.
    static let blurRadius: CGFloat = 40
    static let dimOpacity = Theme.bagBackdropDimOpacity
    static let zoom: CGFloat = 2.4

    func body(content: Content) -> some View {
        content.background {
            if let choice, BagBackdropRule.isShown(reduceTransparency: reduceTransparency, increasedContrast: contrast == .increased) {
                ZStack {
                    picture(of: choice)
                        // Only the middle of the bag, which is all package, so no see-through edge of the cut-out shows.
                        .scaleEffect(BagBackdrop.zoom)
                        .blur(radius: BagBackdrop.blurRadius, opaque: false)
                    Theme.espresso.opacity(BagBackdrop.dimOpacity)
                }
                .ignoresSafeArea()
                .clipped()
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
        }
    }

    /// The bag as the shelf draws it, label included (`BagFigure`, M7-T108), stretched to the screen, so the colours
    /// stay where they are on the bag.
    private func picture(of choice: BagGraphicChoice) -> some View {
        GeometryReader { proxy in
            let layout = HomeSceneLayout(bagWidth: proxy.size.width)
            if layout.bagHeight > 0 {
                BagFigure(choice: choice, layout: layout)
                    .scaleEffect(x: 1, y: proxy.size.height / layout.bagHeight, anchor: .top)
                    .frame(width: proxy.size.width, height: proxy.size.height, alignment: .top)
            }
        }
        .allowsHitTesting(false)
    }
}

extension View {
    /// The layer of a bag behind this screen (M2-T145, M2-T156, M2-T177). Put it before `marbleScreen()`, so it lies
    /// between the marble and the content; nil adds none.
    func bagBackdrop(_ choice: BagGraphicChoice?) -> some View {
        modifier(BagBackdrop(choice: choice))
    }
}
