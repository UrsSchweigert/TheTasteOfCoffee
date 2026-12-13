import Foundation
import Observation
import SwiftUI

/// The photos of the brews of one bag, newest first (M2-T118): the gallery's own read of the store
/// (`BrewPhotoGalleryModel`: removed brews are left out), narrowed to this bag. Nothing is stored or sent.
@MainActor
@Observable
final class BagPhotosModel {
    let shelfEntryID: UUID
    private let gallery: BrewPhotoGalleryModel

    init(shelfEntry shelfEntryID: UUID, gallery: BrewPhotoGalleryModel) {
        self.shelfEntryID = shelfEntryID
        self.gallery = gallery
    }

    convenience init(shelfEntry: UUID, store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.init(shelfEntry: shelfEntry, gallery: BrewPhotoGalleryModel(store: store, vocabulary: vocabulary, language: language))
    }

    /// This bag's photos only; another bag's, or a brew without a bag, never. A Brew Shot picture that several of
    /// the bag's brews share (M14-T34) is shown once.
    var items: [BrewPhotoGalleryItem] {
        BrewPhotoGalleryItem.oncePerBag(gallery.allItems.filter { item in item.shelfEntryID == shelfEntryID })
    }

    var loadFailed: Bool { gallery.loadFailed }

    func reload() {
        gallery.reload()
    }
}

/// "Photos of this Bag" on the bag screen (M2-T118), always in the list and open when the screen opens (M2-T180): the bag's brew photos as tiles. A
/// tap pushes the viewer the gallery uses (`BrewPhotoRoute`, registered at the stack root). The tiles are buttons that
/// push onto the root path: links in one list row would all fire together.
struct BagPhotosSection: View {
    let model: BagPhotosModel
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .body) private var cellMinimum: CGFloat = 88

    var body: some View {
        CollapsibleFormSection(title: L10n.shelfEntryPhotosHeader, identifier: "form-photos", info: emptyInfo, startsOpen: true) {
            if model.loadFailed {
                Text(L10n.shelfStoreErrorTitle)
                    .secondaryText()
            } else if model.items.isEmpty {
                Text(L10n.shelfEntryPhotosEmptyShort)
                    .secondaryText()
                    .accessibilityIdentifier("bag-photos-empty")
            } else {
                grid
            }
        }
    }

    /// With no photo the group shows one short line; the sentence that says whose photos these are is behind the
    /// header's info icon (M2-T183). Nothing to explain once there are photos.
    private var emptyInfo: InfoSpec? {
        guard !model.loadFailed, model.items.isEmpty else {
            return nil
        }
        return InfoSpec(L10n.shelfEntryPhotosEmpty, identifier: "info-bag-photos-empty")
    }

    private var grid: some View {
        let columns = dynamicTypeSize.isAccessibilitySize
            ? [GridItem(.flexible(), spacing: BrewPhotoGalleryLayout.spacing)]
            : [GridItem(.adaptive(minimum: cellMinimum), spacing: BrewPhotoGalleryLayout.spacing)]
        return LazyVGrid(columns: columns, spacing: BrewPhotoGalleryLayout.spacing) {
            ForEach(model.items) { item in
                Button {
                    rootPath?.wrappedValue.append(BrewPhotoRoute(photoLocalID: item.id))
                } label: {
                    BrewPhotoGalleryCell(url: item.fileURL)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(Text(verbatim: item.accessibilityLabel))
                .accessibilityHint(Text(L10n.homePhotoHint))
                .accessibilityIdentifier("bag-photo")
            }
        }
        // A deleted photo goes and the tiles after it move up (M2-T112).
        .animatesRemovals(of: model.items.map(\.id))
        .padding(.vertical, 4)
    }
}
