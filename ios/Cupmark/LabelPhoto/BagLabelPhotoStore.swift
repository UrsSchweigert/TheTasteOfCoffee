import Foundation
import os

/// The size of the device's own copy of a label photo (M2-T129): only shown on the bag screen, at about the size of a
/// bag on the title screen's shelf (at most about 140 points), so 1024 pixels on the longest side is more than a 3x
/// screen needs, and the copy stays small. Written by `LabelPhotoEncoder`, so it is redrawn pixels without metadata,
/// like every photo the app keeps.
enum BagLabelPhotoLimits {
    static let encoding = LabelPhotoEncoder.Limits(
        maxPixelSize: 1024,
        maxBytes: 512 * 1024,
        qualities: [0.8, 0.7, 0.6, 0.5, 0.4]
    )
}

/// The person's own label photos of their bags (M2-T129), on the device only: one JPEG per shelf entry, named by the
/// entry's local id (`<UUID>.jpg`), in `Application Support/LabelPhotos/<account id>/Bags/` (`LabelPhotoFolders.bags`).
///
/// - A file is either the smaller second copy of the label photo taken while adding the bag (whose upload is the one
///   of M2-T24 and M2-T25, unchanged), or a photo taken on the stored bag's screen (M2-T166), which is never uploaded.
///   Nothing here is uploaded, queued, synced or exported, and it is never shown to anyone else.
/// - The link to the bag is the file name alone, so the store schema is unchanged: a bag without a file (every bag
///   added before M2-T129) simply has no own photo.
/// - Excluded from the device backup, folder and file, like the rest of `LabelPhotos` (M2-T129 decision: the photo
///   switch in Settings is about brew photos, and a copy missing after a restore only means the bag screen falls back
///   to the catalogue picture). Readable only while the device is unlocked (`.completeFileProtection`).
/// - Written to a hidden temporary file and moved to its name, so a file with a bag's name is always complete.
///
/// Pure file work, no state: safe off the main actor.
struct BagLabelPhotoStore: Sendable {
    static let fileExtension = "jpg"
    /// The ending of a temporary file; a sweep deletes one an ended app left.
    static let temporarySuffix = ".partial"

    private static let logger = Logger(subsystem: "Cupmark", category: "LabelPhoto")

    let directory: URL

    init(directory: URL) {
        self.directory = directory
    }

    /// The file name of the bag with local id `entry`.
    static func fileName(of entry: UUID) -> String {
        "\(entry.uuidString).\(fileExtension)"
    }

    /// The bag a file name belongs to; nil for any other name (temporary files included).
    static func entry(ofFileName name: String) -> UUID? {
        let suffix = ".\(fileExtension)"
        guard name.hasSuffix(suffix) else {
            return nil
        }
        let stem = String(name.dropLast(suffix.count))
        guard let id = UUID(uuidString: stem), id.uuidString == stem else {
            return nil
        }
        return id
    }

    /// The file of the bag `entry`, whether it is there or not.
    func url(of entry: UUID) -> URL {
        directory.appending(path: BagLabelPhotoStore.fileName(of: entry), directoryHint: .notDirectory)
    }

    /// The file of the bag `entry` when there is one; nil otherwise.
    func existingFile(of entry: UUID) -> URL? {
        let url = url(of: entry)
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false), isDirectory: &isDirectory), !isDirectory.boolValue else {
            return nil
        }
        return url
    }

    /// Encodes `jpeg` (a label photo as the encoder made it for the upload) to the bag size and writes it as the photo
    /// of `entry`, replacing one it had. On failure nothing of this call is left. Call it off the main actor.
    func write(labelPhoto jpeg: Data, for entry: UUID) throws {
        let small = try LabelPhotoEncoder.encode(jpeg, limits: BagLabelPhotoLimits.encoding)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        BagLabelPhotoStore.excludeFromBackup(directory)
        let temporary = directory.appending(
            path: ".\(UUID().uuidString)\(BagLabelPhotoStore.temporarySuffix)",
            directoryHint: .notDirectory
        )
        let target = url(of: entry)
        do {
            try small.data.write(to: temporary, options: [.withoutOverwriting, .completeFileProtection])
            if FileManager.default.fileExists(atPath: target.path(percentEncoded: false)) {
                _ = try FileManager.default.replaceItemAt(target, withItemAt: temporary)
            } else {
                try FileManager.default.moveItem(at: temporary, to: target)
            }
            BagLabelPhotoStore.excludeFromBackup(target)
        } catch {
            try? FileManager.default.removeItem(at: temporary)
            // A fixed message only: no path, no account id.
            BagLabelPhotoStore.logger.error("A bag's label photo could not be written.")
            throw error
        }
    }

    /// Deletes the photo of `entry`. One that is not there changes nothing.
    func remove(_ entry: UUID) {
        try? FileManager.default.removeItem(at: url(of: entry))
    }

    /// The bags that have a photo file.
    func entries() -> Set<UUID> {
        Set(entryNames().compactMap(BagLabelPhotoStore.entry(ofFileName:)))
    }

    /// Deletes everything in the folder but the photos of `live`: photos of bags that are gone and temporary files an
    /// ended app left. Returns how many entries went.
    @discardableResult
    func removeAll(except live: Set<UUID>) -> Int {
        var removed = 0
        for name in entryNames() {
            if let entry = BagLabelPhotoStore.entry(ofFileName: name), live.contains(entry) {
                continue
            }
            do {
                try FileManager.default.removeItem(at: directory.appending(path: name, directoryHint: .notDirectory))
                removed += 1
            } catch {
                BagLabelPhotoStore.logger.error("A bag's label photo no bag lists could not be deleted.")
            }
        }
        return removed
    }

    private func entryNames() -> [String] {
        let urls = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return urls.map(\.lastPathComponent)
    }

    private static func excludeFromBackup(_ url: URL) {
        var target = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        do {
            try target.setResourceValues(values)
        } catch {
            // A fixed message only: no path, no account id.
            logger.error("Could not exclude a bag's label photo from backups.")
        }
    }
}
