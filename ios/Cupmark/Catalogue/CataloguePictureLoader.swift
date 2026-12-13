import Foundation
import ImageIO
import Network
import UIKit

/// What `GET /catalogue_pictures/{image_id}` answered (ADR 0072, option A2). Every status the route lists is a value:
/// the app shows its placeholder for all but `image`, and never an error screen.
enum CataloguePictureAnswer: Equatable, Sendable {
    /// 200: the small JPEG (or WebP) copy.
    case image(Data)
    /// 404: the id is unknown or its copy expired (it lives at most 24 hours).
    case notFound
    /// 429: the per-user daily picture cap, with the optional `Retry-After` in whole seconds.
    case throttled(retryAfterSeconds: Int?)
    /// Any 5xx (the server cannot make the picture now, M7-T157), or a body that is no picture: not now, this picture only.
    case unavailable

    /// True for JPEG and WebP bytes, the two types the route lists.
    static func isImage(_ data: Data) -> Bool {
        if data.starts(with: [0xFF, 0xD8, 0xFF]) {
            return true
        }
        let riff: [UInt8] = [0x52, 0x49, 0x46, 0x46]
        let webp: [UInt8] = [0x57, 0x45, 0x42, 0x50]
        return data.count > 12 && Array(data.prefix(4)) == riff && Array(data.dropFirst(8).prefix(4)) == webp
    }
}

/// Reads one picture; `APIClient` in the app, a fake in tests.
protocol CataloguePictureReading: Sendable {
    func cataloguePicture(_ imageID: ResourceID) async throws -> CataloguePictureAnswer
}

extension APIClient: CataloguePictureReading {}

/// Whether the system path is constrained (Low Data Mode, `NWPath.isConstrained`), read from one path monitor that lives as
/// long as the app (ADR 0072 point 7). It is a pre-check: with it on, no picture request is made at all; the request
/// itself also refuses a constrained network, so one cannot slip through between two path updates.
final class NetworkConstraint: @unchecked Sendable {
    static let shared = NetworkConstraint()

    private let lock = NSLock()
    private var constrained = false
    private let monitor = NWPathMonitor()

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in
            self?.set(path.isConstrained)
        }
        monitor.start(queue: DispatchQueue(label: "cupmark.network-constraint"))
    }

    var isConstrained: Bool {
        lock.withLock { constrained }
    }

    private func set(_ value: Bool) {
        lock.withLock { constrained = value }
    }
}

/// Loads the small coffee pictures of M7-T94 from our own API only (ADR 0072, option A2), one per `image_id`.
///
/// - Memory only: bytes and decoded images sit in `NSCache`s that the system may empty at any time; nothing is written to
///   disk, the store, the outbox or an export. A cached picture makes no request.
/// - At most `maximumLoads` requests run at once; a row that goes off screen cancels its load, queued or running.
/// - A 5xx (a picture the server cannot make now) hides only that picture for 10 minutes, with no request; the others still load.
/// - A 404 is remembered for the session (the placeholder stays, no second request). A 429 pauses all loading for its
///   `Retry-After` (a day when it says nothing, the cap is per day); a lost network (a transport error, `APIError.transport`)
///   pauses it for 30 seconds, doubling to 10 minutes while it keeps failing. Any other failure answer hides only its
///   picture, as a 5xx does. A 5xx never pauses loading.
///   During a pause a call answers the placeholder without a request, so there is no retry storm and nothing loops: a row asks once each time it appears.
/// - One request per `image_id` at a time: a second row (or the coffee page) asking for the same picture waits for the
///   running one, and the request is cancelled only when no one waits for it any more. A picture that arrived is cached
///   even if the row that asked has gone.
/// - With Low Data Mode on (`isConstrained`) no request is made.
/// - The image is decoded at the size asked for (pixels), not at the picture's size.
/// - Nothing is logged.
@MainActor
final class CataloguePictureLoader {
    static let maximumLoads = 3
    static let failurePause: TimeInterval = 30
    static let maximumFailurePause: TimeInterval = 10 * 60
    /// A 5xx is about one picture (for example too big to shrink, and such pictures come in clusters): that picture is
    /// left alone for this long, and the others still load. No number of 5xx answers pauses all loading (M7-T157).
    static let pictureRetryDelay: TimeInterval = 10 * 60
    static let defaultThrottlePause: TimeInterval = 24 * 60 * 60
    static let maximumThrottlePause: TimeInterval = 24 * 60 * 60

    private struct Flight {
        let id: UUID
        let task: Task<Data?, Never>
        var waiters: Int
    }

    private struct Waiter {
        let ticket: UUID
        let continuation: CheckedContinuation<Void, Error>
    }

    private let reader: any CataloguePictureReading
    private let now: () -> Date
    private let isConstrained: () -> Bool
    private let maximumLoadsAtOnce: Int
    private var flights: [String: Flight] = [:]
    private let bytes = NSCache<NSString, NSData>()
    private let images = NSCache<NSString, UIImage>()
    private var unknown: Set<String> = []
    /// Pictures the server could not make (a 5xx, for example `image_too_big`) and until when they are not asked again.
    private var failedUntil: [String: Date] = [:]
    private var pausedUntil: Date?
    private var failurePause: TimeInterval = CataloguePictureLoader.failurePause
    private var active = 0
    private var waiters: [Waiter] = []
    /// The number of requests made, for tests.
    private(set) var requestCount = 0

    init(
        reader: any CataloguePictureReading,
        maximumLoads: Int = CataloguePictureLoader.maximumLoads,
        now: @escaping () -> Date = { Date() },
        isConstrained: @escaping () -> Bool = { NetworkConstraint.shared.isConstrained }
    ) {
        self.reader = reader
        self.isConstrained = isConstrained
        self.maximumLoadsAtOnce = max(1, maximumLoads)
        self.now = now
        bytes.totalCostLimit = 8 * 1024 * 1024
        bytes.countLimit = 200
        images.totalCostLimit = 24 * 1024 * 1024
        images.countLimit = 200
    }

    /// True while loading is paused by a 429 or a lost network (a 5xx never pauses).
    var isPaused: Bool {
        if let pausedUntil, pausedUntil > now() {
            return true
        }
        return false
    }

    /// The picture from memory alone (no request, no wait), or nil. A view uses it to show a cached picture at once,
    /// without the cross-fade.
    func cachedImage(for imageID: String?, maxPixelSize: Int) -> UIImage? {
        guard let imageID, let id = ResourceID(imageID), maxPixelSize > 0 else {
            return nil
        }
        if let image = images.object(forKey: "\(id.rawValue)@\(maxPixelSize)" as NSString) {
            return image
        }
        guard let data = bytes.object(forKey: id.rawValue as NSString) else {
            return nil
        }
        return decoded(data as Data, key: "\(id.rawValue)@\(maxPixelSize)" as NSString, maxPixelSize: maxPixelSize)
    }

    /// The picture at most `maxPixelSize` pixels on its longer side, or nil for the placeholder (no id, an unknown id, a
    /// pause, a 5xx for this picture in the last 10 minutes, a failure, or this call cancelled).
    func image(for imageID: String?, maxPixelSize: Int) async -> UIImage? {
        guard let imageID, let id = ResourceID(imageID), maxPixelSize > 0 else {
            return nil
        }
        let key = id.rawValue
        let sizedKey = "\(key)@\(maxPixelSize)" as NSString
        if let image = images.object(forKey: sizedKey) {
            return image
        }
        if let data = bytes.object(forKey: key as NSString) {
            return decoded(data as Data, key: sizedKey, maxPixelSize: maxPixelSize)
        }
        guard !unknown.contains(key), !isFailed(key), !isPaused, !isConstrained() else {
            return nil
        }
        guard let data = await sharedLoad(id) else {
            return nil
        }
        return decoded(data, key: sizedKey, maxPixelSize: maxPixelSize)
    }

    /// Whether the server answered 404 for this picture id in this session (M7-T161): its copy expired or the id is gone.
    func isUnknown(_ imageID: String) -> Bool {
        guard let id = ResourceID(imageID) else {
            return false
        }
        return unknown.contains(id.rawValue)
    }

    /// The picture's bytes, for the bag look of a "New today" card (M7-T108): from memory, else by the same one request
    /// per id as `image(for:maxPixelSize:)`, under the same rules (unknown ids, pauses, Low Data Mode). Nil for the
    /// placeholder. Nothing is written anywhere.
    func data(for imageID: String?) async -> Data? {
        guard let imageID, let id = ResourceID(imageID) else {
            return nil
        }
        if let data = bytes.object(forKey: id.rawValue as NSString) {
            return data as Data
        }
        guard !unknown.contains(id.rawValue), !isFailed(id.rawValue), !isPaused, !isConstrained() else {
            return nil
        }
        return await sharedLoad(id)
    }

    /// The bytes of `id`, from the request that is already running for it or from a new one.
    private func sharedLoad(_ id: ResourceID) async -> Data? {
        let key = id.rawValue
        var flight: Flight
        if let running = flights[key] {
            flight = running
        } else {
            let flightID = UUID()
            let task = Task { () -> Data? in
                let data = await self.load(id)
                self.flightEnded(key, flightID: flightID)
                return data
            }
            flight = Flight(id: flightID, task: task, waiters: 0)
        }
        flight.waiters += 1
        flights[key] = flight
        let flightID = flight.id
        let task = flight.task
        return await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.waiterLeft(key, flightID: flightID)
            }
        }
    }

    /// A waiter was cancelled (its row went off screen). The request is cancelled when no one else waits for it.
    private func waiterLeft(_ key: String, flightID: UUID) {
        guard var flight = flights[key], flight.id == flightID else {
            return
        }
        flight.waiters -= 1
        if flight.waiters <= 0 {
            flight.task.cancel()
            flights[key] = nil
        } else {
            flights[key] = flight
        }
    }

    private func flightEnded(_ key: String, flightID: UUID) {
        if flights[key]?.id == flightID {
            flights[key] = nil
        }
    }

    private func load(_ id: ResourceID) async -> Data? {
        do {
            try await acquireSlot()
        } catch {
            return nil
        }
        defer {
            releaseSlot()
        }
        // Another load may have finished, or a pause begun, while this one waited for a slot.
        if let cached = bytes.object(forKey: id.rawValue as NSString) {
            return cached as Data
        }
        guard !isPaused, !isConstrained(), !Task.isCancelled else {
            return nil
        }
        requestCount += 1
        let answer: CataloguePictureAnswer
        do {
            answer = try await reader.cataloguePicture(id)
        } catch {
            if error is CancellationError {
                return nil
            }
            // Only a lost network pauses all loading; any other failure answer is about this picture (M7-T157).
            if let apiError = error as? APIError, case .transport = apiError {
                pauseAfterFailure()
            } else {
                hideFailedPicture(id.rawValue)
            }
            return nil
        }
        switch answer {
        case .image(let data):
            failurePause = CataloguePictureLoader.failurePause
            bytes.setObject(data as NSData, forKey: id.rawValue as NSString, cost: data.count)
            return data
        case .notFound:
            unknown.insert(id.rawValue)
        case .throttled(let seconds):
            let wait = seconds.map { value in TimeInterval(value) } ?? CataloguePictureLoader.defaultThrottlePause
            pausedUntil = now().addingTimeInterval(min(wait, CataloguePictureLoader.maximumThrottlePause))
        case .unavailable:
            hideFailedPicture(id.rawValue)
        }
        return nil
    }

    /// Leaves one picture alone for `pictureRetryDelay`; no other picture or pause is affected.
    private func hideFailedPicture(_ key: String) {
        let current = now()
        failedUntil = failedUntil.filter { _, until in until > current }
        failedUntil[key] = current.addingTimeInterval(CataloguePictureLoader.pictureRetryDelay)
    }

    private func isFailed(_ key: String) -> Bool {
        if let until = failedUntil[key], until > now() {
            return true
        }
        return false
    }

    private func pauseAfterFailure() {
        pausedUntil = now().addingTimeInterval(failurePause)
        failurePause = min(failurePause * 2, CataloguePictureLoader.maximumFailurePause)
    }

    // MARK: - At most a few loads at once

    private func acquireSlot() async throws {
        if active < maximumLoadsAtOnce && waiters.isEmpty {
            active += 1
            return
        }
        let ticket = UUID()
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                if Task.isCancelled {
                    continuation.resume(throwing: CancellationError())
                } else {
                    waiters.append(Waiter(ticket: ticket, continuation: continuation))
                }
            }
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.cancelWaiter(ticket)
            }
        }
    }

    private func releaseSlot() {
        if waiters.isEmpty {
            active -= 1
        } else {
            waiters.removeFirst().continuation.resume()
        }
    }

    private func cancelWaiter(_ ticket: UUID) {
        guard let index = waiters.firstIndex(where: { waiter in waiter.ticket == ticket }) else {
            return
        }
        waiters.remove(at: index).continuation.resume(throwing: CancellationError())
    }

    // MARK: - Decoding

    private func decoded(_ data: Data, key: NSString, maxPixelSize: Int) -> UIImage? {
        guard let image = CataloguePictureLoader.downsample(data, maxPixelSize: maxPixelSize) else {
            return nil
        }
        images.setObject(image, forKey: key, cost: Int(image.size.width * image.scale * image.size.height * image.scale * 4))
        return image
    }

    /// The picture decoded at most `maxPixelSize` pixels on its longer side (never enlarged).
    static func downsample(_ data: Data, maxPixelSize: Int) -> UIImage? {
        let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions) else {
            return nil
        }
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ] as CFDictionary
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else {
            return nil
        }
        return UIImage(cgImage: cgImage)
    }
}
