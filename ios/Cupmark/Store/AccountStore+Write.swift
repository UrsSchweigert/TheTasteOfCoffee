import Foundation
import os
import SwiftData

// How the store writes (ADR 0025 and its addenda).
//
// Every write of the app's store runs apart (`writeApart`, `Store/AccountStore+WriteApart.swift`):
// its body works in a throwaway context, which is saved once and then dropped. A failure drops it
// with everything it held, so nothing is put back by hand: the main context, whose models the
// screens hold, never saw the change. The sync engine and the pull write in a sync store of their
// own (`Store/AccountStore+SyncContext.swift`), whose failed save drops its context the same way.
//
// So the main context itself is never changed outside a write. A change found there when a write
// begins or saves, or a `save()` of the main context outside any write, is a programming error:
// it is reported (`StoreFault`, an assertion in the app) and the write or save is refused with
// nothing stored. The stray change stays unsaved in memory and is never stored: every later write
// is refused while it is there, and the main context's follow of a sync save only reads again
// (`followSyncSave`). The next start of the app reads the disk again.
//
// Writes nest: a write apart called inside another one joins it (same throwaway context, same
// save). Its error reaches the outer write, which drops everything together. An inner error that
// the outer body catches does not let the outer write store a part of it: every later save of the
// outer write and its end throw `WriteNestingError.innerWriteFailed`.

/// Thrown when an inner write's error was caught inside its outer write (see above).
enum WriteNestingError: Error, Equatable {
    /// A save after the failed inner write, or the outer write's end, was refused.
    case innerWriteFailed
}

/// What should never happen in the store's writes. Each is logged with a fixed message and passed
/// to `AccountStore.onStoreFault` (an `assertionFailure` in the app; tests record it).
enum StoreFault: Hashable, CaseIterable {
    /// A write apart was saved, but the main context could not follow it
    /// (`AccountStore+WriteApart.swift`). The store refuses later saves only when the rollback
    /// that follows leaves a change in the main context; the follow decides that itself.
    case writeApartNotFollowed
    /// The main context held a change of its own when a write began or saved: a model of the main
    /// context was changed in place. The write was refused.
    case mainContextChanged
    /// `save()` was called on the main context outside any write. Nothing was saved.
    case saveOutsideWrite

    /// The fixed text of the debug assertion (no ids, no values).
    var assertionMessage: String {
        switch self {
        case .writeApartNotFollowed: return "The main context could not follow a write apart."
        case .mainContextChanged: return "A model of the main context was changed outside a write; the write was refused."
        case .saveOutsideWrite: return "The main context was saved outside a write; nothing was saved."
        }
    }
}

/// Thrown by every save once the main context could not follow a write and kept a change
/// (`needsReopening`).
enum StoreSaveError: Error, Equatable {
    /// The store must be opened again (the app's next start, or the next sign-in) before it
    /// saves anything: the next save could otherwise store what the failed follow left.
    case storeNeedsReopening
}

/// Fixed messages only: no ids, no values, no paths.
private let writeLogger = Logger(subsystem: "Cupmark", category: "Store")

extension AccountStore {
    /// Throws while the outermost write goes on after one of its inner writes failed, so
    /// `save()` stores nothing of it.
    func refuseSaveAfterFailedInnerWrite() throws {
        if writeApartState?.innerWriteFailed == true {
            throw WriteNestingError.innerWriteFailed
        }
    }

    /// Throws once the main context could not follow a write and kept a change
    /// (`needsReopening`), so no save stores it. Only a new `AccountStore` on the file (the app's
    /// next start, the next sign-in) saves again: its context reads everything from the disk.
    func refuseSaveWhileNeedsReopening() throws {
        if needsReopening {
            throw StoreSaveError.storeNeedsReopening
        }
    }

    /// Refuses a write or a save of the main context that holds a change of its own (see above):
    /// reports `mainContextChanged` and throws `WriteApartError.mainContextHasChanges`.
    func refuseWhileMainContextHasChanges() throws {
        guard mainContext.hasChanges else {
            return
        }
        reportStoreFault(.mainContextChanged)
        throw WriteApartError.mainContextHasChanges
    }

    /// Logs `fault` with its fixed message, then calls `onStoreFault` (an `assertionFailure` in
    /// the app; a test records it instead).
    func reportStoreFault(_ fault: StoreFault) {
        switch fault {
        case .writeApartNotFollowed:
            writeLogger.fault("The main context could not follow a write apart.")
        case .mainContextChanged:
            writeLogger.fault("A model of the main context was changed outside a write; the write was refused.")
        case .saveOutsideWrite:
            writeLogger.fault("The main context was saved outside a write; nothing was saved.")
        }
        onStoreFault(fault)
    }
}
