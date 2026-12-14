import Foundation
import Observation
import UIKit

/// What one open tutorial shows and loads (M10-T22, M10-T23): the shipped content at once, the cached server content
/// right after, the refreshed content when the route answers, and the step photos as they arrive. Nothing here is
/// stored, sent or counted beyond the two reads of the stores; a failure leaves what is shown as it is.
@MainActor
@Observable
final class TutorialModel {
    private(set) var content: TutorialContent
    /// The server pictures that are on the phone, by picture id. A card draws a picture only when its id is in here.
    private(set) var images: [String: UIImage] = [:]
    let language: VocabularyLanguage

    @ObservationIgnored private let shipped: TutorialContent
    @ObservationIgnored private var store: TutorialStore?
    @ObservationIgnored private var pictures: TutorialPictureStore?

    init(content: TutorialContent, language: VocabularyLanguage, store: TutorialStore? = nil, pictures: TutorialPictureStore? = nil) {
        self.shipped = content
        self.content = content
        self.language = language
        self.store = store
        self.pictures = pictures
    }

    /// Builds the stores from the app's client; with no client (not configured, or a launch without a backend) the
    /// shipped content shows alone.
    func attach(client: APIClient?) {
        guard store == nil, let client else { return }
        store = TutorialStore(client: client)
        pictures = TutorialPictureStore(client: client)
    }

    /// The picture a card draws now.
    func pictureSource(at index: Int) -> TutorialPictureSource? {
        content.pictureSource(forStepAt: index, loaded: Set(images.keys))
    }

    /// The picture as an image, for a server picture.
    func image(for id: String) -> UIImage? { images[id] }

    /// Runs when the tutorial opens: cached content first (no wait), then the route, then the first card's picture and the
    /// next one's.
    func start(at index: Int = 0) async {
        guard let store else { return }
        if let cached = await store.cachedContent() {
            apply(cached)
        }
        await loadPictures(around: index)
        let refreshed = await store.refreshIfDue()
        if Task.isCancelled { return }
        apply(refreshed)
        // No content (switched off, another step list, nothing cached) wants no picture: the cache is emptied.
        if let pictures {
            await pictures.retain(only: refreshed?.pictureIDs ?? [])
        }
        await loadPictures(around: index)
    }

    /// Loads the picture of the card at `index` and the next card's, when they have server photos.
    func loadPictures(around index: Int) async {
        guard let pictures else { return }
        for candidate in [index, index + 1] {
            guard let id = content.remotePictureID(forStepAt: candidate), images[id] == nil else { continue }
            if let data = await pictures.image(for: id), let image = TutorialPictureDecoding.thumbnail(from: data) {
                images[id] = image
            }
        }
    }

    private func apply(_ server: TutorialServerContent?) {
        content = shipped.merged(with: server)
    }
}
