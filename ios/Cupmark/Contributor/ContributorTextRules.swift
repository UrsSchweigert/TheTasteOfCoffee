import Foundation

/// The rule of the two typed fields of a submission, a coffee's name and its maker (ADR 0069 point 4; `CuratedName` and
/// `CuratedMakerName`). It mirrors the server, which trims, normalises to NFC and refuses; it never cuts and never
/// removes a character from the middle, so what an admin reviews is what was typed. Length is counted in Unicode code
/// points, as the contract counts it. Pure.
enum ContributorTextRules {
    /// `CuratedName`.
    static let maxName = 80
    /// `CuratedMakerName`.
    static let maxMaker = 60

    enum Problem: Equatable, Sendable {
        case tooLong
        /// A line break, a control character or an invisible or direction-changing one.
        case forbiddenCharacter
    }

    /// The text as it would be sent: ends trimmed, NFC.
    static func prepared(_ raw: String) -> String {
        raw.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
    }

    /// The number of code points of the text as it would be sent.
    static func length(_ raw: String) -> Int {
        prepared(raw).unicodeScalars.count
    }

    /// Why `raw` cannot be sent; nil when it can (also when it is empty, which is left out of the body).
    static func problem(_ raw: String, limit: Int) -> Problem? {
        let text = prepared(raw)
        if text.unicodeScalars.contains(where: isForbidden) {
            return .forbiddenCharacter
        }
        return text.unicodeScalars.count > limit ? .tooLong : nil
    }

    /// What goes into the body: nil for an empty field or one that cannot be sent.
    static func value(_ raw: String, limit: Int) -> String? {
        let text = prepared(raw)
        return text.isEmpty || problem(raw, limit: limit) != nil ? nil : text
    }

    private static func isForbidden(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .control, .lineSeparator, .paragraphSeparator:
            return true
        default:
            break
        }
        switch scalar.value {
        case 0xFEFF, 0x200B, 0x200E, 0x200F, 0x061C, 0x202A...0x202E, 0x2066...0x2069:
            return true
        default:
            return false
        }
    }
}
