import Foundation

// The shop's picture of a bag added from a deal (ADR 0124 point 4). One JPEG per bag, named by the bag's local id, in
// `Application Support/LabelPhotos/<account id>/ShopPictures/` (`LabelPhotoFolders.shopPictures`), with the protection of
// the own photos (`BagLabelPhotoStore`: readable only while the device is unlocked, excluded from the device backup,
// redrawn without metadata). It is not the bag's own photo: it ranks last among the bag's pictures
// (`BagPackagePhotoSource`), so a catalogue picture that appears later takes over by itself.
//
// It goes with its bag on every path the own photo goes (`removeBagLabelPhotosOfSavedChanges`, the sweep at every store
// open, account deletion and "Remove Data of Other Accounts" with the account's label photo folder). It is never put in
// the label photo queue, a contribution, a request, the export or a log.

extension AccountStore {
    /// The shop's picture of the bag with `entryLocalID`, nil when it has none.
    func bagShopPictureFile(ofShelfEntry entryLocalID: UUID) -> URL? {
        bagShopPictures?.existingFile(of: entryLocalID)
    }
}

@MainActor
enum DealBagPictureKeeper {
    /// Reads the deal's picture (`read`: our API or the kept copy) and keeps it for the bag `entry`, written off the main
    /// actor. A bag that is gone by the time the file is written loses it again at once. False when no picture was kept;
    /// the bag is saved either way.
    @discardableResult
    static func keep(
        _ fill: DealBagFill,
        forShelfEntry entry: UUID,
        in store: AccountStore,
        read: @MainActor (String) async -> Data?
    ) async -> Bool {
        guard let files = store.bagShopPictures, let data = await read(fill.imageID) else {
            return false
        }
        let written = await Task.detached(priority: .utility) { () -> Bool in
            do {
                try files.write(labelPhoto: data, for: entry)
                return true
            } catch {
                // `BagLabelPhotoStore` logged a fixed message.
                return false
            }
        }.value
        guard written else {
            return false
        }
        guard ((try? store.liveShelfEntryIDs()) ?? []).contains(entry) else {
            files.remove(entry)
            return false
        }
        // The bag's look is settled again, now with one more picture to make it from.
        store.lookLibrary?.photoChanged(of: entry)
        NotificationCenter.default.post(name: AccountStore.bagLabelPhotoDidChangeNotification, object: store)
        return true
    }
}
