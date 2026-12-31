import Foundation
import SwiftData
import os

private let bagLabelPhotoLogger = Logger(subsystem: "Cupmark", category: "LabelPhoto")

/// The bags' own photos (M2-T129, M2-T166): which bag has one, and when it goes. The files are `BagLabelPhotoStore`'s;
/// no record in the store lists them (the schema is unchanged), the bag's local id is the file name.
///
/// A photo goes with its bag on every path that takes the bag off the device, and when the bag is put on another bean
/// (the photo would show the wrong package):
/// - the user's removal (`markDeleted`, also when the bag stays `pendingDelete`), a sync removal (`deleteFromDevice`:
///   the engine, the pull, a discarded sync issue), the user's bean change (`ShelfEntryEditorModel`) and a bean change
///   pulled from another device stage it (`stageBagLabelPhotoRemoval`); `save()` deletes the file after a successful
///   save, a failed write forgets it (`writeApart`, or `resetContext` in a sync store);
/// - the sweep at every store open (`sweepBagLabelPhotos`, `SyncHost`) deletes the photos of bags that are gone or
///   removed, so a file left by an app ended in between goes too;
/// - account deletion and "Remove Data of Other Accounts" delete the whole label photo folder of the account
///   (`LabelPhotoFolders`).
extension AccountStore {
    /// Posted on the main actor after a bag's own photo was written (M2-T129) or removed on its own (M2-T166), with
    /// the store as its object. A removal that goes with the bag or its coffee follows a save instead, which posts
    /// `didSaveNotification`.
    static let bagLabelPhotoDidChangeNotification = Notification.Name("app.cupmark.AccountStore.bagLabelPhotoDidChange")

    /// The own label photo of the bag with `entryLocalID`, nil when it has none (also for every bag added before
    /// M2-T129) or the store has no photo folder.
    func bagLabelPhotoFile(ofShelfEntry entryLocalID: UUID) -> URL? {
        bagLabelPhotos?.existingFile(of: entryLocalID)
    }

    /// The bag's own photo goes after the next successful save. Does not save.
    func stageBagLabelPhotoRemoval(ofShelfEntry entryLocalID: UUID) {
        bagLabelPhotosToRemove.insert(entryLocalID)
    }

    /// Deletes the photos `stageBagLabelPhotoRemoval` named. Called by `save()` only, after a successful save.
    func removeBagLabelPhotosOfSavedChanges() {
        guard !bagLabelPhotosToRemove.isEmpty else {
            return
        }
        let entries = bagLabelPhotosToRemove
        bagLabelPhotosToRemove.removeAll()
        for entry in entries {
            bagLabelPhotos?.remove(entry)
            // The shop's picture of a bag added from a deal (ADR 0124) goes the same way.
            bagShopPictures?.remove(entry)
            // The pictures made from the bag's photo (M2-T156) go with it.
            bagLooks?.remove(entry)
            bagLabelPhotoRemovalCounts[entry, default: 0] += 1
        }
    }

    /// The local ids of the bags on the device that are not removed: the bags that may have an own photo.
    func liveShelfEntryIDs() throws -> Set<UUID> {
        let removed = SyncState.pendingDelete.rawValue
        let entries = try context.fetch(FetchDescriptor<StoredShelfEntry>(
            predicate: #Predicate<StoredShelfEntry> { entry in entry.syncStateRaw != removed }
        ))
        return Set(entries.map(\.localID))
    }

    /// A mark of the photo removals of `entries` that went with saved changes (a coffee change saved or pulled, the
    /// bag removed). A photo taken before the mark changed is of the old package and is not kept.
    func bagLabelPhotoRemovalMark(ofShelfEntries entries: [UUID]) -> [UUID: Int] {
        var mark: [UUID: Int] = [:]
        for entry in entries {
            mark[entry] = bagLabelPhotoRemovalCounts[entry, default: 0]
        }
        return mark
    }

    /// Deletes the photos of bags that are gone or removed, and temporary files an ended app left (at every store
    /// open, `SyncHost`). If the bags cannot be read, nothing is deleted. Returns how many files went.
    @discardableResult
    func sweepBagLabelPhotos() -> Int {
        guard bagLabelPhotos != nil || bagLooks != nil || bagShopPictures != nil else {
            return 0
        }
        let live: Set<UUID>
        do {
            live = try liveShelfEntryIDs()
        } catch {
            bagLabelPhotoLogger.error("The bag photo sweep could not read the bags; no file was deleted.")
            return 0
        }
        bagLooks?.removeAll(except: live)
        let shopPictures = bagShopPictures?.removeAll(except: live) ?? 0
        return (bagLabelPhotos?.removeAll(except: live) ?? 0) + shopPictures
    }
}

/// Keeps a photo as a bag's own photo: the label photo the person took while adding a bag (M2-T129), or one taken
/// or removed on the stored bag's screen (M2-T166). Encoded to the bag size and written off the main actor, for each
/// bag that is still on the device afterwards. Nothing here is sent, queued or put in the outbox: the upload of the
/// label photo of the add flow (M2-T24, M2-T25) is separate and unchanged, and a photo from the bag screen has none.
@MainActor
enum BagLabelPhotoKeeper {
    /// Writes `jpeg` (the label photo as encoded for the upload) as the own photo of each of `entries`. A bag that is
    /// gone or removed by the time the file is written loses it again at once, and so does a bag whose photo went with
    /// a saved change since `mark` (`bagLabelPhotoRemovalMark` when the photo was taken; nil takes it now): a coffee
    /// change saved or pulled meanwhile would otherwise keep the old package's photo (review of M2-T166). Every coffee
    /// change stages the photo's removal, so the mark sees it; a bean merged by sync is the same coffee and does not
    /// count. Returns the bags that have the photo. A failure is logged with a fixed message and leaves the bag without one (the bag
    /// screen falls back).
    @discardableResult
    static func keep(
        _ jpeg: Data,
        forShelfEntries entries: [UUID],
        mark: [UUID: Int]? = nil,
        in store: AccountStore
    ) async -> Set<UUID> {
        guard let files = store.bagLabelPhotos, !entries.isEmpty else {
            return []
        }
        let before = mark ?? store.bagLabelPhotoRemovalMark(ofShelfEntries: entries)
        let written = await Task.detached(priority: .utility) { () -> Set<UUID> in
            var written = Set<UUID>()
            for entry in entries {
                do {
                    try files.write(labelPhoto: jpeg, for: entry)
                    written.insert(entry)
                } catch {
                    // `BagLabelPhotoStore` logged it.
                }
            }
            return written
        }.value
        // The bag may have been removed while the file was written: then the photo goes with it now.
        let live = (try? store.liveShelfEntryIDs()) ?? written
        let after = store.bagLabelPhotoRemovalMark(ofShelfEntries: Array(written))
        let kept = written.intersection(live).filter { entry in before[entry, default: 0] == after[entry, default: 0] }
        for entry in written where !kept.contains(entry) {
            files.remove(entry)
        }
        // Another photo: the pictures made from the one before (M2-T156) go.
        for entry in kept {
            store.bagLooks?.remove(entry)
            store.lookLibrary?.photoChanged(of: entry)
        }
        // Also after a file was written and removed again: a screen that read it meanwhile reads again.
        if !written.isEmpty {
            NotificationCenter.default.post(name: AccountStore.bagLabelPhotoDidChangeNotification, object: store)
        }
        return kept
    }

    /// Removes the own photo of the bag `entry` at once (M2-T166), with the pictures made from it. The bag, its coffee
    /// and the outbox are not touched.
    static func remove(forShelfEntry entry: UUID, in store: AccountStore) {
        guard let files = store.bagLabelPhotos else {
            return
        }
        files.remove(entry)
        store.bagLooks?.remove(entry)
        store.lookLibrary?.photoChanged(of: entry)
        NotificationCenter.default.post(name: AccountStore.bagLabelPhotoDidChangeNotification, object: store)
    }
}
