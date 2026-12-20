import Foundation

/// What the bag screen tells its caller when it ends (M19-T72, moved out of `ShelfEntryEditorScreen` unchanged): after a
/// save the entry's local id and, except where the screen is the add flow's own confirm step (`isEmbedded`, the caller
/// closes the flow itself), a dismissal; after a removal nil and a dismissal.
struct ShelfEntryEditorFinish: Equatable {
    let reported: UUID?
    let dismisses: Bool

    static func afterSave(_ localID: UUID, isEmbedded: Bool) -> ShelfEntryEditorFinish {
        ShelfEntryEditorFinish(reported: localID, dismisses: !isEmbedded)
    }

    static let afterDelete = ShelfEntryEditorFinish(reported: nil, dismisses: true)
}
