import Foundation
import Observation

/// Rating one brew (M2-T20, docs/04 F3), right after it was logged or later from the brew
/// list.
///
/// - The screen edits `draft`, never the stored brew. `save()` stores the rating and queues
///   it through `AccountStore.rateBrew` in one save, so it works offline: a brew the server
///   has goes out as `PUT /brews/{brew_id}`, a brew not sent yet in its own create
///   (ADR 0025).
/// - A brew that already has a rating opens with it. Saving it unchanged writes nothing, so
///   no update is queued.
/// - A brew stored with a newer vocabulary than the bundled one (picked on a newer app) opens
///   read-only (`isReadOnly`): the draft keeps only the ids this build knows, so saving it
///   could drop flavour notes or intensities it does not know.
/// - An unrated brew offers an earlier rating (`lastRating`, from `lastRatingSource`), which
///   `useLastRating()` copies into the draft. A repeat brew then needs only the changes, not
///   eight new scores. It is never copied without that tap. The offer is the newest rating of
///   an earlier brew of the same bag; else of the same bean on any bag; else, for a brew
///   started as a repeat of the last brew, that brew's rating (ADR 0026, Addendum M2-T27).
///   A later brew's rating is never offered.
/// - Averages in context (M2-T48): `markers(for:)` gives a criterion's slider the mean of the
///   user's OTHER rated, not removed brews of the same shelf entry (this brew is left out,
///   `StatisticsRules.coffeeAverages(excluding:)`), and the optional community value (M4). It
///   answers nil until the criterion has a score in the draft, so the average does not anchor
///   the rating; a brew opened with a rating has its scores at once. The numbers are fixed
///   when the screen opens (and when the store changes), not when a slider moves.
@MainActor
@Observable
final class RatingFormModel {
    /// Where the offered rating comes from; the screen says so.
    enum RatingSource: Equatable, Sendable {
        /// An earlier brew of the same shelf entry.
        case sameBag
        /// An earlier brew of the same bean, on another shelf entry.
        case sameBean
        /// The brew this one repeated (`BrewFormModel.copiedBrewID`).
        case repeatedBrew
    }

    enum Failure: Equatable, Sendable {
        /// The brew is gone (removed here, or on another device and pulled).
        case notFound
        /// A criterion has no score; the contract's `Scores` requires all of them.
        case incomplete
        /// The local store could not save; nothing was changed.
        case saveFailed
        /// The local store could not remove the brew; nothing was changed (M2-T57).
        case deleteFailed
    }

    let brewLocalID: UUID
    let store: AccountStore
    var draft: RatingDraft
    private(set) var bean: ShelfBeanSummary
    private(set) var method: Vocabulary.Method?
    private(set) var brewedAt: Date?
    /// Whether the brew had a rating when the screen opened.
    private(set) var wasRated: Bool
    /// The rating offered while the brew has none (see `lastRatingSource`).
    private(set) var lastRating: RatingValues?
    /// Where `lastRating` comes from, nil without an offer.
    private(set) var lastRatingSource: RatingSource?
    private(set) var failure: Failure?
    /// Whether the rating was saved at least once.
    private(set) var didSave = false
    /// The brew's `vocabulary_version` is newer than the bundled one: the rating is shown but
    /// cannot be changed.
    private(set) var isReadOnly = false

    /// The server id of the brew's bean, for the community read (M4-T23); nil while the bean has none yet.
    private(set) var beanServerID: String?
    /// The community's means by criterion (M4-T23: `RatingScreen` sets them from the server's answer, for the session only).
    private(set) var communityValues: [Vocabulary.Criterion: CommunityValue] = [:]
    /// The user's other rated brews of this shelf entry (M2-T48).
    private(set) var otherBrews = CoffeeAverages(ratedBrews: 0, rows: [], methods: [])

    /// Stores the rating and saves (`AccountStore.rateBrew`). Tests replace it to make the
    /// write fail.
    private let rate: (AccountStore, StoredBrew, RatingValues) throws -> Void

    /// `repeatedFrom` is the brew a repeat copied (M2-T27), nil for any other brew.
    init(
        brew localID: UUID,
        store: AccountStore,
        repeatedFrom: UUID? = nil,
        rate: @escaping (AccountStore, StoredBrew, RatingValues) throws -> Void = { store, brew, rating in
            try store.rateBrew(brew, rating: rating)
        }
    ) {
        brewLocalID = localID
        self.store = store
        self.rate = rate
        let brew = try? store.brew(localID: localID)
        if let brew, brew.syncState != .pendingDelete {
            bean = ShelfBeanSummary(bag: brew.shelfEntry)
            beanServerID = brew.shelfEntry?.bean?.serverID
            method = brew.method
            brewedAt = brew.brewedAt
            let stored = brew.rating
            wasRated = stored != nil
            draft = RatingDraft(stored)
            let readOnly = RatingFormModel.isNewer(brew)
            isReadOnly = readOnly
            let offer = stored == nil && !readOnly
                ? RatingFormModel.offeredRating(for: brew, store: store, repeatedFrom: repeatedFrom)
                : nil
            lastRating = offer?.rating
            lastRatingSource = offer?.source
            failure = nil
        } else {
            bean = ShelfBeanSummary(nil)
            method = nil
            brewedAt = nil
            wasRated = false
            draft = RatingDraft()
            lastRating = nil
            lastRatingSource = nil
            failure = .notFound
        }
        otherBrews = RatingFormModel.averagesOfOthers(brewLocalID: localID, store: store)
    }

    /// The averages of the other rated brews of `brewLocalID`'s shelf entry; empty when the
    /// brew or its entry is not in the store.
    static func averagesOfOthers(brewLocalID: UUID, store: AccountStore) -> CoffeeAverages {
        let none = CoffeeAverages(ratedBrews: 0, rows: [], methods: [])
        guard let brew = try? store.brew(localID: brewLocalID), let entry = brew.shelfEntry else {
            return none
        }
        return StatisticsRules.coffeeAverages(
            of: StatisticsBrew.values(of: entry.brews),
            shelfEntry: entry.localID,
            excluding: brewLocalID
        )
    }

    /// The rating of the newest other brew of the same shelf entry brewed no later than
    /// `brew`, nil if none of them is rated.
    static func latestEarlierRating(of brew: StoredBrew) -> RatingValues? {
        guard let entry = brew.shelfEntry else {
            return nil
        }
        let earlier = entry.liveBrewsNewestFirst.first { other in
            other.localID != brew.localID
                && other.brewedAtMilliseconds <= brew.brewedAtMilliseconds
                && other.rating != nil
        }
        return earlier?.rating
    }

    /// The rating offered to `brew`, with where it comes from: the newest rating of an earlier
    /// brew of the same shelf entry; else of the same bean on any shelf entry; else the rating
    /// of `repeatedFrom`, the brew it repeated. Every candidate is another brew, not removed,
    /// brewed no later than `brew`. Nil when there is none.
    static func offeredRating(
        for brew: StoredBrew,
        store: AccountStore,
        repeatedFrom: UUID?
    ) -> (rating: RatingValues, source: RatingSource)? {
        if let rating = latestEarlierRating(of: brew) {
            return (rating, .sameBag)
        }
        if let beanID = brew.shelfEntry?.bean?.localID {
            let sameBean = ((try? store.brewsNewestFirst()) ?? []).first { other in
                other.shelfEntry?.bean?.localID == beanID && isEarlierRated(other, than: brew)
            }
            if let rating = sameBean?.rating {
                return (rating, .sameBean)
            }
        }
        if let repeatedFrom,
           let repeated = try? store.brew(localID: repeatedFrom),
           repeated.syncState != .pendingDelete,
           isEarlierRated(repeated, than: brew),
           let rating = repeated.rating {
            return (rating, .repeatedBrew)
        }
        return nil
    }

    /// Whether `other` is another brew than `brew`, brewed no later, with a rating.
    private static func isEarlierRated(_ other: StoredBrew, than brew: StoredBrew) -> Bool {
        other.localID != brew.localID
            && other.brewedAtMilliseconds <= brew.brewedAtMilliseconds
            && other.rating != nil
    }

    /// Whether "Start from the last rating" is offered: the brew has no rating of its own
    /// yet and one of the three sources has one (the bag, the same coffee on any bag, or the
    /// repeated brew; ADR 0026, addendum M2-T27).
    var offersLastRating: Bool {
        lastRating != nil && failure != .notFound && !isReadOnly
    }

    /// Whether `brew` was stored with a newer vocabulary than this build bundles.
    static func isNewer(_ brew: StoredBrew) -> Bool {
        brew.vocabularyVersion > Vocabulary.version
    }

    /// Copies the last rating of the bag into the draft (only what the bundled vocabulary
    /// knows; see `RatingDraft.init(_:)`).
    func useLastRating() {
        guard let lastRating else {
            return
        }
        draft = RatingDraft(lastRating)
        if failure == .incomplete, draft.isComplete {
            failure = nil
        }
    }

    /// Whether `save()` would write: every criterion has a score and the brew exists.
    var canSave: Bool {
        draft.isComplete && failure != .notFound && !isReadOnly
    }

    // MARK: - Controls

    /// The text of a criterion's score, nil while it has none.
    func scoreText(for criterion: Vocabulary.Criterion, locale: Locale = .current) -> String? {
        draft.score(for: criterion).map { score in RatingFormat.score(score, locale: locale) }
    }

    /// What VoiceOver reads as a criterion's value, "7.5 of 10" (M2-T33); nil while it has no
    /// score.
    func spokenScoreText(for criterion: Vocabulary.Criterion, locale: Locale = .current) -> String? {
        draft.score(for: criterion).map { score in RatingFormat.spokenScore(score, locale: locale) }
    }

    /// Where a criterion's slider stands: its score, or the middle of the scale while it has
    /// none (the slider then shows "Not set" next to it).
    func sliderValue(for criterion: Vocabulary.Criterion) -> Double {
        draft.score(for: criterion) ?? RatingDraft.scale.middle
    }

    /// The slider moved: the score is snapped onto the scale's half steps.
    func setSliderValue(_ value: Double, for criterion: Vocabulary.Criterion) {
        draft.setScore(value, for: criterion)
        clearIncompleteOnceComplete()
    }

    /// The slider was touched: a criterion without a score takes the value the slider shows,
    /// so a touch without a move sets it too.
    func beginSliding(_ criterion: Vocabulary.Criterion) {
        if draft.score(for: criterion) == nil {
            draft.setScore(sliderValue(for: criterion), for: criterion)
            clearIncompleteOnceComplete()
        }
    }

    /// The markers of a criterion's slider (M2-T48): nil while the draft has no score for it
    /// (hidden, so the average does not anchor the rating), and nil when there is nothing to
    /// show, that is no other rated brew scores it and there is no community value.
    func markers(for criterion: Vocabulary.Criterion) -> SliderMarkers? {
        guard draft.score(for: criterion) != nil else {
            return nil
        }
        let own = otherBrews.rows.first { row in row.criterion == criterion }?.mean
        let community = communityValues[criterion]
        guard own != nil || community != nil else {
            return nil
        }
        return SliderMarkers(own: own, community: community)
    }

    /// Sets the community's values (M4-T23, from `CommunityState.values`, never stored). The slider then
    /// shows a second marker for each, once its score is set.
    func setCommunityValues(_ values: [Vocabulary.Criterion: CommunityValue]) {
        communityValues = values
    }

    func toggle(_ note: Vocabulary.FlavourNote) {
        draft.toggle(note)
    }

    private func clearIncompleteOnceComplete() {
        if failure == .incomplete, draft.isComplete {
            failure = nil
        }
    }

    // MARK: - Writes

    /// Stores the rating on the brew and queues it. Returns whether it was written; when not,
    /// `failure` says why.
    @discardableResult
    func save() -> Bool {
        guard failure != .notFound, !isReadOnly else {
            return false
        }
        guard let values = draft.values else {
            failure = .incomplete
            return false
        }
        do {
            guard let brew = try store.brew(localID: brewLocalID), brew.syncState != .pendingDelete else {
                failure = .notFound
                return false
            }
            guard !RatingFormModel.isNewer(brew) else {
                isReadOnly = true
                return false
            }
            if brew.rating == values {
                // Nothing changed: no write, so no update is queued or sent.
                failure = nil
                return true
            }
            // A failed write puts the brew's saved fields back (`AccountStore.write`), so
            // nothing half-made stays in the shared context for the engine to save.
            try store.write {
                try rate(store, brew, values)
            }
            failure = nil
            didSave = true
            wasRated = true
            lastRating = nil
            lastRatingSource = nil
            return true
        } catch {
            failure = .saveFailed
            return false
        }
    }

    /// Removes the brew on the device (M2-T57, `AccountStore.markDeleted`): through the local
    /// store and the outbox, so it works offline and syncs like every delete; its device-only
    /// photos go with it. Returns whether the brew is gone (a brew already gone counts); when
    /// not, `failure` is `deleteFailed` and nothing was changed.
    @discardableResult
    func deleteBrew() -> Bool {
        do {
            if let brew = try store.brew(localID: brewLocalID), brew.syncState != .pendingDelete {
                try store.markDeleted(brew)
            }
            failure = .notFound
            return true
        } catch {
            failure = .deleteFailed
            return false
        }
    }

    /// Reads the brew again (a pull may have removed it).
    func refresh() {
        guard let brew = try? store.brew(localID: brewLocalID), brew.syncState != .pendingDelete else {
            failure = .notFound
            return
        }
        bean = ShelfBeanSummary(bag: brew.shelfEntry)
        beanServerID = brew.shelfEntry?.bean?.serverID
        method = brew.method
        brewedAt = brew.brewedAt
        otherBrews = RatingFormModel.averagesOfOthers(brewLocalID: brewLocalID, store: store)
        if RatingFormModel.isNewer(brew) {
            isReadOnly = true
            lastRating = nil
            lastRatingSource = nil
        }
        if failure == .notFound {
            failure = nil
        }
    }
}

/// What a rating slider marks (M2-T48): the mean of the user's other rated brews of the
/// coffee and, in M4, the community's value. Either may be nil, not both.
struct SliderMarkers: Equatable, Sendable {
    /// Unrounded; shown with `StatisticsRules.meanStyle()`.
    let own: Double?
    let community: CommunityValue?

    /// A position on the track, 0 to 1, for a value on the shown scale (the averages' scale,
    /// M2-T138; the slider's own while the app rates on it).
    static func fraction(of value: Double) -> Double {
        let scale = RatingScale.shownScale
        let span = scale.maximum - scale.minimum
        guard span > 0 else {
            return 0
        }
        return min(1, max(0, (value - scale.minimum) / span))
    }
}
