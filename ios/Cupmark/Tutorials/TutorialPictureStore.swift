import Foundation
import ImageIO
import UIKit

// The photos of the tutorial steps, fetched lazily and kept by picture id (M10-T23, ADR 0092 point 7).
//
// A card asks for its picture when it is about to show (and the next card's is fetched ahead). A picture id names one
// picture forever, so a file is never fetched twice. While a picture loads, after a failure, or offline there is no
// picture and no placeholder: `image(for:)` answers nil and the card shows its text.

/// What the picture store needs of the network (a fake in tests).
protocol TutorialPictureFetching: Sendable {
    func tutorialPicture(_ pictureID: ResourceID) async throws -> Data
}

extension APIClient: TutorialPictureFetching {}

actor TutorialPictureStore {
    /// How long a failed id is left alone before the next try, in seconds.
    static let retryDelay: TimeInterval = 300
    /// The largest picture kept, in bytes; a larger answer is treated as a failure.
    static let maximumBytes = 4 * 1024 * 1024

    private let client: any TutorialPictureFetching
    private let directory: URL?
    private let now: @Sendable () -> Date
    private var inFlight: [String: Task<Data?, Never>] = [:]
    private var failedUntil: [String: Date] = [:]

    init(
        client: any TutorialPictureFetching,
        directory: URL? = TutorialPictureStore.standardDirectory,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.client = client
        self.directory = directory
        self.now = now
    }

    /// `Library/Caches/Tutorials/Pictures`, or nil when the system has no Caches directory.
    static var standardDirectory: URL? {
        TutorialStore.standardDirectory?.appending(path: "Pictures", directoryHint: .isDirectory)
    }

    /// The JPEG bytes of a picture: from the file when it is cached, else fetched once and cached. Nil on any failure
    /// (a malformed id, no network, 404, not a JPEG); the failed id is not asked again for `retryDelay`.
    func image(for pictureID: String) async -> Data? {
        guard let id = ResourceID(pictureID) else { return nil }
        if let cached = cachedData(for: id) {
            return cached
        }
        if let until = failedUntil[id.rawValue], until > now() {
            return nil
        }
        if let running = inFlight[id.rawValue] {
            return await running.value
        }
        let task = Task<Data?, Never> { [client] in
            try? await client.tutorialPicture(id)
        }
        inFlight[id.rawValue] = task
        let data = await task.value
        inFlight[id.rawValue] = nil
        guard let data, data.count <= TutorialPictureStore.maximumBytes else {
            if !Task.isCancelled {
                failedUntil[id.rawValue] = now().addingTimeInterval(TutorialPictureStore.retryDelay)
            }
            return nil
        }
        store(data, for: id)
        return data
    }

    /// Removes every cached picture that is not in `keeping` (a new revision replaced a picture id).
    func retain(only keeping: Set<String>) {
        guard let directory,
              let urls = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else {
            return
        }
        for url in urls where url.pathExtension == "jpg" && !keeping.contains(url.deletingPathExtension().lastPathComponent) {
            try? FileManager.default.removeItem(at: url)
        }
    }

    /// The ids of the pictures on disk (for tests and the size measurement).
    func cachedIDs() -> Set<String> {
        guard let directory,
              let urls = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else {
            return []
        }
        return Set(urls.filter { $0.pathExtension == "jpg" }.map { $0.deletingPathExtension().lastPathComponent })
    }

    // MARK: - Files

    private func fileURL(for id: ResourceID) -> URL? {
        directory?.appending(path: "\(id.rawValue).jpg", directoryHint: .notDirectory)
    }

    private func cachedData(for id: ResourceID) -> Data? {
        guard let url = fileURL(for: id), let data = try? Data(contentsOf: url), data.starts(with: [0xFF, 0xD8, 0xFF]) else {
            return nil
        }
        return data
    }

    private func store(_ data: Data, for id: ResourceID) {
        guard let url = fileURL(for: id), let directory else { return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: url, options: .atomic)
            var excluded = url
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try excluded.setResourceValues(values)
        } catch {
            return
        }
    }
}

/// Decodes a picture at the size a card needs (M10-T23): an ImageIO thumbnail, so a large file is never decoded whole.
enum TutorialPictureDecoding {
    /// The longest side in pixels: the card is at most 260 points high, so 960 is sharp on every phone.
    static let maximumPixelSize = 960

    static func thumbnail(from data: Data, maximumPixelSize: Int = TutorialPictureDecoding.maximumPixelSize) -> UIImage? {
        let options: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, options as CFDictionary) else { return nil }
        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}
