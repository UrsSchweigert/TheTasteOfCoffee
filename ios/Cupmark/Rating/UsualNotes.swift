import Foundation

/// "Your usual notes" on the rating screen (M14-T16): the flavour notes the person picked most often in their own
/// ratings, as one-tap chips above the category list. They are counted from the local store each time the screen
/// opens; nothing is stored or sent for them, and a chip is a vocabulary note id like every other pick.
enum UsualNotes {
    /// At most this many chips.
    static let maximum = 8
    /// The row is absent until this many brews are rated.
    static let minimumRatedBrews = 3

    /// The most-picked notes of `ratings`, most first, a note counted once per rating and equal counts in the
    /// vocabulary's order (`PersonalStatistics.rankedFlavourNotes`); none with fewer than `minimumRatedBrews` ratings.
    static func notes(of ratings: [RatingValues]) -> [Vocabulary.FlavourNote] {
        guard ratings.count >= minimumRatedBrews else {
            return []
        }
        return PersonalStatistics.rankedFlavourNotes(of: ratings).prefix(maximum).map { entry in entry.note }
    }

    /// The usual notes for rating `brewLocalID`: from every other rated brew of the store that is not removed.
    @MainActor
    static func notes(excluding brewLocalID: UUID, store: AccountStore) -> [Vocabulary.FlavourNote] {
        let brews = (try? store.brewsNewestFirst()) ?? []
        let ratings = brews.compactMap { brew -> RatingValues? in
            guard brew.localID != brewLocalID, brew.syncState != .pendingDelete else {
                return nil
            }
            return brew.rating
        }
        return notes(of: ratings)
    }
}
