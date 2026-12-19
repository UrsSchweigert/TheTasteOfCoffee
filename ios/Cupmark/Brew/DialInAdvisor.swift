import Foundation

// The dial-in advisor (M12-T21, ADR 0083 point e): from a rated brew and the person's earlier brews of the same bean and
// method it picks at most two changes from the reference rules. Pure: it reads values, writes nothing (not to a brew, not
// to the store) and sends nothing. The coach of ADR 0078 may only explain what this chose.

/// What the advisor needs of one brew: the method, the time, the four numbers a change can move, and the rating on the
/// shown scale. Built from a stored brew with `init(_: StoredBrew)`.
struct DialInBrew: Equatable, Sendable {
    let id: UUID
    let methodID: String
    let brewedAt: Date
    let doseDg: Int?
    let waterTempC: Int?
    let brewTimeS: Int?
    let grindNormalised: Double?
    /// Intensity level id by dimension id (`low`, `medium`, `high`), nil or empty when not rated.
    let intensities: [String: String]
    /// Score by criterion id, on the shown scale (`RatingScale.shownScale`); empty for an unrated brew.
    let scores: [String: Double]

    init(
        id: UUID = UUID(),
        methodID: String,
        brewedAt: Date,
        doseDg: Int? = nil,
        waterTempC: Int? = nil,
        brewTimeS: Int? = nil,
        grindNormalised: Double? = nil,
        intensities: [String: String] = [:],
        scores: [String: Double] = [:]
    ) {
        self.id = id
        self.methodID = methodID
        self.brewedAt = brewedAt
        self.doseDg = doseDg
        self.waterTempC = waterTempC
        self.brewTimeS = brewTimeS
        self.grindNormalised = grindNormalised
        self.intensities = intensities
        self.scores = scores
    }

    /// The value of a brew field, as a number, nil when the brew has none.
    func value(of field: Vocabulary.BrewField) -> Double? {
        switch field {
        case .doseDg: return doseDg.map(Double.init)
        case .waterTempC: return waterTempC.map(Double.init)
        case .brewTimeS: return brewTimeS.map(Double.init)
        case .grindNormalised: return grindNormalised
        default: return nil
        }
    }

    /// The overall score, nil for an unrated brew.
    var overall: Double? { scores[Vocabulary.Criterion.overall.rawValue] }

    var isRated: Bool { !scores.isEmpty || !intensities.isEmpty }
}

extension DialInBrew {
    /// A stored brew, its rating read on the shown scale (`shownRating`).
    @MainActor
    init(_ brew: StoredBrew) {
        let rating = brew.shownRating
        self.init(
            id: brew.localID,
            methodID: brew.methodID,
            brewedAt: brew.brewedAt,
            doseDg: brew.doseDg,
            waterTempC: brew.waterTempC,
            brewTimeS: brew.brewTimeS,
            grindNormalised: brew.grindNormalised,
            intensities: rating?.intensities ?? [:],
            scores: rating?.scores ?? [:]
        )
    }
}

/// One rated criterion or intensity dimension the advisor acted on, and the way it was rated off.
struct DialInReading: Equatable, Sendable {
    let id: String
    let direction: DialInDirection
    /// True for an intensity dimension (acidity, body, bitterness), false for a plain criterion.
    let isIntensity: Bool
}

struct DialInAdvisor: Sendable {
    /// The card shows at most this many changes.
    static let maximumChanges = 2
    /// A score counts as "too low" in the lowest quarter of the scale (2 or less of 1 to 5).
    static let lowScoreFraction = 0.25

    let rules: DialInRules
    let scale: VocabularyRange

    init(rules: DialInRules = .bundled, scale: VocabularyRange = RatingScale.shownScale) {
        self.rules = rules
        self.scale = scale
    }

    /// The change ids to try next, best first, at most `maximumChanges`.
    ///
    /// - `brew` is the rated brew; `earlier` are the person's earlier brews of the same bean (the caller picks the bean).
    ///   Brews of another method, the brew itself and later brews are ignored.
    /// - A criterion is "too high" or "too low" from the intensity the person picked (`high`, `low`); a criterion without
    ///   an intensity (sweetness) is "too low" in the lowest quarter of the score scale. Medium is fine.
    /// - A change is skipped when the method's field rules do not allow its field (so a machine method never gets a grind
    ///   change), when a change the other way was already chosen, and when it was tried before and rated worse: between
    ///   two rated brews in a row (unrated brews skipped) the field moved that way and the overall score went down.
    /// - With no earlier brew the answer follows the order of the reference rules file (dialin.v1.json), which is the reference (M12-T20, ADR 0083 point e).
    func changes(for brew: DialInBrew, earlier: [DialInBrew] = []) -> [String] {
        guard let method = Vocabulary.Method(rawValue: brew.methodID),
              let methodRules = rules.rules[brew.methodID], !methodRules.isEmpty else {
            return []
        }
        let spoiled = failedChanges(brew: brew, earlier: earlier)
        var chosen: [DialInChange] = []
        for rule in methodRules where isRated(brew, rule: rule) {
            for id in rule.changes {
                guard let change = rules.changes[id],
                      method.allows(change.field),
                      !spoiled.contains(id),
                      !chosen.contains(where: { $0.id == id }),
                      !chosen.contains(where: { $0.field == change.field && $0.raises != change.raises }) else {
                    continue
                }
                chosen.append(change)
            }
        }
        return chosen.prefix(Self.maximumChanges).map(\.id)
    }

    /// What the brew was rated off on, for the changes the advisor chose: each rule of the method that the brew shows and
    /// that lists at least one of `changes`, in the order of the reference rules. Read only; the coach request carries it
    /// so the server can check the changes against the same file.
    func readings(for brew: DialInBrew, changes: [String]) -> [DialInReading] {
        guard let methodRules = rules.rules[brew.methodID] else {
            return []
        }
        return methodRules.compactMap { rule in
            guard isRated(brew, rule: rule), rule.changes.contains(where: changes.contains) else {
                return nil
            }
            return DialInReading(
                id: rule.criterion,
                direction: rule.direction,
                isIntensity: Vocabulary.IntensityDimension(rawValue: rule.criterion) != nil
            )
        }
    }

    /// Whether `brew` shows the problem of `rule`.
    private func isRated(_ brew: DialInBrew, rule: DialInRule) -> Bool {
        if let level = brew.intensities[rule.criterion] {
            switch (level, rule.direction) {
            case (Vocabulary.IntensityLevel.high.rawValue, .tooHigh), (Vocabulary.IntensityLevel.low.rawValue, .tooLow):
                return true
            default:
                return false
            }
        }
        // A criterion that is also an intensity dimension is judged by the intensity alone.
        guard Vocabulary.IntensityDimension(rawValue: rule.criterion) == nil,
              rule.direction == .tooLow,
              let score = brew.scores[rule.criterion] else {
            return false
        }
        return score <= scale.minimum + (scale.maximum - scale.minimum) * Self.lowScoreFraction
    }

    /// The ids of the changes already tried before this brew that did not help.
    private func failedChanges(brew: DialInBrew, earlier: [DialInBrew]) -> Set<String> {
        let timeline = (earlier.filter { $0.id != brew.id && $0.methodID == brew.methodID && $0.brewedAt <= brew.brewedAt } + [brew])
            .sorted { $0.brewedAt < $1.brewedAt }
        var failed = Set<String>()
        // Only rated brews judge a change: an unrated brew in between is skipped, so A is compared with C when B is unrated.
        let rated = timeline.filter { $0.overall != nil }
        for (before, after) in zip(rated, rated.dropFirst()) {
            guard let was = before.overall, let now = after.overall, now < was else { continue }
            for change in rules.changes.values {
                guard let from = before.value(of: change.field), let to = after.value(of: change.field), from != to else { continue }
                if (to > from) == change.raises {
                    failed.insert(change.id)
                }
            }
        }
        return failed
    }
}
