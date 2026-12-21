import Foundation
import OSLog

// The dial-in rules: which change to try when a brew is rated too high or too low on a criterion (M12-T21, ADR 0083
// point e). The rules are `contracts/reference/dialin.v1.json`, bundled as a resource like the reference recipes (the
// project has a file reference to it). The file holds ids only, no text: the phrases are the app's own String Catalog
// entries (`DialInPhrases.xcstrings`). Nothing here reads or sends anything over the network, and no list of changes,
// criteria or methods is typed in Swift: every id comes from the file or from the generated vocabulary.
//
// Decoding is defensive: a file that is missing, is not JSON, is not a dial-in file of version 1 or was made for a newer
// vocabulary than this build bundles gives no rules (one fixed log message, no value), so the card shows nothing.

/// Whether a rated brew was too high or too low on a criterion.
enum DialInDirection: String, Sendable {
    case tooHigh = "too_high"
    case tooLow = "too_low"
}

/// One change of the file: the brew field it moves and whether it raises or lowers it.
struct DialInChange: Equatable, Sendable {
    let id: String
    let field: Vocabulary.BrewField
    let raises: Bool
}

/// One rule: for a criterion rated in a direction, these changes in this order.
struct DialInRule: Equatable, Sendable {
    let criterion: String
    let direction: DialInDirection
    let changes: [String]
}

struct DialInRules: Equatable, Sendable {
    static let formatVersion = 1
    static let resourceName = "dialin.v1"

    /// Every change of the file, by id.
    let changes: [String: DialInChange]
    /// The rules by method id, in the order of the file.
    let rules: [String: [DialInRule]]

    static let empty = DialInRules(changes: [:], rules: [:])

    var isEmpty: Bool { rules.values.allSatisfy(\.isEmpty) }

    /// The rules the app bundles, read once.
    static let bundled = load(from: .main)

    static func load(from bundle: Bundle) -> DialInRules {
        guard let url = bundle.url(forResource: resourceName, withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let rules = decode(data) else {
            Logger(subsystem: "Cupmark", category: "DialIn").error("The bundled dial-in rules could not be used; no dial-in advice is shown.")
            return .empty
        }
        return rules
    }

    /// The newest published vocabulary version this build knows. The file is linted against the newest published
    /// version, which may be ahead of the bundled one (the app stays pinned until its server accepts the newer one);
    /// the ids of the file are still checked against the bundled vocabulary below.
    private static var newestKnownVersion: Int {
        max(Vocabulary.version, Vocabulary.fieldRulesByVersion.keys.max() ?? Vocabulary.version)
    }

    /// The rules in `data`, or nil for a file that cannot be used as a whole. A change or rule that breaks a rule of the
    /// bundled vocabulary (an unknown field, method or direction, a change the file does not define) is left out alone.
    static func decode(_ data: Data) -> DialInRules? {
        guard let file = try? JSONDecoder().decode(File.self, from: data),
              file.kind == "dialin_rules", file.version == formatVersion,
              file.vocabularyVersion <= newestKnownVersion else {
            return nil
        }
        var changes: [String: DialInChange] = [:]
        for raw in file.changes {
            guard let field = Vocabulary.BrewField(rawValue: raw.field), raw.effect == "increase" || raw.effect == "decrease" else { continue }
            changes[raw.id] = DialInChange(id: raw.id, field: field, raises: raw.effect == "increase")
        }
        var rules: [String: [DialInRule]] = [:]
        for (methodID, list) in file.rules where Vocabulary.Method(rawValue: methodID) != nil {
            rules[methodID] = list.compactMap { raw in
                guard let direction = DialInDirection(rawValue: raw.direction) else { return nil }
                let known = raw.changes.filter { changes[$0] != nil }
                return known.isEmpty ? nil : DialInRule(criterion: raw.criterion, direction: direction, changes: known)
            }
        }
        return DialInRules(changes: changes, rules: rules)
    }

    private struct File: Decodable {
        let kind: String
        let version: Int
        let vocabularyVersion: Int
        let changes: [RawChange]
        let rules: [String: [RawRule]]

        enum CodingKeys: String, CodingKey {
            case kind, version, changes, rules
            case vocabularyVersion = "vocabulary_version"
        }
    }

    private struct RawChange: Decodable {
        let id: String
        let field: String
        let effect: String
    }

    private struct RawRule: Decodable {
        let criterion: String
        let direction: String
        let changes: [String]
    }
}
