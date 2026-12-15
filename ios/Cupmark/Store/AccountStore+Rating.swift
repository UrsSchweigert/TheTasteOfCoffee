import Foundation
import SwiftData

// The rating write (M2-T20, docs/04 F3). Like every `AccountStore` write, it changes the
// brew and queues its operation in one save on the caller's actor, so the sync engine never
// sees half of it (ADR 0025). It runs apart (`writeApart`).

extension AccountStore {
    /// Stores `rating` on `brew` and queues it, as a local edit of the brew:
    /// - a brew the server has gets `pendingUpdate`, and `PUT /brews/{brew_id}` is queued
    ///   unless an update that has not been sent yet already carries it (`enqueueEdit(of:)`);
    /// - a brew whose create has not been sent yet keeps that one create, which then carries
    ///   the rating, since the body is built from the stored brew when it is sent.
    ///
    /// The rating replaces the brew's whole rating, and its ids and scores are those of the
    /// app's vocabulary, `appVersion` (the bundled one; tests inject another). So the brew's
    /// `vocabulary_version` becomes `appVersion`: raised if it was older, since the rating's ids
    /// are picked from it (ids are never removed from a later version,
    /// contracts/vocabulary/CHANGELOG.md), and its scores are on that version's scale (M2-T137,
    /// ADR 0057). This is the one write that moves a rated brew across a change of scale, and
    /// it does so only because it replaces the rating with scores on the new scale.
    ///
    /// One exception (M9-T4, ADR 0071 point 5): a brew whose values the rules of `appVersion` do
    /// not allow (a fully automatic brew in grams under vocabulary 7) stays on the newest version
    /// that allows them and has the same score scale (`StoredBrew.versionWhenRated`), so rating it
    /// neither drops its grams nor sends a brew the server refuses. The rating's ids are then
    /// those of a newer version than the brew's; that is sound while the two versions have the
    /// same rating lists, as 6 and 7 have (v7 changed brew.json only).
    ///
    /// Throws, and changes nothing, when the rating is incomplete or names an unknown id
    /// (`incompleteRating`, `unknownVocabularyID`), when a score is not on the scale of
    /// `appVersion` (`scoreOffScale`), and when the brew was stored with a newer vocabulary than
    /// `appVersion` (`newerVocabulary`; such a brew is read-only, `RatingFormModel.isReadOnly`).
    /// On any failure nothing changes: the write runs apart (`writeApart`).
    func rateBrew(_ brew: StoredBrew, rating: RatingValues, appVersion: Int = Vocabulary.version) throws {
        guard brew.vocabularyVersion <= appVersion else {
            throw LocalStoreError.newerVocabulary(version: brew.vocabularyVersion)
        }
        _ = try rating.apiRating(vocabularyVersion: appVersion)
        let localID = brew.localID
        try writeApart {
            guard let brew = try self.brew(localID: localID) else {
                throw WriteApartError.modelNotFound
            }
            try brew.setRating(rating)
            brew.vocabularyVersion = brew.versionWhenRated(appVersion: appVersion)
            try markUpdated(brew)
        }
    }
}
