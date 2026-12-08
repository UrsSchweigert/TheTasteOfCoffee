import Foundation
import Observation

/// The last brew photos for the title screen's tiles (M2-T55): the newest
/// `RecentPhotosModel.limit` photos of the account's store, read from the device only. Fewer
/// than the limit are shown when there are fewer, and none when there are none: there are no
/// placeholder pictures. A photo whose brew is gone or removed on the device is not shown (as in
/// the gallery). A tap opens the photo in the brew photo viewer (M2-T43b).
@MainActor
@Observable
final class RecentPhotosModel {
    /// How many tiles the model reads at most (M2-T90). The title screen shows at most two rows of them
    /// (`HomeRecentPhotosLayout`), as many as fit the width; this is more than any width needs, and
    /// the view shows the first ones of the newest-first list.
    static let limit = 32

    struct Tile: Identifiable, Equatable, Sendable {
        /// The photo record's `localID`; the viewer's route.
        let id: UUID
        /// The JPEG; nil when the file is missing (the record stays).
        let fileURL: URL?
        /// "Espresso, Ethiopia washed bag, 12 Nov 2026", the gallery's label.
        let accessibilityLabel: String
        /// The short line under the tile: the method and the day, "Espresso, 12 Nov 2026" (M2-T59).
        let caption: String
    }

    let store: AccountStore
    private let vocabulary: VocabularyStore
    private let language: VocabularyLanguage
    private let locale: Locale
    private let calendar: Calendar
    private let bundle: Bundle
    private let limit: Int
    private(set) var tiles: [Tile] = []

    init(
        store: AccountStore,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        locale: Locale = .current,
        calendar: Calendar = .current,
        bundle: Bundle = .main,
        limit: Int = RecentPhotosModel.limit
    ) {
        self.limit = limit
        self.store = store
        self.vocabulary = vocabulary
        self.language = language
        self.locale = locale
        self.calendar = calendar
        self.bundle = bundle
    }

    /// Reads the store again; a failed read leaves the tiles as they were.
    func reload() {
        do {
            tiles = try readTiles()
        } catch {
            // The shelf shows its own store error; the photo row keeps what it had.
        }
    }

    /// One fetch of the photos, one of the brews and one listing of the photo folder; the label
    /// is made for the photos read (up to `limit`, 32); the view shows two rows of them (8 on a 393 pt phone) and decodes no thumbnail for the hidden tiles.
    private func readTiles() throws -> [Tile] {
        let photos = try store.allBrewPhotos()
        guard !photos.isEmpty else {
            return []
        }
        let brews = try store.brewsByLocalID()
        let files = store.brewPhotoFiles
        let present = Set(files?.entryNames() ?? [])
        let texts = BrewPhotoTexts(vocabulary: vocabulary, language: language, locale: locale, calendar: calendar, bundle: bundle)
        var result: [Tile] = []
        var shown = Set<String>()
        for photo in photos {
            guard let brew = brews[photo.brewLocalID], brew.syncState != .pendingDelete else {
                continue
            }
            let name = photo.fileName
            // One Brew Shot picture can belong to several brews (M14-T34): the row shows it once, with its newest brew.
            guard shown.insert(name).inserted else {
                continue
            }
            result.append(Tile(
                id: photo.localID,
                fileURL: present.contains(name) ? files?.url(of: name) : nil,
                accessibilityLabel: texts.photoLabel(method: brew.method, bag: brew.shelfEntry, date: photo.createdAt),
                caption: texts.photoCaption(method: brew.method, date: photo.createdAt)
            ))
            if result.count == limit {
                break
            }
        }
        return result
    }
}
