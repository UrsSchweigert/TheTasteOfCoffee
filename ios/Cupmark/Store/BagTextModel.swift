import Foundation
import SwiftData

// The person's own name and own maker (roaster) for a bag (M2-T128, ADR 0058): text typed on the
// device that stays there. It lives in the account's local store only. It has no `serverID`, no
// sync state and no `vocabularyVersion`; no outbox operation, no pull, no API type, no log and no
// export ever holds it (`BagTextIsolationTests` and `scripts/ios-scripts.test.mjs` check the
// sources). It never changes the shared catalogue or its names (ADR 0006).
//
// It names its bag by the bag's `localID`, not by a relationship, and `StoredShelfEntry` gains no
// attribute, so no model that sync reads changes. The setters are private to this file: a record
// is only made by `OwnBagText.make` and changed by `replace`, which apply `BagTextRules`.

/// Why a text was not stored. Carries nothing of the text.
enum BagTextError: Error, Equatable, Sendable {
    /// More than `BagTextRules.maxCharacters` characters. Nothing was stored: never cut.
    case tooLong
}

/// The limits of a bag's own name and maker: one short line each.
enum BagTextRules {
    /// At most this many characters (`String.count`, what the user sees as characters).
    static let maxCharacters = 40

    /// `text` as one line: line breaks and control characters become spaces, and the ends are
    /// trimmed. Empty for a text with nothing in it.
    static func singleLine(_ text: String) -> String {
        let scalars = text.unicodeScalars.map { scalar in
            scalar.properties.generalCategory == .control || CharacterSet.newlines.contains(scalar)
                ? Unicode.Scalar(0x20 as UInt8)
                : scalar
        }
        return String(String.UnicodeScalarView(scalars)).trimmingCharacters(in: .whitespaces)
    }

    /// What `text` would be stored as: nil for a blank text (no own value). Throws for a text
    /// over the limit.
    static func checked(_ text: String?) throws -> String? {
        let line = singleLine(text ?? "")
        if line.count > maxCharacters {
            throw BagTextError.tooLong
        }
        return line.isEmpty ? nil : line
    }

    /// The value of `text`, nil when it is blank or may not be stored.
    static func value(from text: String) -> String? {
        (try? checked(text)) ?? nil
    }

    /// Whether `text` may be stored (a blank one stores nothing).
    static func isAllowed(_ text: String) -> Bool {
        singleLine(text).count <= maxCharacters
    }
}

extension CupmarkSchemaV9 {
    /// The own texts of one bag (schema version 9, M2-T128, ADR 0058). A record exists only while
    /// at least one of them is set.
    @Model
    final class OwnBagText {
        @Attribute(.unique) var localID: UUID = UUID()
        /// The `localID` of the `StoredShelfEntry` the texts belong to.
        fileprivate(set) var shelfEntryLocalID: UUID = UUID()
        /// One line of at most `BagTextRules.maxCharacters` characters, nil without one. Shown as
        /// typed, never translated, logged or sent.
        fileprivate(set) var name: String?
        /// The person's own maker (roaster), under the same rules.
        fileprivate(set) var maker: String?

        fileprivate init(localID: UUID, shelfEntryLocalID: UUID, name: String?, maker: String?) {
            self.localID = localID
            self.shelfEntryLocalID = shelfEntryLocalID
            self.name = name
            self.maker = maker
        }
    }
}

extension OwnBagText {
    /// A new record for the bag, not yet in a store; nil when both texts are blank. Throws
    /// before anything is made.
    static func make(shelfEntry shelfEntryLocalID: UUID, name: String?, maker: String?, localID: UUID = UUID()) throws -> OwnBagText? {
        let name = try BagTextRules.checked(name)
        let maker = try BagTextRules.checked(maker)
        guard name != nil || maker != nil else {
            return nil
        }
        return OwnBagText(localID: localID, shelfEntryLocalID: shelfEntryLocalID, name: name, maker: maker)
    }

    /// Takes the values of `other`, a record `make` checked.
    func replace(with other: OwnBagText) {
        name = other.name
        maker = other.maker
    }
}

extension OwnBagText: SavedValuesRestorable {
    static func savedCopy(of model: OwnBagText, in context: ModelContext) throws -> OwnBagText? {
        let localID = model.localID
        var descriptor = FetchDescriptor<OwnBagText>(predicate: #Predicate<OwnBagText> { text in text.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    static var restoredProperties: [RestoredProperty<OwnBagText>] {
        [
            .attribute("shelfEntryLocalID", \.shelfEntryLocalID),
            .attribute("name", \.name),
            .attribute("maker", \.maker),
        ]
    }
}
