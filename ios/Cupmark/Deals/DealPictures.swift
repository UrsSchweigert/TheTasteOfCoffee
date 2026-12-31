import CoreGraphics
import Foundation
import Observation

/// The one read of a bag's picture (`GET /deals/pictures/{image_id}`, our API only); a fake in the tests.
protocol DealPictureReading: Sendable {
    func dealPicture(_ imageID: ResourceID) async throws -> Data
}

extension APIClient: DealPictureReading {}

/// How a bag's picture is drawn.
enum DealPicture: Sendable {
    /// The package cut out of its white background: it stands on the shelf.
    case cutOut(CGImage)
    /// The whole picture, as a small white card.
    case card(CGImage)
    case failed
}

extension BagLookMaker {
    /// The package of a product photo with everything else see-through, cropped to the package. Nil when no package is
    /// found; the picture is then drawn as a card.
    static func cutOut(_ data: Data, vision: PackageVision) -> CGImage? {
        guard let image = decode(data, maxPixelSize: workingPixelSize),
              let mask = (try? vision.mask(image)) ?? nil,
              let shape = PackageShape(mask: mask),
              packageAreaRange.contains(shape.area) else {
            return nil
        }
        return masked(image, by: mask)
    }

    private static func masked(_ image: CGImage, by mask: CGImage) -> CGImage? {
        let width = image.width
        let height = image.height
        let whole = CGRect(x: 0, y: 0, width: width, height: height)
        guard let grey = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue
        ), let colour = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return nil
        }
        grey.draw(mask, in: whole)
        colour.draw(image, in: whole)
        guard let greyData = grey.data, let colourData = colour.data else {
            return nil
        }
        let levels = greyData.bindMemory(to: UInt8.self, capacity: grey.bytesPerRow * height)
        let pixels = colourData.bindMemory(to: UInt8.self, capacity: colour.bytesPerRow * height)
        var least = (x: width, y: height)
        var most = (x: -1, y: -1)
        for y in 0..<height {
            for x in 0..<width {
                let level = Int(levels[y * grey.bytesPerRow + x])
                let offset = y * colour.bytesPerRow + x * 4
                for channel in 0..<4 {
                    pixels[offset + channel] = UInt8(Int(pixels[offset + channel]) * level / 255)
                }
                if level > 127 {
                    least = (min(least.x, x), min(least.y, y))
                    most = (max(most.x, x), max(most.y, y))
                }
            }
        }
        guard most.x >= least.x, most.y >= least.y else {
            return nil
        }
        let box = CGRect(x: least.x, y: least.y, width: most.x - least.x + 1, height: most.y - least.y + 1)
        return colour.makeImage()?.cropping(to: box)
    }
}

/// At most `limit` picture reads at a time: one screen can ask for every bag at once, and the server throttles.
private actor DealPictureGate {
    private var free: Int
    private var waiting: [CheckedContinuation<Void, Never>] = []

    init(limit: Int) {
        free = limit
    }

    func acquire() async {
        if free > 0 {
            free -= 1
            return
        }
        await withCheckedContinuation { waiting.append($0) }
    }

    func release() {
        if waiting.isEmpty {
            free += 1
        } else {
            waiting.removeFirst().resume()
        }
    }
}

/// The pictures of the bags: read from our API, kept in the caches folder by image id while the server lists them, and
/// cut out on the phone once a session.
@MainActor
@Observable
final class DealPictures {
    /// The most picture requests at once.
    static let requestLimit = 3

    private(set) var pictures: [String: DealPicture] = [:]
    @ObservationIgnored private let reader: (any DealPictureReading)?
    @ObservationIgnored private let cache: CatalogueImageCache?
    @ObservationIgnored private let vision: PackageVision
    @ObservationIgnored private var loading = Set<String>()
    /// Answered 404: not asked again.
    @ObservationIgnored private var missing = Set<String>()
    @ObservationIgnored private let gate = DealPictureGate(limit: DealPictures.requestLimit)
    @ObservationIgnored private let retryDelay: Duration

    /// Deletes the whole folder (sign-out, remove local data, account deletion).
    nonisolated static func removeCache(at directory: URL? = DealPictures.cacheDirectory) {
        if let directory {
            try? FileManager.default.removeItem(at: directory)
        }
    }

    nonisolated static var cacheDirectory: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appending(path: "DealPictures", directoryHint: .isDirectory)
    }

    init(
        reader: (any DealPictureReading)?,
        vision: PackageVision,
        cache: CatalogueImageCache? = DealPictures.cacheDirectory.map { directory in CatalogueImageCache(directory: directory) },
        retryDelay: Duration = .seconds(2)
    ) {
        self.retryDelay = retryDelay
        self.reader = reader
        self.vision = vision
        self.cache = cache
    }

    /// Makes the picture of `imageID`, once; a failed one is tried again at the next call, except after a 404.
    func load(_ imageID: String) async {
        switch pictures[imageID] {
        case .cutOut, .card:
            return
        case .failed, nil:
            break
        }
        guard let id = ResourceID(imageID), !loading.contains(imageID), !missing.contains(imageID) else {
            return
        }
        loading.insert(imageID)
        defer { loading.remove(imageID) }
        let kept = await cache?.data(for: id)
        var data = kept
        if data == nil {
            do {
                data = try await read(id)
            } catch is CancellationError {
                return
            } catch APIError.notFound {
                missing.insert(imageID)
            } catch {
                data = nil
            }
        }
        guard let data else {
            pictures[imageID] = .failed
            return
        }
        let vision = vision
        let made = await BagLookWorkGate.shared.run { () -> DealPicture in
            if let cut = BagLookMaker.cutOut(data, vision: vision) {
                return .cutOut(cut)
            }
            return BagLookMaker.decode(data, maxPixelSize: BagLookMaker.workingPixelSize).map { image in .card(image) } ?? .failed
        }
        pictures[imageID] = made
        if kept == nil, case .failed = made {
            return
        }
        if kept == nil {
            await cache?.store(data, for: id)
        }
    }

    /// One read, at most `requestLimit` at a time; a throttled or failed server is asked once more after a short wait.
    private func read(_ id: ResourceID) async throws -> Data? {
        await gate.acquire()
        do {
            try Task.checkCancellation()
            let data: Data?
            do {
                data = try await reader?.dealPicture(id)
            } catch APIError.tooManyRequests, APIError.serviceUnavailable, APIError.server {
                try await Task.sleep(for: retryDelay)
                data = try await reader?.dealPicture(id)
            }
            await gate.release()
            return data
        } catch {
            await gate.release()
            throw error
        }
    }

    /// The bytes of `imageID`'s picture, for a bag added to the shelf from a deal (ADR 0124 point 4): the kept copy, else
    /// one read. Nil when there is none or it cannot be read now.
    func data(for imageID: String) async -> Data? {
        guard let id = ResourceID(imageID), !missing.contains(imageID) else {
            return nil
        }
        if let kept = await cache?.data(for: id) {
            return kept
        }
        return (try? await read(id)) ?? nil
    }

    /// Forgets every picture the server no longer lists.
    func keepOnly(_ imageIDs: Set<String>) async {
        pictures = pictures.filter { imageIDs.contains($0.key) }
        await cache?.removeAll(except: Set(imageIDs.compactMap { ResourceID($0) }))
    }
}
