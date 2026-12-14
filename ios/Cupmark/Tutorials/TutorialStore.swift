import Foundation

// Reading the tutorials from the server and keeping the last answer (M10-T22, ADR 0092 point 7).
//
// The cache is one JSON file in the app's Caches directory: not the SwiftData store, not synced, excluded from backup,
// no store schema change. Opening a tutorial shows the cached or shipped content at once; `refreshIfDue` asks the route
// in the background with the cached revision as `If-None-Match`, at most once an hour. 200 swaps the content in, 304 keeps
// the cache; the feature being off, another contract version, an error or no network keep what is shown. Only the token
// goes to the server; nothing about the person.

/// The answer of `GET /tutorials` as the app uses it.
enum TutorialsAnswer: Sendable {
    /// 200: a body (which may say `available: false`).
    case fresh(API.Tutorials)
    /// 304: the revision sent in `If-None-Match` is still the current one.
    case notModified
}

/// What the store needs of the network: the route, nothing else (a fake in tests).
protocol TutorialsFetching: Sendable {
    func tutorials(ifNoneMatch entityTag: String?) async throws -> TutorialsAnswer
}

extension APIClient: TutorialsFetching {}

/// The file the store keeps: the content of the last 200 and the time of the last ask.
private struct TutorialCacheFile: Codable {
    var content: TutorialServerContent?
    var askedAt: Date?
}

actor TutorialStore {
    /// The shortest time between two asks.
    static let minimumInterval: TimeInterval = 3_600

    private let client: any TutorialsFetching
    private let fileURL: URL?
    private let now: @Sendable () -> Date
    private let interval: TimeInterval
    private var file: TutorialCacheFile?
    private var loaded = false

    /// `directory` is where the cache file goes (nil keeps the answer in memory only).
    init(
        client: any TutorialsFetching,
        directory: URL? = TutorialStore.standardDirectory,
        interval: TimeInterval = TutorialStore.minimumInterval,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.client = client
        self.fileURL = directory?.appending(path: "tutorials.json", directoryHint: .notDirectory)
        self.interval = interval
        self.now = now
    }

    /// `Library/Caches/Tutorials`, or nil when the system has no Caches directory.
    static var standardDirectory: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
            .appending(path: "Tutorials", directoryHint: .isDirectory)
    }

    /// The cached content, or nil (nothing cached, the file unreadable, or made for another version of the step list).
    func cachedContent() -> TutorialServerContent? {
        load()
        guard let content = file?.content, content.contractVersion == TutorialCatalogue.referenceVersion else {
            return nil
        }
        return content
    }

    /// Asks the route when an hour has passed since the last ask, and returns the content to show afterwards (what was
    /// cached when nothing new came). A cancelled ask is not counted. Failures are never thrown: the shipped or cached
    /// content stays.
    func refreshIfDue() async -> TutorialServerContent? {
        load()
        let current = cachedContent()
        if let askedAt = file?.askedAt, now().timeIntervalSince(askedAt) < interval, askedAt <= now() {
            return current
        }
        let answer: TutorialsAnswer
        do {
            answer = try await client.tutorials(ifNoneMatch: current?.entityTag)
        } catch {
            if Task.isCancelled || error is CancellationError {
                return current
            }
            // No network: nothing reached the server, so the next open may ask again.
            if let apiError = error as? APIError, case .transport = apiError {
                return current
            }
            record(content: current)
            return current
        }
        switch answer {
        case .notModified:
            record(content: current)
            return current
        case .fresh(let body):
            // Off, or for another step list: the shipped content shows, and nothing old stays behind.
            let content = TutorialServerContent(body)
            record(content: content)
            return content
        }
    }

    // MARK: - File

    private func record(content: TutorialServerContent?) {
        file = TutorialCacheFile(content: content, askedAt: now())
        save()
    }

    private func load() {
        guard !loaded else { return }
        loaded = true
        guard let fileURL, let data = try? Data(contentsOf: fileURL),
              let decoded = try? JSONDecoder().decode(TutorialCacheFile.self, from: data) else {
            return
        }
        file = decoded
    }

    private func save() {
        guard let fileURL, let file else { return }
        do {
            let directory = fileURL.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try JSONEncoder().encode(file).write(to: fileURL, options: .atomic)
            var url = fileURL
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try url.setResourceValues(values)
        } catch {
            // The cache is an optimisation: the next open asks again.
            return
        }
    }
}
