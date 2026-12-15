import Foundation
import SwiftData

// Private notes in the account's store (M4-T19, ADR 0044). One note per subject: a second save
// for the same recipe, brew or place replaces the text of the note it has. Nothing here queues an
// outbox operation: a note never leaves the device.
//
// Entitlement (ADR 0044, ADR 0046): adding or editing asks `canAddOrEditPaidContent()`, reading and
// deleting ask `canReadOrDeleteExistingContent()`. The caller passes the entitlement it has
// (`EntitlementProvider.current()`); this code never looks at the state itself. A note is never
// deleted because a subscription ended.
//
// A note goes with its subject: removing a brew or a recipe on the device removes its note in
// the same save (`markDeleted`, and `deleteFromDevice` for the sync engine, the pull and a
// discarded sync issue). A place note stays until the user deletes it. "Remove Data of Other
// Accounts" and account deletion delete the store file, and the notes with it; a sign-out keeps
// the store, and the notes with it.

extension AccountStore {
    // MARK: - Read

    /// The note of `subject`, nil when it has none.
    func privateNote(for subject: PrivateNoteSubject, entitlement: Entitlement) throws -> PrivateNote? {
        guard entitlement.canReadOrDeleteExistingContent() else {
            throw PrivateNoteError.notEntitled
        }
        return try privateNoteRecords(for: subject).first
    }

    /// Every note of the account, the latest change first.
    func allPrivateNotes(entitlement: Entitlement) throws -> [PrivateNote] {
        guard entitlement.canReadOrDeleteExistingContent() else {
            throw PrivateNoteError.notEntitled
        }
        return try context.fetch(FetchDescriptor<PrivateNote>(sortBy: [
            SortDescriptor(\PrivateNote.updatedAt, order: .reverse),
            SortDescriptor(\PrivateNote.createdAt, order: .reverse),
        ]))
    }

    // MARK: - Add or edit

    /// Saves `text` as the note of `subject`: a new note, or the new text of the one it has. One
    /// write apart (`writeApart`): on failure nothing changes.
    ///
    /// Refused, before anything changes, when the entitlement does not allow an add or an edit
    /// (`notEntitled`), when the text is over the limit (`textTooLong`, never cut) or empty
    /// (`textEmpty`), and for a recipe or a brew that is not in this store or that the user
    /// removed (`subjectNotFound`). A place is not checked: the store holds no places.
    @discardableResult
    func savePrivateNote(_ text: String, for subject: PrivateNoteSubject, entitlement: Entitlement, at date: Date = Date()) throws -> PrivateNote {
        guard entitlement.canAddOrEditPaidContent() else {
            throw PrivateNoteError.notEntitled
        }
        try PrivateNoteRules.check(text)
        guard try privateNoteSubjectIsLive(subject) else {
            throw PrivateNoteError.subjectNotFound
        }
        // The body hands back the local id, a plain value: a model of the throwaway context is
        // never read after the write (`writeApart`).
        let localID = try writeApart { () throws -> UUID in
            let existing = try privateNoteRecords(for: subject)
            if let note = existing.first {
                try note.replaceText(text, at: date)
                // A second note of one subject should not exist; if one does, it goes now.
                for extra in existing.dropFirst() {
                    context.delete(extra)
                }
                try save()
                return note.localID
            }
            let note = try PrivateNote.make(subject: subject, text: text, at: date)
            context.insert(note)
            try save()
            return note.localID
        }
        guard let note = try privateNoteRecords(for: subject).first(where: { record in record.localID == localID }) else {
            throw WriteApartError.modelNotFound
        }
        return note
    }

    // MARK: - Delete

    /// Deletes the note of `subject`. A subject without a note changes nothing. Allowed in every
    /// entitlement state that may read (ADR 0044: an ended subscription still deletes). A write
    /// apart (`writeApart`): on failure nothing changes.
    func deletePrivateNote(for subject: PrivateNoteSubject, entitlement: Entitlement) throws {
        guard entitlement.canReadOrDeleteExistingContent() else {
            throw PrivateNoteError.notEntitled
        }
        try writeApart {
            let notes = try privateNoteRecords(for: subject)
            if notes.isEmpty {
                return
            }
            for note in notes {
                context.delete(note)
            }
            try save()
        }
    }

    /// Deletes the note of `item` from the context when `item` is a brew or a recipe (the user's
    /// delete, or a removal by sync). Does not save, and asks no entitlement: the note goes with
    /// its subject.
    func removePrivateNote<Model: PersistentModel>(ofRemoved item: Model) throws {
        let subject: PrivateNoteSubject
        if let brew = item as? StoredBrew {
            subject = .brew(brew.localID)
        } else if let recipe = item as? StoredRecipe {
            subject = .recipe(recipe.localID)
        } else {
            return
        }
        for note in try privateNoteRecords(for: subject) {
            context.delete(note)
        }
    }

    // MARK: - Helpers

    /// The notes of `subject`, oldest first (there is at most one).
    private func privateNoteRecords(for subject: PrivateNoteSubject) throws -> [PrivateNote] {
        let kind = subject.kind.rawValue
        let key = subject.key
        return try context.fetch(FetchDescriptor<PrivateNote>(
            predicate: #Predicate<PrivateNote> { note in note.kindRaw == kind && note.subjectKey == key },
            sortBy: [SortDescriptor(\PrivateNote.createdAt)]
        ))
    }

    /// Whether a note may be added to `subject`: a recipe or a brew in this store that the user
    /// has not removed, or any place.
    private func privateNoteSubjectIsLive(_ subject: PrivateNoteSubject) throws -> Bool {
        switch subject {
        case .recipe(let localID):
            guard let recipe = try recipe(localID: localID) else {
                return false
            }
            return recipe.syncState != .pendingDelete
        case .brew(let localID):
            guard let brew = try brew(localID: localID) else {
                return false
            }
            return brew.syncState != .pendingDelete
        case .place:
            return true
        }
    }
}
