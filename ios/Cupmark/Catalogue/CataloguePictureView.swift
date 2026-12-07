import SwiftUI

/// A coffee's picture, or a neutral tile (M7-T94, ADR 0072 point 2). The picture is decoration: it is hidden from
/// VoiceOver (the coffee's name is read by the text next to it), it is never the tap target, and a failure of any kind
/// is the tile, never an error. The load starts only when the view appears and is cancelled when it disappears, so
/// only the rows on screen load.
struct CataloguePictureView: View {
    enum Style {
        /// The 40 pt square beside a dense row's text (M7-T105; it was 56 pt, 44 pt at accessibility text sizes).
        case tile
        /// The picture at the top of the coffee page: full width, 240 pt high (at most 280), shown whole.
        case page
        /// The picture at the top of the confirm screen: 120 pt high, centred, shown whole.
        case confirm
    }

    static let tileSide: CGFloat = 40
    static let tileSideAtAccessibilitySizes: CGFloat = 40
    static let pageHeight: CGFloat = 240
    static let pageHeightAtAccessibilitySizes: CGFloat = 140
    static let confirmHeight: CGFloat = 120
    static let pagePixelWidth = 640
    static let fadeDuration = 0.2

    let imageID: String?
    let loader: CataloguePictureLoader?
    let style: Style
    @State private var picture: UIImage?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if style != .tile && imageID == nil {
            EmptyView()
        } else {
            tile
                .accessibilityElement(children: .ignore)
                .accessibilityHidden(hiddenFromVoiceOver)
                .allowsHitTesting(false)
                .task(id: imageID) {
                    picture = nil
                    guard let loader else {
                        return
                    }
                    // A picture already in memory is there at once, with no fade.
                    if let cached = loader.cachedImage(for: imageID, maxPixelSize: pixelSize) {
                        picture = cached
                        return
                    }
                    let loaded = await loader.image(for: imageID, maxPixelSize: pixelSize)
                    // A short cross-fade, none with Reduce Motion.
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: CataloguePictureView.fadeDuration)) {
                        picture = loaded
                    }
                }
        }
    }

    /// Always hidden from VoiceOver. Only a UI-test launch of a Debug build shows it to the accessibility tree, so the
    /// test can see which picture is on screen; the check for this stays inside `#if DEBUG`.
    private var hiddenFromVoiceOver: Bool {
        #if DEBUG
        return !ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument)
        #else
        return true
        #endif
    }

    private var isLarge: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    private var side: CGFloat {
        isLarge ? CataloguePictureView.tileSideAtAccessibilitySizes : CataloguePictureView.tileSide
    }

    private var pixelSize: Int {
        switch style {
        case .tile:
            return Int(side * max(displayScale, 1))
        case .page:
            return CataloguePictureView.pagePixelWidth
        case .confirm:
            return Int(CataloguePictureView.confirmHeight * max(displayScale, 1))
        }
    }

    @ViewBuilder
    private var tile: some View {
        switch style {
        case .tile:
            content(fill: true)
                .frame(width: side, height: side)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .accessibilityIdentifier(identifier)
        case .page:
            content(fill: false)
                .frame(maxWidth: .infinity)
                .frame(height: isLarge ? CataloguePictureView.pageHeightAtAccessibilitySizes : CataloguePictureView.pageHeight)
                .background(Theme.surface)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier(identifier)
        case .confirm:
            content(fill: false)
                .frame(maxWidth: .infinity)
                .frame(height: CataloguePictureView.confirmHeight)
                .background(Theme.surface)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier(identifier)
        }
    }

    /// `catalogue-picture` when the picture is shown, `catalogue-picture-placeholder` for the tile; `catalogue-page-picture`
    /// and `catalogue-confirm-picture` (each with `-placeholder`) on the coffee page and the confirm screen.
    private var identifier: String {
        let base: String
        switch style {
        case .tile: base = "catalogue-picture"
        case .page: base = "catalogue-page-picture"
        case .confirm: base = "catalogue-confirm-picture"
        }
        return picture == nil ? "\(base)-placeholder" : base
    }

    @ViewBuilder
    private func content(fill: Bool) -> some View {
        if let picture {
            if fill {
                Image(uiImage: picture)
                    .resizable()
                    .scaledToFill()
            } else {
                Image(uiImage: picture)
                    .resizable()
                    .scaledToFit()
            }
        } else {
            ZStack {
                Theme.surface
                Image(systemName: "cup.and.saucer")
                    .font(.title3)
                    .foregroundStyle(Theme.textSecondary)
                    .accessibilityHidden(true)
            }
        }
    }
}
