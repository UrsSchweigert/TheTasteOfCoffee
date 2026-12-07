import SwiftUI

/// A coffee's picture, or a neutral tile (M7-T94, ADR 0072 point 2). The picture is decoration: it is hidden from
/// VoiceOver (the coffee's name is read by the text next to it), it is never the tap target, and a failure of any kind
/// is the tile, never an error. The load starts only when the view appears and is cancelled when it disappears, so
/// only the rows on screen load.
struct CataloguePictureView: View {
    enum Style {
        /// The 56 pt square beside a row's text; 44 pt at accessibility text sizes.
        case tile
        /// The full-width picture at the top of the coffee page.
        case page
    }

    static let tileSide: CGFloat = 56
    static let tileSideAtAccessibilitySizes: CGFloat = 44
    static let pageHeight: CGFloat = 200
    static let pageHeightAtAccessibilitySizes: CGFloat = 140
    static let pagePixelWidth = 640

    let imageID: String?
    let loader: CataloguePictureLoader?
    let style: Style
    @State private var picture: UIImage?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        if style == .page && imageID == nil {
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
                    picture = await loader.image(for: imageID, maxPixelSize: pixelSize)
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
        }
    }

    @ViewBuilder
    private var tile: some View {
        switch style {
        case .tile:
            content
                .frame(width: side, height: side)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .accessibilityIdentifier(identifier)
        case .page:
            content
                .frame(maxWidth: .infinity)
                .frame(height: isLarge ? CataloguePictureView.pageHeightAtAccessibilitySizes : CataloguePictureView.pageHeight)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .accessibilityIdentifier(identifier)
        }
    }

    /// `catalogue-picture` when the picture is shown, `catalogue-picture-placeholder` for the tile; `catalogue-page-picture`
    /// and `catalogue-page-picture-placeholder` on the coffee page.
    private var identifier: String {
        let base = style == .page ? "catalogue-page-picture" : "catalogue-picture"
        return picture == nil ? "\(base)-placeholder" : base
    }

    @ViewBuilder
    private var content: some View {
        if let picture {
            Image(uiImage: picture)
                .resizable()
                .scaledToFill()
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
