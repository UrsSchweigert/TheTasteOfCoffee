import Foundation
import Observation

/// A stage of the bag-look work where something went wrong (M7-T154). The stages are shown on the Test data screen's
/// "Bag looks" row, and only the error's domain and code are ever logged, never a picture.
enum BagLookStage: Error, Equatable, Sendable {
    /// The picture's bytes do not decode: the work could not run.
    case decode
    /// The package outline request threw: the picture gets the fallback look, with its error code.
    case visionError(code: Int)
    /// The bag art is missing or a bitmap of the bag cannot be made: the work could not run.
    case art
    /// A bitmap of the whole picture could not be made: the picture gets the empty (poor) look.
    case pixels
    /// The whole picture could not be cut to the label: the picture gets the empty (poor) look.
    case crop
}

/// What one run of `BagLookMaker` gave (M7-T154): the record, nil when the work could not run, and the stage that went
/// wrong on the way, if any. A fallback after a failed outline request has a record and a stage.
struct BagLookRun: Sendable {
    let record: BagLookRecord?
    let stage: BagLookStage?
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
    static let couldNotRunLimit = 3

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
