import Foundation

/// The request of "Explain this" (ADR 0078 point 4): ids and bounded numbers only, built from a saved brew and the
/// changes the dial-in advisor chose. It carries no brew id, bean id, name, note, photo, place or date: the roast date
/// becomes whole days, the language is `en` or `de`. A brew the contract cannot describe (an id this build does not know)
/// gives no request, so the card shows no button.
enum CoachRequestBuilder {
    @MainActor
    static func request(
        for brew: StoredBrew,
        changes: [String],
        language: VocabularyLanguage = .current,
        advisor: DialInAdvisor = DialInAdvisor(),
        calendar: Calendar = .current
    ) -> API.CoachExplanationRequest? {
        let changeIDs = changes.compactMap { API.DialinChange(rawValue: $0) }
        guard !changeIDs.isEmpty, changeIDs.count == changes.count, let parameters = try? brew.apiParameters() else {
            return nil
        }
        // The scores go on the scale of the shown version, as the advisor read them, and the request names that version.
        let shown = brew.shownRating
        let readings = advisor.readings(for: DialInBrew(brew), changes: changes)
        var criteria: [API.CoachCriterionReading] = []
        var intensities: [API.CoachIntensityReading] = []
        for reading in readings {
            guard let direction = API.DialinDirection(rawValue: reading.direction.rawValue) else {
                continue
            }
            if reading.isIntensity {
                if let dimension = Vocabulary.IntensityDimension(rawValue: reading.id),
                   !intensities.contains(where: { $0.dimension == dimension }) {
                    intensities.append(API.CoachIntensityReading(dimension: dimension, direction: direction))
                }
            } else if let criterion = Vocabulary.Criterion(rawValue: reading.id),
                      !criteria.contains(where: { $0.criterion == criterion }) {
                criteria.append(API.CoachCriterionReading(criterion: criterion, direction: direction, score: shown?.scores[reading.id]))
            }
        }
        guard !criteria.isEmpty || !intensities.isEmpty else {
            return nil
        }
        let entry = brew.shelfEntry
        let own = entry?.attributeOverrideIDs.known
        let picked = entry?.bean?.pickedAttributes
        let operatorValues = entry?.bean?.operatorAttributes
        let days = BrewDerivedValues.daysSinceRoast(roastDate: entry?.roastDate, brewedAt: brew.brewedAt, calendar: calendar)
        return API.CoachExplanationRequest(
            vocabularyVersion: RatingScale.shownVersion,
            language: language,
            parameters: parameters,
            criteria: criteria.isEmpty ? nil : criteria,
            intensities: intensities.isEmpty ? nil : intensities,
            changeIds: changeIDs,
            roastLevel: own?.roastLevel ?? operatorValues?.roastLevel ?? picked?.roastLevel,
            process: own?.process ?? operatorValues?.process ?? picked?.process,
            origin: own?.origin ?? operatorValues?.origin ?? picked?.origin,
            daysSinceRoast: days.flatMap { (0...365).contains($0) ? $0 : nil }
        )
    }
}
