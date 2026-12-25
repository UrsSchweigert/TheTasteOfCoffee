import Foundation
import Observation
import UIKit

/// A stage of the bag-look work where something went wrong (M7-T154). The stages are shown on the Test data screen's
/// "Bag looks" row, and only the error's domain and code are ever logged, never a picture.
enum BagLookStage: Error, Equatable, Sendable {
    /// The picture's bytes do not decode: the work could not run.
    case decode
    /// The package outline request threw: the picture gets the fallback look, with its error code.
    case visionError(code: Int)
    /// The bag art is missing: the work could not run.
    case art
    /// A bitmap of the picture or of the bag (tinted or encoded) could not be made: the picture gets the empty (poor) look.
    case pixels
    /// The whole picture could not be cut to the label: the picture gets the empty (poor) look.
    case crop
}

extension BagLookStage {
    /// The stage's name in the look log (M7-T155): fixed words and the error code, never a picture.
    var logName: String {
        switch self {
        case .decode: return "decode"
        case .visionError(let code): return "vision error \(code)"
        case .art: return "art"
        case .pixels: return "pixels"
        case .crop: return "crop"
        }
    }
}

/// What one run of `BagLookMaker` gave (M7-T154): the record, nil when the work could not run, and the stage that went
/// wrong on the way, if any. A fallback after a failed outline request has a record and a stage.
/// The numbers that explain the run for the look log (M7-T155): the package's share of the picture in percent when an
/// outline was found, the far-cell share in percent for a fallback, and the reason the front label was rejected.
struct BagLookRun: Sendable {
    let record: BagLookRecord?
    let stage: BagLookStage?
    var packageShare: Int? = nil
    var farShare: Int? = nil
    var frontRejection: String? = nil
}

/// The source of a look for the look log (M7-T155): set by the caller around the work with `$current.withValue`, so
/// that the work of a task is named by where it was asked from ("bulk", "idle", "home card", "shelf").
enum BagLookLogSource {
    @TaskLocal static var current = "shelf"
}

/// The counters of the bag looks since the app started (M7-T154, owner 2026-12-11): shown once on the Test data screen,
/// so the owner can read on the phone what the pictures gave. In memory only: nothing is persisted, no picture and no
/// name is kept, and only fixed text and numbers are shown.
@MainActor
@Observable
final class BagLookDiagnostics {
    /// The app's counters, shared by the shelf's cards and the shelf's bags.
    static let shared = BagLookDiagnostics()

    /// How many times the work may fail to run for one picture before it is left alone for the session.
    nonisolated static let couldNotRunLimit = 3

    /// What a made record is, for the counters.
    enum Kind: Equatable, Sendable {
        /// An outline and a front: a look that is good.
        case clean
        /// The fallback look (no outline): drawn, poor.
        case fallback
        /// No bag or no label (the empty look, or colours only): poor.
        case poor
    }

    private(set) var picturesRead = 0
    private(set) var picturesNotRead = 0
    private(set) var cleanLooks = 0
    private(set) var fallbackLooks = 0
    private(set) var poorLooks = 0
    private(set) var couldNotRun = 0
    /// The last stage that went wrong, nil before any.
    private(set) var lastStage: BagLookStage?

    func pictureRead() {
        picturesRead += 1
    }

    func pictureNotRead() {
        picturesNotRead += 1
    }

    /// Counts one run of the maker.
    func made(_ run: BagLookRun) {
        if let stage = run.stage {
            lastStage = stage
        }
        guard let record = run.record else {
            couldNotRun += 1
            return
        }
        switch BagLookDiagnostics.kind(of: record) {
        case .clean: cleanLooks += 1
        case .fallback: fallbackLooks += 1
        case .poor: poorLooks += 1
        }
    }

    /// The kind of a record: a fallback first, then a look without a bag or a label is poor, else clean.
    nonisolated static func kind(of record: BagLookRecord) -> Kind {
        if record.fallback == true {
            return .fallback
        }
        if record.bag == nil || record.label == nil {
            return .poor
        }
        return .clean
    }
}

/// The look log (M7-T155, owner 2026-12-11): one line per look attempt, the daily fetch of the Test 100 row and the
/// reports, kept in memory for the session only (at most `capacity` lines; the oldest are dropped). It holds ids only
/// (the catalogue coffee and the picture), never a name, a picture, a URL or typed text. Nothing is persisted or sent:
/// the owner copies the text with "Copy log" on Test data, which only puts it on the clipboard (a user action).
/// Written from the main actor and from the report's task, so it is locked.
final class BagLookLog: @unchecked Sendable {
    static let shared = BagLookLog()
    /// The most lines kept; the oldest are dropped.
    static let capacity = 300

    /// One look attempt. `coffeeID` is known for a Highlight look (the reporter tells the log which coffee a picture is).
    struct Look: Equatable, Sendable {
        var time: Date
        var source: String
        var coffeeID: String?
        var imageID: String?
        var outcome: String
        var packageShare: Int?
        var farShare: Int?
        var label: Bool
        /// "-" (no report), "yes", or "no (reported today)".
        var reported: String = "-"
        /// "-" (no call), "pending", "2xx", "4xx", "5xx" or "failed".
        var server: String = "-"
    }

    enum Line: Equatable, Sendable {
        case look(Look)
        case note(time: Date, text: String)
    }

    private let lock = NSLock()
    private var lines: [Line] = []
    private var coffeeByImage: [String: String] = [:]

    /// The coffee a picture belongs to, so the look's line names it (ids only).
    func know(imageID: String, coffeeID: String) {
        locked {
            coffeeByImage[imageID] = coffeeID
        }
    }

    /// One look attempt of the maker, with the outcome and the numbers that explain it. `imageID` is nil for a bag of
    /// the owner's own shelf, which is not a catalogue picture.
    func add(imageID: String?, run: BagLookRun, gaveUp: Bool, now: Date = Date()) {
        locked {
            let coffee = imageID.flatMap { coffeeByImage[$0] }
            let look = Look(
                time: now,
                source: BagLookLogSource.current,
                coffeeID: coffee,
                imageID: imageID,
                outcome: BagLookLog.outcome(of: run, gaveUp: gaveUp),
                packageShare: run.packageShare,
                farShare: run.farShare,
                label: run.record?.label != nil
            )
            append(Line.look(look))
        }
    }

    /// A picture that could not be read: no work ran.
    func addNotRead(imageID: String?, now: Date = Date()) {
        locked {
            append(Line.look(Look(time: now, source: BagLookLogSource.current, coffeeID: nil, imageID: imageID, outcome: "picture not read", packageShare: nil, farShare: nil, label: false)))
        }
    }

    /// A line that is not a look: the daily fetch.
    func note(_ text: String, now: Date = Date()) {
        locked {
            append(Line.note(time: now, text: text))
        }
    }

    /// The report of a look: "yes" when sent, or "no (reported today)". Updates the newest look of the coffee.
    func reported(coffeeID: String, state: String) {
        locked {
            guard let index = lastLookIndex(where: { $0.coffeeID == coffeeID }), case .look(var look) = lines[index] else {
                return
            }
            look.reported = state
            if state == "yes" {
                look.server = "pending"
            }
            lines[index] = .look(look)
        }
    }

    /// The status class of the server's answer to a report ("2xx", "4xx", "5xx") or "failed".
    func serverAnswered(coffeeID: String, status: String) {
        locked {
            guard let index = lastLookIndex(where: { $0.coffeeID == coffeeID && $0.reported == "yes" }), case .look(var look) = lines[index] else {
                return
            }
            look.server = status
            lines[index] = .look(look)
        }
    }

    /// The lines, oldest first.
    var all: [Line] {
        locked { lines }
    }

    /// Empties the log and the picture-to-coffee names (a fresh start, and the tests).
    func removeAll() {
        locked {
            lines = []
            coffeeByImage = [:]
        }
    }

    /// The header and the lines as one plain-text string, for the clipboard.
    func text(header: BagLookLogHeader) -> String {
        let body = all.map { BagLookLog.format($0) }
        return (header.lines(entries: body.count) + ["---"] + body).joined(separator: "\n") + "\n"
    }

    /// One line of the log: the fixed fields in a fixed order.
    static func format(_ line: Line) -> String {
        switch line {
        case .note(let time, let text):
            return "\(clock(time)) \(text)"
        case .look(let look):
            let share = look.packageShare.map { "\($0)%" } ?? "-"
            let far = look.farShare.map { "\($0)%" } ?? "-"
            let label = look.label ? "yes" : "no"
            return "\(clock(look.time)) \(look.source) coffee=\(look.coffeeID ?? "-") image=\(look.imageID ?? "-") outcome=\(look.outcome) package=\(share) far=\(far) label=\(label) reported=\(look.reported) server=\(look.server)"
        }
    }

    /// The UTC time as hh:mm:ss.
    static func clock(_ date: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        let parts = calendar.dateComponents([.hour, .minute, .second], from: date)
        return String(format: "%02d:%02d:%02d", parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0)
    }

    /// The outcome word of a run (the owner's list): good, fallback, a poor look and why, a run that could not run, or
    /// the picture given up after its tries.
    static func outcome(of run: BagLookRun, gaveUp: Bool) -> String {
        guard let record = run.record else {
            if gaveUp {
                return "gave up after \(BagLookDiagnostics.couldNotRunLimit)"
            }
            return "could not run: \(run.stage?.logName ?? "unknown")"
        }
        if record.fallback == true {
            return "fallback"
        }
        if record.bag == nil {
            switch run.stage {
            case .pixels?, .crop?:
                return "poor: empty (\(run.stage?.logName ?? ""))"
            default:
                return "poor: empty (uniform)"
            }
        }
        if record.label == nil {
            if let rejection = run.frontRejection {
                return "poor: no front (\(rejection))"
            }
            return "poor: colours only"
        }
        return "good"
    }

    /// The class of an error for the log: the API's case (its status, never a server's text), or the error's type name.
    static func errorClass(of error: Error) -> String {
        if let api = error as? APIError {
            return "\(api)"
        }
        return String(describing: type(of: error))
    }

    /// The status class of a failed report: the HTTP class of an API status, or "failed" for anything else.
    static func serverClass(of error: Error) -> String {
        guard let api = error as? APIError else {
            return "failed"
        }
        switch api {
        case .badRequest, .unauthorized, .entitlementRequired, .consentRequired, .notFound, .conflict, .tooManyRequests:
            return "4xx"
        case .serviceUnavailable, .server:
            return "5xx"
        case .unexpectedStatus(let status):
            return "\(status / 100)xx"
        case .transport, .undecodable, .invalidResponse, .invalidRequest:
            return "failed"
        }
    }

    /// Must be called with the lock held.
    private func append(_ line: Line) {
        lines.append(line)
        if lines.count > BagLookLog.capacity {
            lines.removeFirst(lines.count - BagLookLog.capacity)
        }
    }

    /// Must be called with the lock held.
    private func lastLookIndex(where matches: (Look) -> Bool) -> Int? {
        lines.lastIndex { line in
            if case .look(let look) = line {
                return matches(look)
            }
            return false
        }
    }

    private func locked<Value>(_ body: () -> Value) -> Value {
        lock.lock()
        defer {
            lock.unlock()
        }
        return body()
    }
}

/// The fixed header of the look log (M7-T155): the app, the system, the device's hardware identifier (not its name), the
/// rule version, the Test 100 row's counts and the Bag looks counters. Plain text, English, for the owner's report.
struct BagLookLogHeader: Equatable {
    var appVersion: String
    var build: String
    var systemVersion: String
    var device: String
    var ruleVersion: Int
    var row: String
    var looks: String

    /// The header lines, then the entry count.
    func lines(entries: Int) -> [String] {
        [
            "Mokiva look log",
            "app \(appVersion) (\(build))",
            "iOS \(systemVersion)",
            "device \(device)",
            "rule version \(ruleVersion)",
            "row: \(row)",
            "bag looks: \(looks)",
            "entries: \(entries) of \(BagLookLog.capacity)",
        ]
    }

    /// The row's counts in words: the counts of the last run, or that no run or no fetch happened yet.
    static func rowText(offered: Int?, alreadyTested: Int, newCount: Int, fetchFailed: Bool) -> String {
        if fetchFailed {
            return "fetch failed"
        }
        guard let offered else {
            return "no run yet"
        }
        return "offered \(offered), already tested \(alreadyTested), new \(newCount)"
    }

    /// The Bag looks counters in words.
    @MainActor
    static func looksText(_ counts: BagLookDiagnostics) -> String {
        let stage = counts.lastStage?.logName ?? "none"
        return "pictures read \(counts.picturesRead), not read \(counts.picturesNotRead); clean \(counts.cleanLooks), fallback \(counts.fallbackLooks), poor \(counts.poorLooks), could not run \(counts.couldNotRun); last stage \(stage)"
    }

    /// The hardware identifier of this device, such as "iPhone17,3" (not the name the owner gave the device).
    static func deviceIdentifier() -> String {
        var system = utsname()
        uname(&system)
        // utsname.machine is 256 bytes long.
        let machine = withUnsafePointer(to: &system.machine) { pointer in
            pointer.withMemoryRebound(to: CChar.self, capacity: 256) { String(cString: $0) }
        }
        return machine.isEmpty ? "unknown" : machine
    }

    /// The header of this app run, from the bundle, the system and the counters.
    @MainActor
    static func current(row: String, diagnostics: BagLookDiagnostics) -> BagLookLogHeader {
        let info = Bundle.main.infoDictionary
        let version = (info?["CFBundleShortVersionString"] as? String) ?? "unknown"
        let build = (info?["CFBundleVersion"] as? String) ?? "unknown"
        return BagLookLogHeader(
            appVersion: version,
            build: build,
            systemVersion: UIDevice.current.systemVersion,
            device: deviceIdentifier(),
            ruleVersion: HighlightDayLedger.ruleVersion,
            row: row,
            looks: looksText(diagnostics)
        )
    }
}
