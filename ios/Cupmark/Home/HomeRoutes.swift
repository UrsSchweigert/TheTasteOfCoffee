import Foundation

/// What a bag tile of the carousel opens (M2-T55). The tiles sit in a list row together with
/// other buttons, so they are plain buttons that set this, and `ShelfScreen` shows the entry
/// screen with `.navigationDestination(item:)`; a `NavigationLink` in such a row would take the
/// whole row's tap. It is the screen the value route `ShelfEntryRoute` opens.
struct HomeBagOpening: Hashable {
    /// The shelf entry's `localID`.
    let localID: UUID
}
