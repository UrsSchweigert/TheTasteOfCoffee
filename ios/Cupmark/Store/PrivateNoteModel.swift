import Foundation
import SwiftData

// Private notes (M4-T19, ADR 0044): text the user typed for themselves on a recipe, a brew or a
// place. A note lives in the account's local store only. It has no `serverID`, no sync state and
// no `vocabularyVersion`; no outbox operation, no pull, no API type, no log and no export ever
// holds it (`PrivateNoteIsolationTests` and `scripts/ios-scripts.test.mjs` check the sources).
//
// The rules a note's values follow are enforced here, in the model: its setters are private to
// this file, so a note is only made by `PrivateNote.make` and changed by `replaceText`, which
// refuse a text over `PrivateNoteRules.maxCharacters` instead of cutting it.

/// What a private note is about.
enum PrivateNoteKind: String, CaseIterable, Sendable {
    case recipe
    case brew
    case place
}

/// A place's identifier as the system allows it to be kept: the raw value of the place's
/// `MKMapItem.Identifier` (ADR 0044, M2-T73), never its name, address or position.
///
/// The raw value is opaque. It is refused when it cannot be such an identifier: empty, longer
/// than `maxLength`, or with a character outside printable ASCII (a space included), so a name or
/// an address passed here by mistake is not stored.
struct PlaceIdentifier: Hashable, Sendable {
    static let maxLength = 256

    let rawValue: String

    init?(rawValue: String) {
        guard !rawValue.isEmpty,
              rawValue.unicodeScalars.count <= PlaceIdentifier.maxLength,
              rawValue.unicodeScalars.allSatisfy({ scalar in (0x21...0x7E).contains(scalar.value) }) else {
            return nil
        }
        self.rawValue = rawValue
    }
}

/// The one recipe, brew or place a note belongs to. A subject has at most one note.
enum PrivateNoteSubject: Hashable, Sendable {
    /// A recipe, by its `localID`.
    case recipe(UUID)
    /// A brew, by its `localID`.
    case brew(UUID)
    /// A place, by its identifier only.
    case place(PlaceIdentifier)

    var kind: PrivateNoteKind {
        switch self {
        case .recipe: .recipe
        case .brew: .brew
        case .place: .place
        }
    }

    /// The key the note stores: the local id's `uuidString`, or the place identifier's raw value.
    var key: String {
        switch self {
        case .recipe(let id), .brew(let id): id.uuidString
        case .place(let identifier): identifier.rawValue
        }
    }

    /// The subject of a stored kind and key; nil for a kind or key this build cannot read.
    init?(kindRaw: String, key: String) {
        switch PrivateNoteKind(rawValue: kindRaw) {
        case .recipe:
            guard let id = UUID(uuidString: key) else { return nil }
            self = .recipe(id)
        case .brew:
            guard let id = UUID(uuidString: key) else { return nil }
            self = .brew(id)
        case .place:
            guard let identifier = PlaceIdentifier(rawValue: key) else { return nil }
            self = .place(identifier)
        case nil:
            return nil
        }
    }
}

/// Why a note was not read, written or deleted. Carries nothing of the text.
enum PrivateNoteError: Error, Equatable, Sendable {
    /// The text has more than `PrivateNoteRules.maxCharacters` characters. Nothing was stored:
    /// a longer text is refused, never cut.
    case textTooLong
    /// The text is empty or only white space. Removing a note is `deletePrivateNote`.
    case textEmpty
    /// The entitlement does not allow this (`Entitlement.canAddOrEditPaidContent()` for an add or
    /// an edit, `canReadOrDeleteExistingContent()` for a read or a delete).
    case notEntitled
    /// The recipe or brew is not in this store, or the user removed it.
    case subjectNotFound
}

/// The limits of a note's text (ADR 0044).
enum PrivateNoteRules {
    /// At most this many characters (`String.count`, what the user sees as characters).
    static let maxCharacters = 2_000

    /// Throws when `text` may not be a note's text: over the limit, or empty.
    static func check(_ text: String) throws {
        if text.count > maxCharacters {
            throw PrivateNoteError.textTooLong
        }
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw PrivateNoteError.textEmpty
        }
    }
}

extension CupmarkSchemaV8 {
    /// One private note (schema version 8, M4-T19, ADR 0044). It names its subject by kind and
    /// key, not by a relationship, so the models of version 7 keep their hashes. It holds no
    /// name, address or position of a place: only the identifier, as `subjectKey`.
    @Model
    final class PrivateNote {
        @Attribute(.unique) var localID: UUID = UUID()
        /// A `PrivateNoteKind` raw value.
        fileprivate(set) var kindRaw: String = ""
        /// The subject's key (`PrivateNoteSubject.key`): a recipe's or a brew's `localID`, or a
        /// place's `MKMapItem.Identifier` raw value.
        fileprivate(set) var subjectKey: String = ""
        /// The text as typed, at most `PrivateNoteRules.maxCharacters` characters. Shown as typed,
        /// never translated, logged or sent.
        fileprivate(set) var text: String = ""
        fileprivate(set) var createdAt: Date = Date.distantPast
        /// The last change of the text.
        fileprivate(set) var updatedAt: Date = Date.distantPast

        fileprivate init(localID: UUID, subject: PrivateNoteSubject, text: String, createdAt: Date) {
            self.localID = localID
            self.kindRaw = subject.kind.rawValue
            self.subjectKey = subject.key
            self.text = text
            self.createdAt = createdAt
            self.updatedAt = createdAt
        }
    }
}

extension PrivateNote {
    /// A new note on `subject`, not yet in a store. Throws `PrivateNoteError.textTooLong` or
    /// `textEmpty` before anything is made.
    static func make(subject: PrivateNoteSubject, text: String, at date: Date, localID: UUID = UUID()) throws -> PrivateNote {
        try PrivateNoteRules.check(text)
        return PrivateNote(localID: localID, subject: subject, text: text, createdAt: date)
    }

    /// Replaces the text. A text the rules refuse throws and leaves the note as it was.
    func replaceText(_ newText: String, at date: Date) throws {
        try PrivateNoteRules.check(newText)
        text = newText
        updatedAt = date
    }

    /// The subject; nil for a kind or key this build cannot read.
    var subject: PrivateNoteSubject? {
        PrivateNoteSubject(kindRaw: kindRaw, key: subjectKey)
    }
}

extension PrivateNote: SavedValuesRestorable {
    static func savedCopy(of model: PrivateNote, in context: ModelContext) throws -> PrivateNote? {
        let localID = model.localID
        var descriptor = FetchDescriptor<PrivateNote>(predicate: #Predicate<PrivateNote> { note in note.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    static var restoredProperties: [RestoredProperty<PrivateNote>] {
        [
            .attribute("kindRaw", \.kindRaw),
            .attribute("subjectKey", \.subjectKey),
            .attribute("text", \.text),
            .attribute("createdAt", \.createdAt),
            .attribute("updatedAt", \.updatedAt),
        ]
    }
}
