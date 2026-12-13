import CoreGraphics
import CryptoKit
import Foundation

/// What a catalogue (CoffeeDB) coffee's picture made on the shelf, kept on the phone for at most 24 hours (M14-T59).
///
/// One entry per coffee, named by a hash of the coffee's id, with the picture's id inside. It holds the finished look
/// (`BagLookRecord`) and, where the look has no front (no label, a fallback, or a poor look), the whole picture decoded
/// small as JPEG. Nothing else: no name, no rating, no user id, no token.
struct CatalogueBagLookEntry: Codable, Equatable, Sendable {
    /// Raised when the entry's layout changes; an older entry is read as no entry.
    static let currentVersion = 1

    var version: Int
    /// The catalogue coffee the bag belongs to (`CatalogueCoffee` id).
    var coffeeID: String
    /// The picture the look was made from (the server's picture id). Not checked on a read (the cache is read before
    /// any network read); a fresh coffee answer with another picture id replaces the entry when the look is made again.
    var imageID: String
    /// When the look was made: the entry is no longer used 24 hours after this.
    var savedAt: Date
    /// The finished look, also a poor or a fallback one (`BagLookRecord.fallback`).
    var record: BagLookRecord
    /// The whole picture, JPEG at most `BagLookLibrary.shelfPhotoPixelSize` pixels on its longest side; nil when the look
    /// has a front to show.
    var photo: Data?

    init(coffeeID: String, imageID: String, savedAt: Date, record: BagLookRecord, photo: Data?) {
        version = CatalogueBagLookEntry.currentVersion
        self.coffeeID = coffeeID
        self.imageID = imageID
        self.savedAt = savedAt
        self.record = record
        self.photo = photo
    }
}

/// The phone's copy of the looks of CoffeeDB pictures (M14-T59). An exception to ADR 0072's memory-only rule, decided by
/// the owner on 2026-12-11 and recorded as its addendum: a look kept for at most `maxAge` (24 hours, the same limit as
/// the server's copy and CoffeeDB's way-back reference), in the app's Caches folder (the system may purge it), excluded
/// from backup, encrypted until the first unlock, never in the store, the outbox, a sync, an export or an API call.
///
/// Switched by `live`: on in Debug and TestFlight builds (a sandbox receipt, as the Test data screen), off in the App Store
/// build until the lawyer's check (`docs/design/privacy-lawyer-checklist.md`). When off, nothing is read or written.
///
/// Pure file work, no state: safe off the main actor.
struct CatalogueBagLookCache: Sendable {
    /// How long an entry is used after it was made.
    static let maxAge: TimeInterval = 24 * 60 * 60
    /// The most bytes the folder keeps; past it the oldest entries go first.
    static let defaultByteLimit = 30 * 1024 * 1024
    static let folderName = "CatalogueBagLooks"
    static let fileExtension = "bag"

    let directory: URL
    /// False: nothing is read or written (the App Store build).
    let isOn: Bool
    let byteLimit: Int
    let now: @Sendable () -> Date

    init(
        directory: URL,
        isOn: Bool = true,
        byteLimit: Int = CatalogueBagLookCache.defaultByteLimit,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.directory = directory
        self.isOn = isOn
        self.byteLimit = byteLimit
        self.now = now
    }

    /// The cache of the running app: `Library/Caches/CatalogueBagLooks`, switched on for Debug and TestFlight builds only
    /// (`TestDataGate`). Nil when the system has no Caches folder.
    static var live: CatalogueBagLookCache? {
        guard let directory = standardDirectory else {
            return nil
        }
        return CatalogueBagLookCache(directory: directory, isOn: TestDataGate.live.isOpen)
    }

    /// `Library/Caches/CatalogueBagLooks`, or nil without a Caches folder. Account deletion and sign-out remove it.
    static var standardDirectory: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appending(path: folderName, directoryHint: .isDirectory)
    }

    /// Deletes the whole folder, whatever the switch says (sign-out, account deletion).
    static func removeAll() {
        guard let directory = standardDirectory else {
            return
        }
        try? FileManager.default.removeItem(at: directory)
    }

    /// The file of `coffeeID`: a hash of the id, so the id is not a file name.
    func url(for coffeeID: String) -> URL {
        let digest = SHA256.hash(data: Data(coffeeID.utf8))
        let hex: String = digest.map { byte in String(format: "%02x", byte) }.joined()
        return directory.appending(path: "\(hex).\(CatalogueBagLookCache.fileExtension)", directoryHint: .notDirectory)
    }

    /// The kept entry of `coffeeID` when it is this version and not older than `maxAge`; nil otherwise. An expired, damaged
    /// or old entry is deleted on this read.
    func entry(for coffeeID: String) -> CatalogueBagLookEntry? {
        guard isOn else {
            return nil
        }
        let url = url(for: coffeeID)
        guard let data = try? Data(contentsOf: url) else {
            return nil
        }
        guard
            let entry = try? PropertyListDecoder().decode(CatalogueBagLookEntry.self, from: data),
            entry.version == CatalogueBagLookEntry.currentVersion,
            entry.coffeeID == coffeeID
        else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        let age = now().timeIntervalSince(entry.savedAt)
        guard age >= 0, age < CatalogueBagLookCache.maxAge else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        return entry
    }

    /// Keeps `entry` (replacing the one of its coffee), then trims the folder to `byteLimit`. Nothing is written when off.
    func write(_ entry: CatalogueBagLookEntry) {
        guard isOn else {
            return
        }
        do {
            let encoder = PropertyListEncoder()
            encoder.outputFormat = .binary
            let data = try encoder.encode(entry)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            var folder = directory
            var folderValues = URLResourceValues()
            folderValues.isExcludedFromBackup = true
            try folder.setResourceValues(folderValues)
            let file = url(for: entry.coffeeID)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
            var fileValues = URLResourceValues()
            fileValues.isExcludedFromBackup = true
            var fileURL = file
            try fileURL.setResourceValues(fileValues)
        } catch {
            return
        }
        trim()
    }

    /// Removes the entry of `coffeeID`.
    func remove(_ coffeeID: String) {
        try? FileManager.default.removeItem(at: url(for: coffeeID))
    }

    /// Deletes entries older than `maxAge`, then the oldest ones while the folder is over `byteLimit`.
    func trim() {
        guard isOn else {
            return
        }
        let keys: [URLResourceKey] = [.contentModificationDateKey, .fileSizeKey]
        let found = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys)) ?? []
        var files: [(url: URL, savedAt: Date, bytes: Int)] = []
        for file in found where file.pathExtension == CatalogueBagLookCache.fileExtension {
            let values = try? file.resourceValues(forKeys: Set(keys))
            let savedAt = values?.contentModificationDate ?? .distantPast
            if now().timeIntervalSince(savedAt) >= CatalogueBagLookCache.maxAge {
                try? FileManager.default.removeItem(at: file)
                continue
            }
            files.append((file, savedAt, values?.fileSize ?? 0))
        }
        var total = files.reduce(0) { $0 + $1.bytes }
        for file in files.sorted(by: { $0.savedAt < $1.savedAt }) where total > byteLimit {
            try? FileManager.default.removeItem(at: file.url)
            total -= file.bytes
        }
    }

    /// The bytes the folder holds now (tests and the trim).
    var totalBytes: Int {
        let keys: [URLResourceKey] = [.fileSizeKey]
        let found = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys)) ?? []
        return found.reduce(0) { total, file in
            total + ((try? file.resourceValues(forKeys: Set(keys)).fileSize) ?? 0)
        }
    }
}

extension CatalogueBagLookEntry {
    /// What a kept entry shows, by the rule of a made look (M14-T59): its look when it has a front and is not a fallback;
    /// otherwise nothing from the look and the whole picture on the stock bag. Nil inside the pair: the bag shows the stock
    /// bag.
    func shown(maxPixelSize: Int) -> (look: BagLook?, photo: CGImage?) {
        if let look = BagLook(record), look.label != nil, !look.isFallback {
            return (look, nil)
        }
        return (nil, photo.flatMap { BagLookMaker.decode($0, maxPixelSize: maxPixelSize) })
    }
}
