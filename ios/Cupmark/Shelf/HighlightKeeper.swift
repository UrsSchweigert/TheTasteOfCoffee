import Foundation

/// The last good "Highlight of the day" list, kept on the device so the section can show it at once on any start while
/// a new answer is fetched behind it (M14-T78, ADR 0095 addendum 2026-12-13).
///
/// - One small JSON file in the Caches folder (not the SwiftData store: nothing here is the person's data, nothing goes
///   to the outbox, the sync or an export, and the system may remove it).
/// - It holds the answer's coffees (CoffeeDB's strings, shown verbatim) and the time the server answered. The look
///   candidates are left out. It is never used more than `CatalogueSession.maximumAge` (24 hours) after that time, and
///   a read that finds an older file deletes it, so CoffeeDB text is not kept longer than the terms allow.
/// - A file that cannot be read is ignored (and removed): nothing is shown from it and nothing is reported.
struct HighlightKeeper: Sendable {
    struct Kept: Equatable, Sendable {
        let answer: API.CatalogueDaily
        let fetchedAt: Date
    }

    private struct Envelope: Codable {
        var fetchedAt: Date
        var answer: API.CatalogueDaily
    }

    let url: URL

    init(url: URL) {
        self.url = url
    }

    /// The file in the app's Caches folder; nil when there is no such folder.
    static var standard: HighlightKeeper? {
        guard let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            return nil
        }
        return HighlightKeeper(url: folder.appendingPathComponent("highlight-of-the-day.json"))
    }

    /// The keeper of this launch. A UI-test launch keeps nothing, so one test's list never shows in another, unless it
    /// asks for it by a launch argument: `fresh` (the file is removed first) or `keep` (the file of the last launch is
    /// used).
    static var forProcess: HighlightKeeper? {
        #if DEBUG
        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains(uiTestScreenArgument) {
            guard let index = arguments.firstIndex(of: keeperArgument), index + 1 < arguments.endIndex,
                  let keeper = standard else {
                return nil
            }
            _ = didReset
            return keeper
        }
        #endif
        return standard
    }

    #if DEBUG
    /// Removes the file once per launch when the launch says `fresh` (this is read each time the screen is made).
    private static let didReset: Bool = {
        let arguments = ProcessInfo.processInfo.arguments
        if let index = arguments.firstIndex(of: keeperArgument), index + 1 < arguments.endIndex, arguments[index + 1] == "fresh" {
            standard?.remove()
        }
        return true
    }()

    private static let uiTestScreenArgument = "-CupmarkUITestScreen"
    /// UI tests only: `fresh` or `keep`.
    static let keeperArgument = "-CupmarkUITestHighlightKeeper"
    #endif

    func save(_ answer: API.CatalogueDaily, fetchedAt: Date) {
        var copy = answer
        copy.lookCandidates = nil
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .secondsSince1970
        guard let data = try? encoder.encode(Envelope(fetchedAt: fetchedAt, answer: copy)) else {
            return
        }
        try? data.write(to: url, options: .atomic)
    }

    /// The kept list when it is younger than 24 hours and shows at least one coffee.
    func load(now: Date) -> Kept? {
        guard let data = try? Data(contentsOf: url) else {
            return nil
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .secondsSince1970
        guard let envelope = try? decoder.decode(Envelope.self, from: data),
              now.timeIntervalSince(envelope.fetchedAt) < CatalogueSession.maximumAge,
              !envelope.answer.coffees.isEmpty else {
            remove()
            return nil
        }
        return Kept(answer: envelope.answer, fetchedAt: envelope.fetchedAt)
    }

    func remove() {
        try? FileManager.default.removeItem(at: url)
    }
}
