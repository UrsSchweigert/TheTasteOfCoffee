import Foundation

/// The ways into the add flow that need no barcode, as the scanner offers them (M14-T9, review Q10).
enum ScannerEntry: Hashable, Sendable {
    /// "No barcode? Pick the roaster": country, roaster, coffee (M7-T27).
    case pickRoaster
    /// "Describe the coffee instead": the pick lists (M2-T22).
    case describe
}

/// One pill of the scanner: which way in, and how it is drawn.
struct ScannerPill: Equatable, Identifiable, Sendable {
    let entry: ScannerEntry
    let kind: TitlePillKind

    var id: ScannerEntry { entry }
}

/// The order and the look of the scanner's pills. The camera stays first; under it, and on the card of a device that
/// cannot scan, the pick flow is the first and the amber (primary) pill while the server offers it, and describing
/// follows as the dark one. Without the pick flow, describing is the only way in: amber on the fallback card, where
/// it is the main action, and dark in the camera's bar, where the camera is (M2-T80).
enum ScannerEntries {
    static func pills(offersPickRoaster: Bool, overCamera: Bool) -> [ScannerPill] {
        if offersPickRoaster {
            return [
                ScannerPill(entry: .pickRoaster, kind: .amber),
                ScannerPill(entry: .describe, kind: .dark),
            ]
        }
        return [ScannerPill(entry: .describe, kind: overCamera ? .dark : .amber)]
    }
}
