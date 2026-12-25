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

    /// The sources to try, in this order (ADR 0069 point 2): the own photo, then the curated picture, then the Open Food
    /// Facts picture. Empty: the bag has no photo. `catalogueImageID` is only passed for a bean whose Open Food Facts
    /// data is shown (a pending hit that waits for the user's confirmation is not, `StoredBean.showsOpenFoodFactsText`);
    /// `curatedImageID` is the picture of the bean's published curated entry. An id that is not a contract id is
    /// never used.
    static func candidates(ownPhoto: URL?, curatedImageID: String? = nil, catalogueImageID: String?) -> [BagPackagePhotoSource] {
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
            curatedImageID: bean?.isFromCatalogueCoffee == true ? nil : bean?.curated?.imageId,
            catalogueImageID: bean?.showsOpenFoodFactsText == true ? bean?.openFoodFactsImageID : nil
        )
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
