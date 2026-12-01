import Foundation

/// What the note row and the editor offer for an entitlement (M4-T20, ADR 0044, ADR 0046). The
/// answer comes only from the entitlement's two rules, never from its state.
///
/// - Add and edit need `canAddOrEditPaidContent()` (trial or subscribed).
/// - Read and delete need `canReadOrDeleteExistingContent()` (every state), so a note of an ended
///   subscription is still shown and can be deleted, and is never lost.
/// - Where add or edit is not allowed the row offers the upgrade entry instead (`showsUpgrade`).
struct NoteActions: Equatable, Sendable {
    /// The note may be added or edited: the row opens the editor.
    let canWrite: Bool
    /// The existing note may be read.
    let canRead: Bool
    /// The existing note may be deleted (there is one, and the entitlement allows it).
    let canDelete: Bool
    /// Add and edit are replaced by the upgrade entry.
    let showsUpgrade: Bool

    init(entitlement: Entitlement, hasNote: Bool) {
        canWrite = entitlement.canAddOrEditPaidContent()
        canRead = hasNote && entitlement.canReadOrDeleteExistingContent()
        canDelete = hasNote && entitlement.canReadOrDeleteExistingContent()
        showsUpgrade = !entitlement.canAddOrEditPaidContent()
    }
}

/// The text being typed in the editor, against the limit of `PrivateNoteRules`.
struct NoteDraft: Equatable, Sendable {
    var text: String

    /// The characters the user sees (`String.count`, as the store counts them).
    var count: Int { text.count }

    var limit: Int { PrivateNoteRules.maxCharacters }

    /// How many characters are over the limit; 0 within it. A longer text is never cut: Save is
    /// off until the user shortens it.
    var overLimit: Int { max(0, count - limit) }

    /// Save is on for a text the store accepts. A blank text is not saved: the editor deletes the
    /// note through Delete.
    var canSave: Bool {
        (try? PrivateNoteRules.check(text)) != nil
    }

    /// The text differs from the stored one.
    func hasChanges(from stored: String?) -> Bool {
        text != (stored ?? "")
    }
}

/// The subject of a place's note: the raw value of `MKMapItem.identifier` and nothing else (the
/// place's name, address and position are never kept). Nil when the place has no identifier or
/// the value is not one `PlaceIdentifier` accepts, so a place without one has no note row.
enum PlaceNoteSubject {
    static func subject(forMapItemIdentifier rawValue: String?) -> PrivateNoteSubject? {
        guard let rawValue, let identifier = PlaceIdentifier(rawValue: rawValue) else {
            return nil
        }
        return .place(identifier)
    }
}

extension PlaceNoteSubject {
    /// Whether a nearby tile opens the place sheet (M4-T20, owner-specified tap: Apple Maps). The sheet exists for
    /// the note, so it opens only when the place has an identifier and the user may write notes or already has a
    /// note for the place (to read or delete it). Otherwise (free or expired without a note, iOS 17, no
    /// identifier) the tap opens Apple Maps directly, as before.
    static func opensSheet(mapItemIdentifier: String?, entitlement: Entitlement, hasNote: Bool) -> Bool {
        guard subject(forMapItemIdentifier: mapItemIdentifier) != nil else {
            return false
        }
        return entitlement.canAddOrEditPaidContent() || hasNote
    }
}
