import Foundation

/// What a tile of the title screen opens (M2-T55). The tiles sit in a list row together with
/// other buttons, so they are plain buttons that set one of these, and `ShelfScreen` shows the
/// screen with `.navigationDestination(item:)`; a `NavigationLink` in such a row would take the
/// whole row's tap. The screens are the ones the value routes `ShelfEntryRoute` and
/// `BrewPhotoRoute` open.
struct HomeBagOpening: Hashable {
    /// The shelf entry's `localID`.
    let localID: UUID
}

struct HomePhotoOpening: Hashable {
    /// The photo record's `localID`.
    let photoLocalID: UUID
}
