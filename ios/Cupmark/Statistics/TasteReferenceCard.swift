import SwiftUI

// The taste reference card (M2-T92, ADR 0050): one component for two screens.
//
// `TasteReferenceSection` draws it on every screen with `showsRanges: true`: the card lists one plain row per
// criterion with the track and band (`AverageBar` without an own value). On the bag screen it stands under
// "Information" (M2-T130), and the same ranges are also bands on the user's own average bars
// (`CoffeeAverageRowView`).
//
// The numbers are cupping scores graders gave (quality, never intensity) and are labelled so; the
// tendencies are an estimate and sit apart under their own heading. Nothing here is a rating, a count
// of raters, typed or sent.

/// The numbers of a range as text, in the device's decimals.
enum ReferenceText {
    /// "3.5 to 4.0".
    static func range(_ spread: ReferenceSpread, locale: Locale) -> String {
        L10n.referenceBandRange(low: number(spread.p10, locale: locale), high: number(spread.p90, locale: locale))
    }

    /// "reference range 3.5 to 4.0", what VoiceOver reads after the user's own value.
    static func spoken(_ spread: ReferenceSpread, locale: Locale, assumed: Bool = false) -> String {
        if assumed {
            return L10n.referenceBandSpokenAssumed(low: number(spread.p10, locale: locale), high: number(spread.p90, locale: locale))
        }
        return L10n.referenceBandSpoken(low: number(spread.p10, locale: locale), high: number(spread.p90, locale: locale))
    }

    private static func number(_ value: Double, locale: Locale) -> String {
        value.formatted(StatisticsRules.meanStyle().locale(locale))
    }
}

struct TasteReferenceCard: View {
    let match: TasteReferenceMatch
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// List the ranges as rows.
    var showsRanges = false
    /// True where the species can be changed on this screen (the confirm screen, the manual entry): the assumed
    /// arabica note then says how to replace it.
    var speciesCanBeSet = false
    /// False where the same screen has the editable roast swatches (M2-T110): the swatch chosen above is then not
    /// drawn again, read only, in the card. The tendencies below still follow the roast level.
    var showsRoastScale = true
    /// False where the group's own header carries the info icon (the collapsible reference section, M2-T116); true
    /// where the card has no header plate, so the icon sits in the card's heading line.
    var showsInfo = true
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            summary
            if showsRanges {
                rangeRows
            }
            if showsRoastScale, match.showsRoastScale {
                roastScale
            }
            if !match.tendencyRows.isEmpty {
                tendencies
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
    }

    // MARK: - The summary

    /// The heading, what matched, and what the numbers are: one element for VoiceOver. The info icon is the card's
    /// own, over the heading line at the right end (M2-T116: it was alone in a row below the caption); it is not part
    /// of the combined element, which would hide it. The group's header carries it instead when `showsInfo` is false.
    private var summary: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(L10n.referenceLabel)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .padding(.trailing, showsInfo ? 44 : 0)
            if match.assumedArabica {
                // No species is set: said first, in two words, and read by VoiceOver with the rest of the summary. Why,
                // and how to replace it, is behind the info icon (M2-T183).
                Text(L10n.referenceAssumedArabica)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
            }
            Text(verbatim: caption)
                .font(.footnote)
                .secondaryText()
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("reference-card")
        .overlay(alignment: .topTrailing) {
            if showsInfo {
                InfoButton(L10n.referenceNote, identifier: "info-reference-note", subject: L10n.referenceLabel, more: TasteReferenceCard.infoNotes(for: match, speciesCanBeSet: speciesCanBeSet))
            }
        }
    }

    /// The notes of the card that are behind its info icon, under the note of what the numbers are (M2-T183; they
    /// stood on the card): that it is the standard robusta reference, why arabica is assumed and how to replace it,
    /// and how to read the band. Only the heading, what matched and the ranges stay in the open.
    static func infoNotes(for match: TasteReferenceMatch, speciesCanBeSet: Bool) -> [LocalizedStringKey] {
        var notes: [LocalizedStringKey] = []
        if match.isStandardRobusta {
            notes.append(L10n.referenceStandardRobusta)
        }
        if match.assumedArabica {
            notes.append(L10n.referenceAssumedHint)
            if speciesCanBeSet {
                notes.append(L10n.referenceAssumedSetHint)
            }
        }
        notes.append(L10n.referenceLegend)
        return notes
    }

    /// Which group matched, by its level: it never names an origin or a process that did not match.
    private var caption: String {
        let group = match.group
        let species = label(group.species)
        let count = group.n.formatted(.number.locale(locale))
        switch group.level {
        case .speciesOriginProcess:
            return L10n.referenceLevelSpeciesOriginProcess(
                species: species,
                origin: group.origin.map { origin in label(origin) } ?? "",
                process: group.process.map { process in label(process) } ?? "",
                count: count
            )
        case .speciesOrigin:
            return L10n.referenceLevelSpeciesOrigin(
                species: species,
                origin: group.origin.map { origin in label(origin) } ?? "",
                count: count
            )
        case .speciesProcess:
            return L10n.referenceLevelSpeciesProcess(
                species: species,
                process: group.process.map { process in label(process) } ?? "",
                count: count
            )
        case .species:
            return L10n.referenceLevelSpecies(species: species, count: count)
        }
    }

    // MARK: - The ranges (the confirm screen)

    private var rangeRows: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Vocabulary.Criterion.allCases) { criterion in
                if let spread = match.range(for: criterion) {
                    ReferenceRangeRow(criterion: criterion, label: label(criterion), spread: spread, assumed: match.assumedArabica)
                }
            }
        }
    }

    // MARK: - The roast scale

    /// The five swatches in order, the bag's roast level marked by a triangle under its swatch and named
    /// in words, so the mark is not colour alone. One element for VoiceOver: "Roast level, Medium".
    private var roastScale: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 0) {
                ForEach(match.roastScale, id: \.level) { step in
                    Theme.swatch(red: step.red, green: step.green, blue: step.blue)
                        .frame(height: 14)
                }
            }
            .clipShape(Capsule())
            .overlay(Capsule().strokeBorder(Theme.textSecondary, lineWidth: 1))
            HStack(spacing: 0) {
                ForEach(match.roastScale, id: \.level) { step in
                    Image(systemName: "arrowtriangle.up.fill")
                        .font(.caption2)
                        .foregroundStyle(Theme.textPrimary)
                        .opacity(step.level == match.roastLevel ? 1 : 0)
                        .frame(maxWidth: .infinity)
                        .accessibilityHidden(true)
                }
            }
            HStack(spacing: 6) {
                Text(L10n.referenceRoastLabel)
                    .secondaryText()
                Text(verbatim: roastName)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.textPrimary)
            }
            .font(.footnote)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(L10n.referenceRoastLabel))
        .accessibilityValue(Text(verbatim: roastName))
        .accessibilityIdentifier("reference-roast-scale")
    }

    private var roastName: String {
        match.roastLevel.map { level in label(level) } ?? ""
    }

    // MARK: - The tendencies

    /// Acidity and bitterness for the roast: an estimate, apart from the cupping ranges.
    private var tendencies: some View {
        VStack(alignment: .leading, spacing: 8) {
            Divider()
            Text(L10n.referenceTendencyHeading)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            ForEach(match.tendencyRows) { row in
                ReferenceTendencyRow(
                    dimension: row.dimension,
                    label: label(row.dimension),
                    tendency: row.tendency,
                    valueText: tendencyText(row.tendency)
                )
            }
        }
    }

    /// "Medium", or "Medium to High" for a tendency that spans two levels.
    private func tendencyText(_ tendency: TasteTendency) -> String {
        let levels = tendency.levels
        guard let first = levels.first else {
            return ""
        }
        guard levels.count > 1, let last = levels.last else {
            return label(first)
        }
        return L10n.referenceTendencySpan(from: label(first), to: label(last))
    }

    /// A vocabulary label from contracts/i18n, the id if the bundle has none.
    private func label<Item: VocabularyItem>(_ item: Item) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}

/// The reference as a form section (M2-T97): the card with its range rows for the bean described by `query`, or the
/// one-line note for a species with no reference, or nothing. For the screens that show or edit a bean's attributes:
/// the confirm screen, the manual bean entry (not collapsible, M2-T125), the bean detail, the add-bag screen and
/// the stored bag's screen (not collapsible, M2-T130). The query is read on every redraw, so it follows each pick.
struct TasteReferenceSection: View {
    let query: TasteReferenceQuery
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    var speciesCanBeSet = false
    /// True on the bag screens (M2-T110): the card sits in a group that starts closed, and the roast swatches
    /// are not drawn again because the editable ones are on the same screen.
    var collapsible = false
    /// For a card that is not collapsible: false where the editable roast swatches are on the same screen
    /// (the describe screen, M2-T125). A collapsible card never draws them.
    var showsRoastScale = true

    var body: some View {
        if let match = TasteReferenceSet.bundled.match(for: query) {
            if collapsible {
                CollapsibleFormSection(title: L10n.referenceLabel, identifier: "form-reference", info: InfoSpec(L10n.referenceNote, identifier: "info-reference-note", more: TasteReferenceCard.infoNotes(for: match, speciesCanBeSet: speciesCanBeSet))) {
                    TasteReferenceCard(match: match, vocabulary: vocabulary, language: language, showsRanges: true, speciesCanBeSet: speciesCanBeSet, showsRoastScale: false, showsInfo: false)
                }
            } else {
                Section {
                    TasteReferenceCard(match: match, vocabulary: vocabulary, language: language, showsRanges: true, speciesCanBeSet: speciesCanBeSet, showsRoastScale: showsRoastScale)
                }
                .surfaceRow()
            }
        } else if let species = TasteReferenceSet.bundled.unavailableSpecies(for: query) {
            Section {
                TasteReferenceUnavailableNote(species: species, vocabulary: vocabulary, language: language)
            }
            .surfaceRow()
        }
    }
}

/// One line for a bag whose species has no reference (liberica, excelsa, a blend, other, unknown): said once
/// instead of a card (M2-T97).
struct TasteReferenceUnavailableNote: View {
    let species: Vocabulary.Species
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        Text(verbatim: L10n.referenceUnavailable(species: name))
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(minHeight: 44, alignment: .leading)
            .accessibilityIdentifier("reference-unavailable")
    }

    private var name: String {
        (try? vocabulary.label(for: species, language: language)) ?? species.rawValue
    }
}

/// One criterion's range on the confirm screen: its label, "3.5 to 4.0" and the track with the band
/// and the median tick. One element for VoiceOver, "Aroma, reference range 3.5 to 4.0".
struct ReferenceRangeRow: View {
    let criterion: Vocabulary.Criterion
    let label: String
    let spread: ReferenceSpread
    /// The reference is the assumed arabica one (no species set): VoiceOver says so.
    var assumed = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Text(verbatim: label)
                    .foregroundStyle(Theme.textPrimary)
                if !dynamicTypeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                Text(verbatim: ReferenceText.range(spread, locale: locale))
                    .monospacedDigit()
                    .secondaryText()
            }
            AverageBar(fraction: nil, reference: spread)
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: label))
        .accessibilityValue(Text(verbatim: ReferenceText.spoken(spread, locale: locale, assumed: assumed)))
        .accessibilityIdentifier("reference-band-\(criterion.rawValue)")
    }
}

/// An intensity tendency: label, the level in words, and three segments with the tendency filled
/// (two for a span). An estimate, so VoiceOver says so.
struct ReferenceTendencyRow: View {
    let dimension: Vocabulary.IntensityDimension
    let label: String
    let tendency: TasteTendency
    let valueText: String
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Text(verbatim: label)
                    .foregroundStyle(Theme.textPrimary)
                if !dynamicTypeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                Text(verbatim: valueText)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.textPrimary)
            }
            HStack(spacing: 4) {
                ForEach(Vocabulary.IntensityLevel.allCases) { level in
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .fill(Theme.textSecondary.opacity(tendency.spans(level) ? 1 : 0.18))
                        .frame(height: 8)
                }
            }
            .accessibilityHidden(true)
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: L10n.referenceTendencyAccessibility(dimension: label)))
        .accessibilityValue(Text(verbatim: valueText))
        .accessibilityIdentifier("reference-tendency-\(dimension.rawValue)")
    }
}
