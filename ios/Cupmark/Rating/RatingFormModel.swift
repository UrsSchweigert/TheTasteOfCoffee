import Foundation
import Observation

/// Rating one brew (M2-T20, docs/04 F3), right after it was logged or later from the brew
/// list.
///
/// - The screen edits `draft`, never the stored brew. `save()` stores the rating and queues
///   it through `AccountStore.rateBrew` in one save, so it works offline: a brew the server
///   has goes out as `PUT /brews/{brew_id}`, a brew not sent yet in its own create
///   (ADR 0025).
/// - A brew that already has a rating opens with it, on the bundled scale (five beans from
///   vocabulary v6): a rating made on an older scale is converted for the draft and rounded to
///   the half step, halves up (`RatingDraft.init(_:madeWith:)`, M2-T140); the stored rating is
///   not changed. Leaving it, or saving it unchanged, writes nothing and queues nothing; once a
///   score, intensity, note or buy again is changed, saving stores all eight scores on the
///   bundled scale with the bundled version (`AccountStore.rateBrew`).
/// - A brew stored with a newer vocabulary than the bundled one (picked on a newer app) opens
///   read-only (`isReadOnly`): the draft keeps only the ids this build knows, so saving it
///   could drop flavour notes or intensities it does not know.
/// - An unrated brew offers an earlier rating (`lastRating`, from `lastRatingSource`), which
///   `useLastRating()` copies into the draft. A repeat brew then needs only the changes, not
///   eight new scores. It is never copied without that tap. The offer is on the draft's scale:
///   a rating of an older scale is converted and rounded as above (M2-T140), and a brew whose
///   rating cannot be converted (a newer vocabulary) is not offered. The offer is the newest rating of
///   an earlier brew of the same bag; else of the same bean on any bag; else, for a brew
///   started as a repeat of the last brew, that brew's rating (ADR 0026, Addendum M2-T27).
///   A later brew's rating is never offered.
/// - The rating in two layers (M14-T18, ADR 0080): when the screen asks for it (`layers`) and the brew is unrated and
///   its bag has an earlier rating (`.sameBag`) with all seven other scores, the seven criteria besides Overall are
///   prefilled from that rating and folded behind "Same as last time: change"; Overall is first and the rating can be
///   saved once it is set. All eight scores are stored as with any rating, and a row that is changed wins. The first
///   rating of a bag, and a brew whose offer comes from another bag or a repeated brew, keep all eight rows open and
///   the "Start from the last rating" pill. Intensities, notes and buy again are never prefilled.
/// - Averages in context (M2-T48): `markers(for:)` gives a criterion's bean row the mean of the
///   user's OTHER rated, not removed brews of the same shelf entry (this brew is left out,
///   `StatisticsRules.coffeeAverages(excluding:)`), and the optional community value (M4). It
///   answers nil until the criterion has a score in the draft, so the average does not anchor
///   the rating; a brew opened with a rating has its scores at once. The numbers are fixed
///   when the screen opens (and when the store changes), not when a score changes.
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
    /// The draft as the screen opened (or as last saved): a draft equal to it is unchanged, so
    /// saving it writes nothing, also for a rating converted from an older scale (M2-T140).
    private(set) var openedDraft: RatingDraft
    private(set) var bean: ShelfBeanSummary
    private(set) var method: Vocabulary.Method?
    private(set) var brewedAt: Date?
    /// Whether the brew had a rating when the screen opened.
    private(set) var wasRated: Bool
    /// The rating offered while the brew has none (see `lastRatingSource`), on the draft's scale
    /// (`offerableRating(of:)`).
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
    /// The cupping reference of the brew's bag (M2-T141), from the bundled file: nil when nothing matches.
    private(set) var reference: TasteReferenceMatch?

    /// The person's most-picked flavour notes (M14-T16, `UsualNotes`), read when the screen opens: one-tap chips.
    /// Empty before enough brews are rated. Never stored or sent.
    private(set) var usualNotes: [Vocabulary.FlavourNote] = []

    /// Whether the seven criteria besides Overall were prefilled from the bag's last rating and are folded (M14-T18,
    /// ADR 0080). Fixed when the screen opens.
    private(set) var usesFold = false
    /// Whether the folded rows were opened ("Same as last time: change").
    private(set) var isFoldOpen = false

    /// Stores the rating and saves (`AccountStore.rateBrew`). Tests replace it to make the
    /// write fail.
    private let rate: (AccountStore, StoredBrew, RatingValues) throws -> Void
    /// A light tick when a bean is set, success when the rating is written (M14-T7).
    private let haptics: any Haptics

    /// `repeatedFrom` is the brew a repeat copied (M2-T27), nil for any other brew.
    init(
        brew localID: UUID,
        store: AccountStore,
        repeatedFrom: UUID? = nil,
        haptics: any Haptics = SystemHaptics(),
        layers: Bool = false,
        rate: @escaping (AccountStore, StoredBrew, RatingValues) throws -> Void = { store, brew, rating in
            try store.rateBrew(brew, rating: rating)
        }
    ) {
        brewLocalID = localID
        self.store = store
        self.haptics = haptics
        self.rate = rate
        let brew = try? store.brew(localID: localID)
        if let brew, brew.syncState != .pendingDelete {
            bean = ShelfBeanSummary(bag: brew.shelfEntry)
            beanServerID = brew.shelfEntry?.bean?.serverID
            method = brew.method
            brewedAt = brew.brewedAt
            let stored = brew.rating
            wasRated = stored != nil
            let opened = RatingDraft(stored, madeWith: brew.vocabularyVersion)
            draft = opened
            openedDraft = opened
            let readOnly = RatingFormModel.isNewer(brew)
            isReadOnly = readOnly
            let offer = stored == nil && !readOnly
                ? RatingFormModel.offeredRating(for: brew, store: store, repeatedFrom: repeatedFrom)
                : nil
            lastRating = offer?.rating
            lastRatingSource = offer?.source
            failure = nil
            if layers, offer?.source == .sameBag, let rating = offer?.rating,
               let prefilled = RatingFormModel.prefilledOthers(from: rating) {
                draft = prefilled
                openedDraft = prefilled
                usesFold = true
            }
        } else {
            bean = ShelfBeanSummary(nil)
            method = nil
            brewedAt = nil
            wasRated = false
            draft = RatingDraft()
            openedDraft = RatingDraft()
            lastRating = nil
            lastRatingSource = nil
            failure = .notFound
        }
        otherBrews = RatingFormModel.averagesOfOthers(brewLocalID: localID, store: store)
        reference = RatingReferenceLine.match(for: brew?.shelfEntry)
        usualNotes = failure == .notFound ? [] : UsualNotes.notes(excluding: localID, store: store)
        overallLeads = failure != .notFound && !isReadOnly && draft.score(for: .overall) == nil
    }

    /// The criteria besides Overall, in vocabulary order: the seven rows the fold hides.
    static var foldedCriteria: [Vocabulary.Criterion] {
        Vocabulary.Criterion.allCases.filter { criterion in criterion != .overall }
    }

    /// A draft with the seven other scores of `rating` and no Overall, nil when one of the seven is missing (then
    /// nothing is folded and all eight rows stay open).
    static func prefilledOthers(from rating: RatingValues) -> RatingDraft? {
        var draft = RatingDraft()
        for criterion in foldedCriteria {
            guard let score = rating.score(for: criterion) else {
                return nil
            }
            draft.setScore(score, for: criterion)
        }
        return draft
    }

    /// The criteria whose rows the screen shows, in order: Overall first with the seven others behind the fold, or all
    /// in vocabulary order.
    var shownCriteria: [Vocabulary.Criterion] {
        guard usesFold else {
            return Vocabulary.Criterion.allCases
        }
        return isFoldOpen ? [.overall] + RatingFormModel.foldedCriteria : [.overall]
    }

    /// Whether the Overall control stands in the very first section of the screen, above the brew details (M7-T138,
    /// owner phone check #456). Decided once, when the screen opens: true while the brew has no Overall score yet. It
    /// then keeps its place and its identity for the life of the screen, also after the first value is set, so a
    /// drag on its beans is not cut short and VoiceOver focus stays on it. When a value is set the score header
    /// (ADR 0080) comes back above it (`showsScoreHeaderAboveOverall`). False for a rating that can only be read.
    private(set) var overallLeads = false

    /// Whether the score header stands above the leading Overall row: once Overall has a value.
    var showsScoreHeaderAboveOverall: Bool {
        overallLeads && draft.score(for: .overall) != nil
    }

    /// The criteria of the scores section: `shownCriteria`, without Overall while `overallLeads` puts it first.
    var scoresSectionCriteria: [Vocabulary.Criterion] {
        overallLeads ? shownCriteria.filter { criterion in criterion != .overall } : shownCriteria
    }

    /// Whether the fold row "Same as last time: change" is shown.
    var showsFold: Bool {
        usesFold && !isFoldOpen
    }

    /// Opens the seven prefilled rows with their values.
    func openFold() {
        isFoldOpen = true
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
    /// `brew`, on the draft's scale (`offerableRating(of:)`), nil if none of them has one.
    static func latestEarlierRating(of brew: StoredBrew) -> RatingValues? {
        guard let entry = brew.shelfEntry else {
            return nil
        }
        let earlier = entry.liveBrewsNewestFirst.first { other in
            isEarlierRated(other, than: brew)
        }
        return earlier.flatMap { other in offerableRating(of: other) }
    }

    /// `brew`'s stored rating as "Start from the last rating" offers it (M2-T140): a copy on the
    /// draft's scale, each score converted from the brew's own version and rounded to the half
    /// step, halves up (`RatingDraft.editableScore`), so a rating of the 1 to 10 scale gives
    /// valid beans (8 gives 4, 7.5 gives 4, 6.5 gives 3.5, 1 gives 1). Nil without a rating, and
    /// for a rating whose scale cannot be converted to the bundled one (a newer or unknown
    /// vocabulary). The stored rating is not changed.
    static func offerableRating(of brew: StoredBrew) -> RatingValues? {
        guard let rating = brew.rating,
              rating.converted(from: brew.vocabularyVersion, to: Vocabulary.version) != nil else {
            return nil
        }
        return RatingDraft(rating, madeWith: brew.vocabularyVersion).values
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
            if let rating = sameBean.flatMap({ other in offerableRating(of: other) }) {
                return (rating, .sameBean)
            }
        }
        if let repeatedFrom,
           let repeated = try? store.brew(localID: repeatedFrom),
           repeated.syncState != .pendingDelete,
           isEarlierRated(repeated, than: brew),
           let rating = offerableRating(of: repeated) {
            return (rating, .repeatedBrew)
        }
        return nil
    }

    /// Whether `other` is another brew than `brew`, brewed no later, with a rating that can be
    /// offered on the draft's scale.
    private static func isEarlierRated(_ other: StoredBrew, than brew: StoredBrew) -> Bool {
        other.localID != brew.localID
            && other.brewedAtMilliseconds <= brew.brewedAtMilliseconds
            && offerableRating(of: other) != nil
    }

    /// Whether "Start from the last rating" is offered: the brew has no rating of its own
    /// yet and one of the three sources has one (the bag, the same coffee on any bag, or the
    /// repeated brew; ADR 0026, addendum M2-T27).
    var offersLastRating: Bool {
        lastRating != nil && failure != .notFound && !isReadOnly
    }

    /// Whether the screen shows the "Start from the last rating" pill: the offer exists and the fold does not replace it
    /// (ADR 0080).
    var showsLastRatingPill: Bool {
        offersLastRating && !usesFold
    }

    /// Whether `brew` was stored with a newer vocabulary than this build bundles.
    static func isNewer(_ brew: StoredBrew) -> Bool {
        brew.vocabularyVersion > Vocabulary.version
    }

    /// Copies the last rating of the bag into the draft (only what the bundled vocabulary
    /// knows; see `RatingDraft.init(_:madeWith:)`). `lastRating` is already on the draft's scale.
    func useLastRating() {
        guard let lastRating else {
            return
        }
        draft = RatingDraft(lastRating, madeWith: Vocabulary.version)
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

    /// What VoiceOver reads as a criterion's value, "3.5 of 5" (M2-T33); nil while it has no
    /// score.
    func spokenScoreText(for criterion: Vocabulary.Criterion, locale: Locale = .current) -> String? {
        draft.score(for: criterion).map { score in RatingFormat.spokenScore(score, locale: locale) }
    }

    /// A criterion's bean row set a value (a tap, a drag or a VoiceOver swipe, M2-T140): it is
    /// put on the scale's half steps. The row never clears a score.
    func setScore(_ value: Double, for criterion: Vocabulary.Criterion) {
        let before = draft.score(for: criterion)
        draft.setScore(value, for: criterion)
        // A light tick for every bean that changes the score (M14-T7); a drag that stays on its bean is silent.
        if draft.score(for: criterion) != before {
            haptics.play(.ratingBeanSet)
        }
        clearIncompleteOnceComplete()
    }

    /// Whether the draft differs from the rating the screen opened with (or last saved).
    var hasChanges: Bool {
        draft != openedDraft
    }

    /// The markers of a criterion's bean row (M2-T48): nil while the draft has no score for it
    /// (hidden, so the average does not anchor the rating), and nil when there is nothing to
    /// show, that is no other rated brew scores it and there is no community value.
    func markers(for criterion: Vocabulary.Criterion) -> RatingMarkers? {
        guard draft.score(for: criterion) != nil else {
            return nil
        }
        return markersOnceScored(for: criterion)
    }

    /// What `markers(for:)` gives once the criterion has a score, whether it has one or not (M14-T35). The row
    /// keeps the room of these lines free before the first tap, without showing them, so the tap moves nothing
    /// below it. Never shown or read out before the score is set.
    func markersOnceScored(for criterion: Vocabulary.Criterion) -> RatingMarkers? {
        let own = otherBrews.rows.first { row in row.criterion == criterion }?.mean
        let community = communityValues[criterion]
        guard own != nil || community != nil else {
            return nil
        }
        return RatingMarkers(own: own, community: community)
    }

    /// The cupping reference under a criterion's row (M2-T141): nil while the draft has no score for it (so it
    /// does not anchor the rating, like the markers), for sweetness, and for a criterion or bag without a
    /// reference. Text only, the same for free and paid users, offline.
    func referenceLine(for criterion: Vocabulary.Criterion) -> RatingReferenceLine? {
        guard draft.score(for: criterion) != nil else {
            return nil
        }
        return referenceLineOnceScored(for: criterion)
    }

    /// What `referenceLine(for:)` gives once the criterion has a score (M14-T35), for the room the row keeps free
    /// before the first tap. Never shown or read out before the score is set.
    func referenceLineOnceScored(for criterion: Vocabulary.Criterion) -> RatingReferenceLine? {
        guard let reference, let spread = reference.range(for: criterion) else {
            return nil
        }
        return RatingReferenceLine(spread: spread, assumedArabica: reference.assumedArabica)
    }

    /// Sets the community's values (M4-T23, from `CommunityState.values`, never stored). The bean row then
    /// shows a ring for each, once its score is set.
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
            if wasRated && !hasChanges {
                // Nothing changed on the screen: no write, so no update is queued or sent. This
                // also keeps a rating of an older scale as it is stored (M2-T140): the draft
                // shows it converted, and only a change replaces it.
                failure = nil
                return true
            }
            if brew.rating == values, brew.vocabularyVersion == brew.versionWhenRated() {
                // The same rating on the same scale: no write, so no update is queued or sent.
                failure = nil
                return true
            }
            // A write apart (`AccountStore.writeApart`): `rate` gets the brew of the write's own
            // context, so a failure leaves nothing half-made in the shared context for the
            // engine to save.
            let localID = brewLocalID
            try store.writeApart {
                guard let written = try store.brew(localID: localID) else {
                    throw WriteApartError.modelNotFound
                }
                try rate(store, written, values)
            }
            failure = nil
            didSave = true
            haptics.play(.ratingSaved)
            wasRated = true
            openedDraft = draft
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
        reference = RatingReferenceLine.match(for: brew.shelfEntry)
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

/// What a criterion's bean row marks (M2-T48, M2-T140): the mean of the user's other rated
/// brews of the coffee (a thin upright bar) and the community's value (a ring). Either may be
/// nil, not both. Both are on the bundled scale, the beans'; `BeanRatingRules.fraction(of:)`
/// places them on the row.
struct RatingMarkers: Equatable, Sendable {
    /// Unrounded; shown with `StatisticsRules.meanStyle()`.
    let own: Double?
    let community: CommunityValue?
}
