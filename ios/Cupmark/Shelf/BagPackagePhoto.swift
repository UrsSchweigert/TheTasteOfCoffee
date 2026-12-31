import CoreGraphics
import Foundation

/// Where the package photo of a bag comes from (M2-T129, owner 2026-12-03). The bag screen no longer shows the photo
/// itself (M2-T177): the bag look is made from the first source (`BagLookLibrary`), and the model that loaded the
/// photo for the screen is gone (M2-T196).
enum BagPackagePhotoSource: Equatable, Hashable, Sendable {
    /// The person's own label photo of this bag, kept on the device (`BagLabelPhotoStore`). Never shown to anyone else.
    case own(URL)
    /// A catalogue picture of the bean, loaded through our API only (`GET /catalogue_images/{image_id}`, ADR 0011): the
    /// picture of its published curated entry (ADR 0069), or the Open Food Facts picture, credited on the Sources page of
    /// Settings (M2-T146). A new picture always has a new id, so another id is another source and its look is made again.
    case catalogue(ResourceID)
    /// The shop's picture of a bag added from a deal (ADR 0124 point 4), kept on the device only (`bagShopPictures`):
    /// the last source, so any picture of the bag's own or of the catalogue wins over it.
    case shop(URL)

    /// The file a look is made from, for the own photo and the shop's picture; nil for a catalogue picture.
    var file: URL? {
        switch self {
        case .own(let url), .shop(let url): url
        case .catalogue: nil
        }
    }

    /// The sources to try, in this order (ADR 0069 point 2, ADR 0124 point 4): the own photo, then the curated picture,
    /// then the Open Food Facts picture, then the shop's picture. Empty: the bag has no photo. `catalogueImageID` is only
    /// passed for a bean whose Open Food Facts data is shown (a pending hit that waits for the user's confirmation is
    /// not, `StoredBean.showsOpenFoodFactsText`); `curatedImageID` is the picture of the bean's published curated entry.
    /// An id that is not a contract id is never used.
    static func candidates(
        ownPhoto: URL?,
        curatedImageID: String? = nil,
        catalogueImageID: String?,
        shopPicture: URL? = nil
    ) -> [BagPackagePhotoSource] {
        var sources: [BagPackagePhotoSource] = []
        if let ownPhoto {
            sources.append(.own(ownPhoto))
        }
        if let curatedImageID, let id = ResourceID(curatedImageID) {
            sources.append(.catalogue(id))
        }
        if let catalogueImageID, let id = ResourceID(catalogueImageID), !sources.contains(.catalogue(id)) {
            sources.append(.catalogue(id))
        }
        if let shopPicture {
            sources.append(.shop(shopPicture))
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
        let isCatalogueCoffee = bean?.isFromCatalogueCoffee == true
        return candidates(
            ownPhoto: store.bagLabelPhotoFile(ofShelfEntry: entryLocalID),
            curatedImageID: isCatalogueCoffee ? nil : bean?.curated?.imageId,
            catalogueImageID: bean?.showsOpenFoodFactsText == true ? bean?.openFoodFactsImageID : nil,
            // A catalogue coffee's picture is read on its own path (`BagLookLibrary`), which falls back to the shop's.
            shopPicture: isCatalogueCoffee ? nil : store.bagShopPictureFile(ofShelfEntry: entryLocalID)
        )
    }

    /// The shop's picture of a bag of a catalogue coffee (ADR 0124 point 4), for when the coffee shows no picture of its
    /// own; nil for any other bag, and for one with an own photo.
    @MainActor
    static func shopFallback(ofShelfEntry entryLocalID: UUID, in store: AccountStore) -> BagPackagePhotoSource? {
        guard let entry = try? store.shelfEntry(localID: entryLocalID), entry.syncState != .pendingDelete,
              entry.bean?.isFromCatalogueCoffee == true, store.bagLabelPhotoFile(ofShelfEntry: entryLocalID) == nil,
              let file = store.bagShopPictureFile(ofShelfEntry: entryLocalID) else {
            return nil
        }
        return .shop(file)
    }
}

/// The size of the package photo: the size of a bag on the title screen's shelf (owner, M2-T129), from the same
/// numbers (`HomeSceneLayout`) for a screen of the same size. The photo is fitted into it, never cropped.
enum BagPackagePhotoSize {
    /// `screen` is the size of the screen (the safe areas included), as the title screen measures it.
    static func bagSize(screen: CGSize) -> CGSize {
        let layout = layout(screen: screen)
        return CGSize(width: layout.bagWidth, height: layout.bagHeight)
    }

    /// The shelf's numbers for a screen of this size: the bag screen draws its bag with them (M7-T108).
    static func layout(screen: CGSize) -> HomeSceneLayout {
        let rowWidth = max(screen.width - 2 * HomeRecentPhotosLayout.listMargin, 0)
        return HomeSceneLayout(width: rowWidth, screenHeight: screen.height)
    }

    /// The pixels to decode for a bag of `size` at `displayScale`: its longest side.
    static func pixelSize(for size: CGSize, displayScale: CGFloat) -> Int {
        Int((max(size.width, size.height) * max(displayScale, 1)).rounded(.up))
    }
}
