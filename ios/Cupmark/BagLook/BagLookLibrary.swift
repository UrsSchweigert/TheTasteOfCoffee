import CryptoKit
import Foundation
import Observation
import UIKit

/// Which photo a look is made from (M2-T156): the first source of the bag screen's package photo (M2-T129).
enum BagLookSource {
    /// What names the photo in the cache: the contents of the own photo (so another photo under the same file name is
    /// another source), or the id of the catalogue picture.
    static func key(of source: BagPackagePhotoSource, ownData: Data?) -> String {
        switch source {
        case .own:
            let digest = SHA256.hash(data: ownData ?? Data())
            let hex: String = digest.map { byte in String(format: "%02x", byte) }.joined()
            return "own:\(hex)"
        case .catalogue(let id):
            return "catalogue:\(id.rawValue)"
        }
    }
}

/// The looks of one store's bags (M2-T156): read from the cache or made from the photo, one at a time and off the main
/// actor, and held in memory for the shelf and the bag screen, which only draw them.
@MainActor
@Observable
final class BagLookLibrary {
    /// The looks to draw, by the bag's local id. A bag without one looks as always.
    private(set) var looks: [UUID: BagLook] = [:]

    @ObservationIgnored private weak var store: AccountStore?
    @ObservationIgnored private let files: BagLookStore?
    @ObservationIgnored private let maker: BagLookMaker
    /// The source key each bag was last settled with.
    @ObservationIgnored private var keys: [UUID: String] = [:]
    /// The source keys whose work could not run this time: not tried again until `retryFailed()`, so a save or a page
    /// of the shelf repeats no work.
    @ObservationIgnored private var failed: Set<String> = []
    /// The source keys whose picture did not load (M7-T108), with the time from which a refresh asks again: the
    /// pictures may be switched off on the server and come on later, with the app still open. One request per key and
    /// pause at most, so nothing loops.
    @ObservationIgnored private var loadRetries: [String: Date] = [:]
    @ObservationIgnored private let now: () -> Date
    /// How long a picture that did not load is left alone.
    static let loadRetryPause: TimeInterval = 60
    @ObservationIgnored private var queue: [UUID] = []
    @ObservationIgnored private var worker: Task<Void, Never>?
    @ObservationIgnored private var client: APIClient?
    @ObservationIgnored private var isStopped = false

    init(store: AccountStore, files: BagLookStore?, maker: BagLookMaker, now: @escaping () -> Date = { Date() }) {
        self.store = store
        self.files = files
        self.maker = maker
        self.now = now
    }

    func look(of entry: UUID) -> BagLook? {
        looks[entry]
    }

    /// Brings the looks of `entries` up to date, in their order. Returns at once; `waitUntilIdle()` waits.
    /// `client` loads a catalogue picture, only for a bag without an own photo and without a kept result.
    func refresh(_ entries: [UUID], client: APIClient?) {
        guard !isStopped, files != nil else {
            return
        }
        if let client {
            self.client = client
        }
        for entry in entries where !queue.contains(entry) {
            queue.append(entry)
        }
        guard worker == nil, !queue.isEmpty else {
            return
        }
        worker = Task { [weak self] in
            await self?.work()
        }
    }

    /// Lets the next `refresh` try again what failed: when the app comes to the foreground (a new start has a new
    /// library).
    func retryFailed() {
        failed = []
        loadRetries = [:]
    }

    func waitUntilIdle() async {
        await worker?.value
    }

    /// The store was closed (sign-out, account deletion): nothing more is made or written.
    func stop() {
        isStopped = true
        queue = []
        worker?.cancel()
        looks = [:]
        keys = [:]
    }

    private func work() async {
        while !isStopped, !queue.isEmpty {
            let entry = queue.removeFirst()
            await settle(entry)
        }
        worker = nil
    }

    private func forget(_ entry: UUID) {
        keys[entry] = nil
        if looks[entry] != nil {
            looks[entry] = nil
        }
    }

    private func settle(_ entry: UUID) async {
        guard let store, let files else {
            return
        }
        // Only the first source, as the bag screen shows it: a poor own photo does not fall back to another picture.
        guard let source = BagPackagePhotoSource.candidates(ofShelfEntry: entry, in: store).first else {
            files.remove(entry)
            forget(entry)
            return
        }
        var ownData: Data?
        if case .own(let url) = source {
            ownData = await Task.detached(priority: .utility) { try? Data(contentsOf: url) }.value
        }
        let key = BagLookSource.key(of: source, ownData: ownData)
        if keys[entry] == key {
            return
        }
        // Another photo than before: the old pictures would show the wrong package.
        forget(entry)
        if failed.contains(key) {
            return
        }
        if let retryAt = loadRetries[key], now() < retryAt {
            return
        }
        let kept = await Task.detached(priority: .utility) { () -> (BagLookRecord, BagLook?)? in
            guard let record = files.record(of: entry), record.source == key else {
                return nil
            }
            return (record, BagLook(record))
        }.value
        if let kept {
            publish(kept.1, key: key, for: entry)
            return
        }
        var data = ownData
        if case .catalogue(let id) = source {
            guard let client else {
                // Nothing was asked: a later refresh with a client does.
                return
            }
            do {
                data = try await client.catalogueImage(id)
                loadRetries[key] = nil
            } catch {
                // Not for good: the picture may be there later (M7-T108). The next refresh after the pause asks again.
                loadRetries[key] = now().addingTimeInterval(BagLookLibrary.loadRetryPause)
                return
            }
        }
        guard let data else {
            // The own file could not be read: nothing was asked, tried again at the next refresh.
            return
        }
        let maker = maker
        let made = await Task.detached(priority: .utility) { () -> (BagLookRecord, BagLook?)? in
            guard let record = maker.make(from: data, source: key) else {
                return nil
            }
            return (record, BagLook(record))
        }.value
        guard let made else {
            failed.insert(key)
            return
        }
        // Written here, on the main actor, only while the bag and its photo are still the same: never after the bag
        // was removed or the store closed.
        guard !isStopped, isCurrent(key, of: entry) else {
            return
        }
        files.write(made.0, for: entry)
        publish(made.1, key: key, for: entry)
    }

    /// Whether `key` still names the bag's photo. The own photo is read again, as another photo keeps the file name;
    /// on the main actor (a small file), so nothing changes between this and the write.
    private func isCurrent(_ key: String, of entry: UUID) -> Bool {
        guard let store, let source = BagPackagePhotoSource.candidates(ofShelfEntry: entry, in: store).first else {
            return false
        }
        var ownData: Data?
        if case .own(let url) = source {
            ownData = try? Data(contentsOf: url)
        }
        return BagLookSource.key(of: source, ownData: ownData) == key
    }

    private func publish(_ look: BagLook?, key: String, for entry: UUID) {
        guard !isStopped else {
            return
        }
        keys[entry] = key
        looks[entry] = look
    }

    /// The own photo of `entry` was written again: its look is made again at the next refresh.
    func photoChanged(of entry: UUID) {
        forget(entry)
    }
}

extension BagLookMaker {
    /// The app's maker: the system's requests and the shelf's bag art.
    @MainActor
    static func app(vision: PackageVision) -> BagLookMaker {
        let black = UIImage(named: Theme.Art.bagBlack)?.cgImage
        let cream = UIImage(named: Theme.Art.bagCream)?.cgImage
        return BagLookMaker(
            vision: vision,
            art: { isBlack in isBlack ? black : cream },
            cream: Theme.creamComponents,
            labelAspect: HomeSceneLayout.photoLabelAspect
        )
    }
}

extension AccountStore {
    /// The looks of this store's bags, one library per store.
    @MainActor
    var bagLookLibrary: BagLookLibrary {
        if let lookLibrary {
            return lookLibrary
        }
        let library = BagLookLibrary(store: self, files: bagLooks, maker: .app(vision: packageVision))
        lookLibrary = library
        return library
    }
}
