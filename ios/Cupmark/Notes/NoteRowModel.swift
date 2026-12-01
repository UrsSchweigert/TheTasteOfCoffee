import Foundation
import Observation

/// The state of one note row and its editor (M4-T20): the stored text of one subject and the
/// entitlement it was read with. Reads and writes go through `AccountStore`'s private-note
/// functions, which refuse what the entitlement does not allow; nothing here is queued or sent
/// (ADR 0044).
@MainActor
@Observable
final class NoteRowModel {
    enum Failure: Equatable, Sendable {
        case loadFailed
        case saveFailed
        case deleteFailed
    }

    let store: AccountStore
    let subject: PrivateNoteSubject

    /// The entitlement of the last read; `free` until the first one.
    private(set) var entitlement: Entitlement = .free
    /// The stored text, nil without a note.
    private(set) var text: String?
    /// The first read is done, so the row does not flash "Add a note" before it.
    private(set) var hasLoaded = false
    private(set) var failure: Failure?

    init(store: AccountStore, subject: PrivateNoteSubject) {
        self.store = store
        self.subject = subject
    }

    var actions: NoteActions {
        NoteActions(entitlement: entitlement, hasNote: text != nil)
    }

    /// Reads the entitlement (no request: `current()`; nil is `free`) and the note.
    func reload(using provider: (any EntitlementProvider)?) async {
        var current = Entitlement.free
        if let provider {
            current = await provider.current()
        }
        reload(entitlement: current)
    }

    /// Reads the note with `entitlement`.
    func reload(entitlement newEntitlement: Entitlement) {
        entitlement = newEntitlement
        do {
            text = try store.privateNote(for: subject, entitlement: newEntitlement)?.text
            failure = nil
        } catch {
            text = nil
            failure = .loadFailed
        }
        hasLoaded = true
    }

    /// Reads the note again with the entitlement already known (after a save of the store).
    func reloadStored() {
        reload(entitlement: entitlement)
    }

    /// Saves `newText` as the note. False, with `failure`, when the store refused (an empty or too
    /// long text, an entitlement that does not allow it, a subject that is gone, a failed write).
    @discardableResult
    func save(_ newText: String) -> Bool {
        do {
            try store.savePrivateNote(newText, for: subject, entitlement: entitlement)
        } catch {
            failure = .saveFailed
            return false
        }
        reloadStored()
        return true
    }

    /// Deletes the note. Allowed in every entitlement state. False, with `failure`, when it failed.
    @discardableResult
    func delete() -> Bool {
        do {
            try store.deletePrivateNote(for: subject, entitlement: entitlement)
        } catch {
            failure = .deleteFailed
            return false
        }
        reloadStored()
        return true
    }

    func clearFailure() {
        if failure == .saveFailed || failure == .deleteFailed {
            failure = nil
        }
    }
}
