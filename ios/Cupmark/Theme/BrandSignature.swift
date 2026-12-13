import SwiftUI

/// The handwritten signature that stands for the app's name where the name is a title (M14-T51,
/// docs/design/brand-rename-and-signature.md, section 2). The one view that draws it: the picture `Theme.Brand.signature`,
/// its own white, never recoloured, redrawn or stretched; no call site draws the picture itself.
///
/// It is one header for VoiceOver whose label is the app's name. The caller sets its place, its ground and its
/// identifier. The height scales with Dynamic Type from `height` (at the default size) and is held at `maximum`.
struct BrandSignatureView: View {
    @ScaledMetric private var scaledHeight: CGFloat
    private let maximum: CGFloat

    /// - Parameters:
    ///   - height: the height at the default text size, in points.
    ///   - maximum: the largest height at any text size, in points.
    ///   - style: the text style the height scales with.
    init(height: CGFloat, maximum: CGFloat, relativeTo style: Font.TextStyle) {
        _scaledHeight = ScaledMetric(wrappedValue: height, relativeTo: style)
        self.maximum = maximum
    }

    var body: some View {
        Image(Theme.Brand.signature.rawValue)
            .resizable()
            .renderingMode(.original)
            .interpolation(.high)
            .aspectRatio(contentMode: .fit)
            .frame(height: min(scaledHeight, maximum))
            .accessibilityIgnoresInvertColors()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.appTitle))
            .accessibilityAddTraits(.isHeader)
    }
}
