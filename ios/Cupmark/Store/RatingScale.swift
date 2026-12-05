import Foundation

// The scale of a stored rating and the one conversion between scales (M2-T137, ADR 0057).
//
// A rating's scores are on the scale of its brew's `vocabulary_version`: 1 to 10 up to v5, 1 to
// 5 from v6. They are stored, sent and pulled as they were made and never rewritten; where they
// are shown or averaged on a newer scale they are converted on reading, by `RatingScale.convert`,
// the rule of contracts/README.md, "Converting scores between versions". The scales are the
// generated `Vocabulary.scoreScales`, one per published version, also versions this build does
// not bundle; no scale number is typed here.

enum RatingScale {
    /// The version whose scale every shown number is on (M2-T138): the app's rating scale, the
    /// bundled vocabulary's. Stored scores are converted to it per brew before anything is shown
    /// or averaged (`StoredBrew.shownRating`). Tests set another for one task
    /// (`RatingScale.$shownVersion.withValue`) to see what a build bundling a newer version shows.
    @TaskLocal static var shownVersion: Int = Vocabulary.version

    /// The scale of `shownVersion`: the top of every bar, and what VoiceOver says a shown score
    /// is "of". The bundled scale when `shownVersion` is unknown (it never is in the app).
    static var shownScale: VocabularyRange {
        of(version: shownVersion) ?? Vocabulary.Ranges.scale
    }

    /// The score scale of vocabulary `version`, nil for a version this build does not know (one
    /// published after it was built).
    static func of(version: Int) -> VocabularyRange? {
        Vocabulary.scoreScales[version]
    }

    /// Whether two versions have the same, known score scale, so a score of one is a score of the
    /// other unchanged.
    static func sameScale(_ version: Int, _ other: Int) -> Bool {
        guard let scale = of(version: version), let otherScale = of(version: other) else {
            return false
        }
        return scale == otherScale
    }

    /// `score`, made on the scale of version `from`, on the scale of version `to`:
    /// `max(newer minimum, score x newer maximum / older maximum)`, never rounded (7.5 of 10 is
    /// 3.75 of 5). Unchanged when both versions have the same scale. Nil when a scale is unknown,
    /// when `to` is older than `from` (nothing converts back) or when `score` is not finite.
    static func convert(_ score: Double, from: Int, to: Int) -> Double? {
        guard from <= to, score.isFinite, let older = of(version: from), let newer = of(version: to) else {
            return nil
        }
        if older == newer {
            return score
        }
        let scaled = score * newer.maximum / older.maximum
        return max(newer.minimum, scaled)
    }

    /// Throws unless every score of `scores` lies on the scale of `version` (within its bounds
    /// and on its steps): `unknownScoreScale` for a version this build does not know,
    /// `scoreOffScale` for the first score, by id, that is not on it. This is the check the server
    /// makes for the `vocabulary_version` a rating is sent with.
    static func validate(_ scores: [String: Double], version: Int) throws {
        guard let scale = of(version: version) else {
            throw LocalStoreError.unknownScoreScale(version: version)
        }
        for id in scores.keys.sorted() {
            if let score = scores[id], !scale.contains(score) {
                throw LocalStoreError.scoreOffScale(id: id, version: version)
            }
        }
    }
}

extension RatingValues {
    /// A copy of these values, made with vocabulary `from`, with every score on the scale of
    /// vocabulary `to` (`RatingScale.convert`); intensities, notes and buy again are copied as
    /// they are (they have no scale). Nil when a score cannot be converted. Nothing stored
    /// changes: the caller gets a value, never a model.
    func converted(from: Int, to: Int) -> RatingValues? {
        var copy = self
        for (id, score) in scores {
            guard let value = RatingScale.convert(score, from: from, to: to) else {
                return nil
            }
            copy.scores[id] = value
        }
        return copy
    }
}

extension StoredBrew {
    /// The rating as every screen shows and averages it (M2-T138): a copy with each score
    /// converted from the brew's own version to `RatingScale.shownVersion`. Nil for an unrated
    /// brew, and for one whose scores cannot be converted (a brew of a version newer than the
    /// shown one, or unknown): it is shown as rated but counts in no number. The stored rating is
    /// untouched; the editing code and the sync read `rating`.
    var shownRating: RatingValues? {
        rating?.converted(from: vocabularyVersion, to: RatingScale.shownVersion)
    }

    /// Throws unless the stored rating, if any, lies on the scale of the brew's
    /// `vocabularyVersion` (`RatingScale.validate`). Run before a local write queues the brew,
    /// so a rating on the wrong scale never reaches the outbox (M2-T137).
    func checkRatingScale() throws {
        if let rating {
            try RatingScale.validate(rating.scores, version: vocabularyVersion)
        }
    }
}
