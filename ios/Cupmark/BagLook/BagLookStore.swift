import Foundation
import os

/// The cache of the pictures made from the bags' photos (M2-T156): one file per shelf entry, `<UUID>.look`, in
/// `Application Support/LabelPhotos/<account id>/Looks/` (`LabelPhotoFolders.looks`).
///
/// - A cache on this device only: it is never uploaded, synced or exported, and is excluded from the device backup.
///   Everything in it can be made again from the photo.
/// - It goes with its bag, when the bag's photo changes and with the account (`AccountStore+BagLabelPhotos.swift`,
///   `LabelPhotoFolders`).
///
/// Pure file work, no state: safe off the main actor.
struct BagLookStore: Sendable {
    static let fileExtension = "look"

    private static let logger = Logger(subsystem: "Cupmark", category: "BagLook")

    let directory: URL

    init(directory: URL) {
        self.directory = directory
    }

    func url(of entry: UUID) -> URL {
        directory.appending(path: "\(entry.uuidString).\(BagLookStore.fileExtension)", directoryHint: .notDirectory)
    }

    /// The kept result of `entry`; nil without one, for one that cannot be read and for one of an older version.
    func record(of entry: UUID) -> BagLookRecord? {
        guard let data = try? Data(contentsOf: url(of: entry)),
              let record = try? PropertyListDecoder().decode(BagLookRecord.self, from: data),
              record.version == BagLookRecord.currentVersion else {
            return nil
        }
        return record
    }

    /// Keeps `record` as the result of `entry`. A failure is logged with a fixed message: the result is then made
    /// again next time.
    func write(_ record: BagLookRecord, for entry: UUID) {
        do {
            let encoder = PropertyListEncoder()
            encoder.outputFormat = .binary
            let data = try encoder.encode(record)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var folder = directory
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
            try data.write(to: url(of: entry), options: [.atomic, .completeFileProtection])
        } catch {
            BagLookStore.logger.error("A bag's pictures could not be kept.")
        }
    }

    func remove(_ entry: UUID) {
        try? FileManager.default.removeItem(at: url(of: entry))
    }

    /// Deletes everything in the folder but the results of `live`.
    func removeAll(except live: Set<UUID>) {
        let keep = Set(live.map { url(of: $0).lastPathComponent })
        let found = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        for file in found where !keep.contains(file.lastPathComponent) {
            try? FileManager.default.removeItem(at: directory.appending(path: file.lastPathComponent, directoryHint: .notDirectory))
        }
    }
}
