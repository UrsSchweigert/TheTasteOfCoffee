import Foundation

/// The values of a rating while the user sets them (M2-T20, docs/04 F3). The rating screen
/// edits this draft, never a stored model; `RatingFormModel` writes it through
/// `AccountStore.rateBrew` in one step (ADR 0025).
///
/// Every list and number comes from the bundled vocabulary: the criteria, the intensity
/// dimensions and levels and the flavour notes from the generated `Vocabulary` enums, the
/// score scale from `Vocabulary.Ranges.scale` (five beans, 1 to 5 in half steps, from v6), and
/// the most flavour notes from
/// `Vocabulary.Constants.maxPicks` (`flavour_notes.max_picks`). Nothing is typed
/// (invariant 1).
///
/// - Scores: one per criterion, on the scale and on its half steps. The rating can be saved
///   only when every criterion has one, because the contract's `Scores` requires all of them.
/// - Intensities: optional, one level per dimension.
/// - Flavour notes: optional, in the order picked, never twice, at most `maxFlavourNotes`.
/// - Buy again: optional, yes or no (F3). Not set is nil and is not sent, so an untouched
///   control never counts as "no" in the bean's buy-again share (F4).
struct RatingDraft: Equatable, Sendable {
    /// The scale every criterion is scored on (criteria.scale).
    static var scale: VocabularyRange { Vocabulary.Ranges.scale }

    /// The most flavour notes a rating may have (flavour_notes.max_picks).
    static var maxFlavourNotes: Int { Vocabulary.Constants.maxPicks }

    /// Score by criterion. Set it through `setScore(_:for:)`, which keeps it on the scale.
    private(set) var scores: [Vocabulary.Criterion: API.Score]
    /// Intensity level by dimension; a dimension without a level is not set.
    private(set) var intensities: [Vocabulary.IntensityDimension: Vocabulary.IntensityLevel]
    /// The flavour notes, in the order picked. Change them through `toggle(_:)`.
    private(set) var flavourNotes: [Vocabulary.FlavourNote]
    /// `buy_again`: nil while not set, then yes (true) or no (false).
    var buyAgain: Bool?

    /// An empty rating: no score, no intensity, no note, buy again not set.
    init() {
        scores = [:]
        intensities = [:]
        flavourNotes = []
        buyAgain = nil
    }

    /// The values of a stored rating, nil for none, made with vocabulary `version` (its brew's
    /// `vocabulary_version`). Only what the bundled vocabulary knows is taken: each score is put
    /// on the draft's scale (`RatingDraft.editableScore`: converted from the rating's own scale,
    /// then onto the nearest half step, halves up), an unknown id is left out, and notes beyond
    /// the limit are dropped. The stored rating is never changed: this is a copy for editing,
    /// stored only when the person changes it and saves (M2-T140).
    init(_ values: RatingValues?, madeWith version: Int) {
        self.init()
        guard let values else {
            return
        }
        for criterion in Vocabulary.Criterion.allCases {
            let stored = values.score(for: criterion)
            scores[criterion] = stored.flatMap { score in RatingDraft.editableScore(score, madeWith: version) }
        }
        for (dimensionID, levelID) in values.intensities ?? [:] {
            if let dimension = Vocabulary.IntensityDimension(rawValue: dimensionID),
               let level = Vocabulary.IntensityLevel(rawValue: levelID) {
                intensities[dimension] = level
            }
        }
        for note in values.knownFlavourNotes where !flavourNotes.contains(note) && flavourNotes.count < RatingDraft.maxFlavourNotes {
            flavourNotes.append(note)
        }
        buyAgain = values.buyAgain
    }

    /// A stored `score` of vocabulary `version` as the draft edits it (M2-T140, decided in the
    /// task): converted to the draft's scale by the one conversion (`RatingScale.convert`, 8 of
    /// 10 is 4), then onto the nearest half step with halves up (7.5 of 10 is 3.75 and gives 4;
    /// 6.5 is 3.25 and gives 3.5; 1 is 1). A score of the draft's own scale is only snapped.
    /// For a version whose scale cannot be converted (newer than this build, or unknown: such a
    /// brew opens read-only) the score is taken as it is and snapped, as before the switch.
    static func editableScore(_ score: Double, madeWith version: Int) -> Double? {
        let onDraftScale = RatingScale.convert(score, from: version, to: Vocabulary.version) ?? score
        return scale.snapped(onDraftScale)
    }

    // MARK: - Scores

    func score(for criterion: Vocabulary.Criterion) -> API.Score? {
        scores[criterion]
    }

    /// Sets the score of `criterion` to `value`, moved into the scale and onto its nearest
    /// half step, or clears it for nil (or a value that is not finite).
    mutating func setScore(_ value: Double?, for criterion: Vocabulary.Criterion) {
        scores[criterion] = value.flatMap { number in RatingDraft.scale.snapped(number) }
    }

    /// The criteria that have no score yet, in vocabulary order.
    var missingCriteria: [Vocabulary.Criterion] {
        Vocabulary.Criterion.allCases.filter { criterion in scores[criterion] == nil }
    }

    /// Whether every criterion has a score, so the rating can be saved.
    var isComplete: Bool {
        missingCriteria.isEmpty
    }

    // MARK: - Intensities

    func intensity(for dimension: Vocabulary.IntensityDimension) -> Vocabulary.IntensityLevel? {
        intensities[dimension]
    }

    /// Sets the level of `dimension`, or clears it for nil.
    mutating func setIntensity(_ level: Vocabulary.IntensityLevel?, for dimension: Vocabulary.IntensityDimension) {
        intensities[dimension] = level
    }

    // MARK: - Flavour notes

    func isPicked(_ note: Vocabulary.FlavourNote) -> Bool {
        flavourNotes.contains(note)
    }

    /// Whether another note can be picked: fewer than `maxFlavourNotes` are.
    var canPickMoreNotes: Bool {
        flavourNotes.count < RatingDraft.maxFlavourNotes
    }

    /// Whether a tap on `note` does something: a picked note can always be removed, another
    /// only be picked below the limit. The screen disables the others.
    func canToggle(_ note: Vocabulary.FlavourNote) -> Bool {
        isPicked(note) || canPickMoreNotes
    }

    /// Picks `note`, or removes it if it is picked. A pick beyond the limit does nothing.
    /// Returns whether the notes changed.
    @discardableResult
    mutating func toggle(_ note: Vocabulary.FlavourNote) -> Bool {
        if let index = flavourNotes.firstIndex(of: note) {
            flavourNotes.remove(at: index)
            return true
        }
        guard canPickMoreNotes else {
            return false
        }
        flavourNotes.append(note)
        return true
    }

    /// How many of the picked notes belong to `category`.
    func pickedCount(in category: Vocabulary.FlavourCategory) -> Int {
        flavourNotes.filter { note in note.flavourCategory == category }.count
    }

    // MARK: - The rating to store and send

    /// The rating as it is stored (`StoredBrew.ratingData`), nil while a criterion has no
    /// score. No intensity, no note and buy again not set are left out rather than sent
    /// empty or as a default.
    var values: RatingValues? {
        guard isComplete else {
            return nil
        }
        var scoreIDs: [String: Double] = [:]
        for (criterion, score) in scores {
            scoreIDs[criterion.rawValue] = score
        }
        var levelIDs: [String: String] = [:]
        for (dimension, level) in intensities {
            levelIDs[dimension.rawValue] = level.rawValue
        }
        return RatingValues(
            scores: scoreIDs,
            intensities: levelIDs.isEmpty ? nil : levelIDs,
            flavourNotes: flavourNotes.isEmpty ? nil : flavourNotes.map(\.rawValue),
            buyAgain: buyAgain
        )
    }

    /// The contract's `Rating`, for the bundled vocabulary version, whose scale the draft is on.
    /// Throws `LocalStoreError.incompleteRating` with the criteria that have no score, so an
    /// incomplete rating can never be sent.
    func apiRating() throws -> API.Rating {
        guard let values else {
            throw LocalStoreError.incompleteRating(missing: missingCriteria)
        }
        return try values.apiRating(vocabularyVersion: Vocabulary.version)
    }
}

/// How the rating screen writes a score: with the decimals the scale's step needs (`3.5`,
/// in German `3,5`).
enum RatingFormat {
    static func score(_ value: Double, locale: Locale = .current) -> String {
        BrewFormat.number(value, fractionDigits: BrewFormat.fractionDigits(for: RatingDraft.scale), locale: locale)
    }

    /// What VoiceOver reads as a score's value (M2-T33): the score on the scale, "3.5 of 5"
    /// (German "3,5 von 5"). `bundle` is the app bundle; tests pass a language's `.lproj`.
    static func spokenScore(_ value: Double, locale: Locale = .current, bundle: Bundle = .main) -> String {
        AccessibilityValue.ofScale(score(value, locale: locale), maximum: RatingDraft.scale.maximum, locale: locale, bundle: bundle)
    }

    /// A stored score or a mean as shown (M2-T138): on the shown scale (`RatingScale.shownScale`),
    /// with the decimals its step needs. The same as `score`: the app rates on that scale.
    static func shownScore(_ value: Double, locale: Locale = .current) -> String {
        BrewFormat.number(value, fractionDigits: BrewFormat.fractionDigits(for: RatingScale.shownScale), locale: locale)
    }

    /// What VoiceOver reads for a shown score: "3.5 of 5" on the scale of `RatingScale.shownScale`.
    static func spokenShownScore(_ value: Double, locale: Locale = .current, bundle: Bundle = .main) -> String {
        AccessibilityValue.ofScale(shownScore(value, locale: locale), maximum: RatingScale.shownScale.maximum, locale: locale, bundle: bundle)
    }
}
