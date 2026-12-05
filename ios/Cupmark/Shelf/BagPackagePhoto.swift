import ImageIO
import Observation
import SwiftUI

/// Where the package photo of the bag screen comes from (M2-T129, owner 2026-12-03).
enum BagPackagePhotoSource: Equatable, Hashable, Sendable {
    /// The person's own label photo of this bag, kept on the device (`BagLabelPhotoStore`). Never shown to anyone else.
    case own(URL)
    /// The Open Food Facts picture of the bean, loaded through our API only (`GET /catalogue_images/{image_id}`,
    /// ADR 0011), credited on the Sources page of Settings (M2-T146).
    case catalogue(ResourceID)

    /// The sources to try, in this order: the own photo, then the catalogue picture. Empty: the bag has no photo.
    /// `catalogueImageID` is only passed for a bean whose Open Food Facts data is shown (a pending hit that waits for
    /// the user's confirmation is not, `StoredBean.showsOpenFoodFactsText`); an id that is not a contract id is
    /// never used.
    static func candidates(ownPhoto: URL?, catalogueImageID: String?) -> [BagPackagePhotoSource] {
        var sources: [BagPackagePhotoSource] = []
        if let ownPhoto {
            sources.append(.own(ownPhoto))
        }
        if let catalogueImageID, let id = ResourceID(catalogueImageID) {
            sources.append(.catalogue(id))
        }
        return sources
    }

    /// The candidates of the stored bag `entryLocalID`; empty for a bag that is gone or removed.
    @MainActor
    static func candidates(ofShelfEntry entryLocalID: UUID, in store: AccountStore) -> [BagPackagePhotoSource] {
        guard let entry = try? store.shelfEntry(localID: entryLocalID), entry.syncState != .pendingDelete else {
            return []
        }
        let bean = entry.bean
        return candidates(
            ownPhoto: store.bagLabelPhotoFile(ofShelfEntry: entryLocalID),
            catalogueImageID: bean?.showsOpenFoodFactsText == true ? bean?.openFoodFactsImageID : nil
        )
    }
}

/// The size of the package photo: the size of a bag on the title screen's shelf (owner, M2-T129), from the same
/// numbers (`HomeSceneLayout`) for a screen of the same size. The photo is fitted into it, never cropped.
enum BagPackagePhotoSize {
    /// `screen` is the size of the screen (the safe areas included), as the title screen measures it.
    static func bagSize(screen: CGSize) -> CGSize {
        let rowWidth = max(screen.width - 2 * HomeRecentPhotosLayout.listMargin, 0)
        let layout = HomeSceneLayout(width: rowWidth, screenHeight: screen.height)
        return CGSize(width: layout.bagWidth, height: layout.bagHeight)
    }

    /// The pixels to decode for a bag of `size` at `displayScale`: its longest side.
    static func pixelSize(for size: CGSize, displayScale: CGFloat) -> Int {
        Int((max(size.width, size.height) * max(displayScale, 1)).rounded(.up))
    }
}

/// The package photo of one stored bag (M2-T129): tries the sources in order (`BagPackagePhotoSource.candidates`) and
/// shows the first that can be read; an own photo that cannot be read falls back to the catalogue picture, and with
/// neither the bag shows none, without an error.
@MainActor
@Observable
final class BagPackagePhotoModel {
    /// What is on the screen.
    struct Shown: Sendable {
        let source: BagPackagePhotoSource
        let thumbnail: BrewPhotoThumbnails.Thumbnail

        var isOwn: Bool {
            if case .own = source {
                return true
            }
            return false
        }
    }

    /// What `load` reads with. The live one reads the own file with ImageIO and the catalogue picture through the API.
    struct Readers {
        var own: @Sendable (URL, Int) async -> BrewPhotoThumbnails.Thumbnail?
        var catalogue: @MainActor (ResourceID) async -> Data?

        static func live(client: APIClient?) -> Readers {
            Readers(
                own: { url, pixels in
                    await BrewPhotoThumbnails.load(url, maxPixelSize: pixels)
                },
                catalogue: { id in
                    guard let client else {
                        return nil
                    }
                    return try? await client.catalogueImage(id)
                }
            )
        }
    }

    let entryLocalID: UUID
    let store: AccountStore
    /// The sources of the bag now, in order.
    private(set) var candidates: [BagPackagePhotoSource] = []
    /// Raised when the own photo was written again with the same name, so it is read again.
    private(set) var revision = 0
    private(set) var shown: Shown?

    init(entryLocalID: UUID, store: AccountStore) {
        self.entryLocalID = entryLocalID
        self.store = store
        candidates = BagPackagePhotoSource.candidates(ofShelfEntry: entryLocalID, in: store)
    }

    /// Reads the sources again (after a save, or a photo written). What is shown changes in `load`.
    func reload(photoChanged: Bool = false) {
        candidates = BagPackagePhotoSource.candidates(ofShelfEntry: entryLocalID, in: store)
        if photoChanged {
            revision += 1
        }
        // A removed own photo leaves the screen at once, not only after the next source loaded (M2-T166).
        if let shown, shown.isOwn, !candidates.contains(shown.source) {
            self.shown = nil
        }
    }

    /// Shows the first source that can be read, at `pixelSize` on its longest side; none when no source can.
    func load(pixelSize: Int, readers: Readers) async {
        for source in candidates {
            switch source {
            case .own(let url):
                if let thumbnail = await readers.own(url, pixelSize) {
                    shown = Shown(source: source, thumbnail: thumbnail)
                    return
                }
            case .catalogue(let id):
                if let data = await readers.catalogue(id),
                   let thumbnail = await BagPackagePhotoModel.downsample(data, maxPixelSize: pixelSize) {
                    shown = Shown(source: source, thumbnail: thumbnail)
                    return
                }
            }
            if Task.isCancelled {
                return
            }
        }
        shown = nil
    }

    /// A thumbnail of image bytes, made off the main actor; nil when they are not an image.
    nonisolated static func downsample(_ data: Data, maxPixelSize: Int) async -> BrewPhotoThumbnails.Thumbnail? {
        await Task.detached(priority: .utility) { () -> BrewPhotoThumbnails.Thumbnail? in
            let sourceOptions: [String: Any] = [kCGImageSourceShouldCache as String: false]
            guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else {
                return nil
            }
            let options: [String: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways as String: true,
                kCGImageSourceCreateThumbnailWithTransform as String: true,
                kCGImageSourceShouldCacheImmediately as String: true,
                kCGImageSourceThumbnailMaxPixelSize as String: maxPixelSize,
            ]
            guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
                return nil
            }
            return BrewPhotoThumbnails.Thumbnail(image: image)
        }.value
    }
}

/// The package photo left of the bag's name (M2-T129), at most the size of a bag on the title screen's shelf, fitted
/// and with rounded corners. Nothing while there is none (so the name keeps the whole width). Read by VoiceOver as an
/// image with what it is: the person's own photo, or the product photo from Open Food Facts. The screen loads it
/// (`loadsPackagePhoto`), since a view with nothing to show does not run a task of its own.
struct BagPackagePhotoView: View {
    let model: BagPackagePhotoModel
    let size: CGSize
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        if let shown = model.shown, size.width > 0, size.height > 0 {
            Image(decorative: shown.thumbnail.image, scale: displayScale)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: size.width, maxHeight: size.height)
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .accessibilityElement()
                .accessibilityAddTraits(.isImage)
                .accessibilityLabel(Text(shown.isOwn ? L10n.shelfEntryPackagePhotoOwn : L10n.openFoodFactsImageAccessibility))
                .accessibilityIdentifier(shown.isOwn ? "shelf-entry-package-photo-own" : "shelf-entry-package-photo-catalogue")
        }
    }
}

/// Loads the package photo of `model` at `size` whenever its sources, its revision or the size change.
private struct PackagePhotoLoading: ViewModifier {
    let model: BagPackagePhotoModel?
    let size: CGSize
    @Environment(\.apiClient) private var apiClient
    @Environment(\.displayScale) private var displayScale

    private struct LoadKey: Equatable {
        let candidates: [BagPackagePhotoSource]
        let revision: Int
        let pixels: Int
    }

    func body(content: Content) -> some View {
        let pixels = BagPackagePhotoSize.pixelSize(for: size, displayScale: displayScale)
        return content
            .task(id: model.map { model in LoadKey(candidates: model.candidates, revision: model.revision, pixels: pixels) }) {
                guard let model, pixels > 0 else {
                    return
                }
                await model.load(pixelSize: pixels, readers: .live(client: apiClient))
            }
    }
}

extension View {
    /// Loads the bag's package photo (M2-T129); nil: nothing to load.
    func loadsPackagePhoto(_ model: BagPackagePhotoModel?, size: CGSize) -> some View {
        modifier(PackagePhotoLoading(model: model, size: size))
    }
}
