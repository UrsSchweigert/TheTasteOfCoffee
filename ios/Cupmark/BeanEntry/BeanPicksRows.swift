import SwiftUI

/// The picks that describe a coffee (origin, species, process, variety, roast level), all optional and all from the
/// vocabulary: the rows of the describe screen (M2-T22), used by a contributor's entry too. Goes inside a `Section`.
struct BeanPicksRows: View {
    @Binding var picks: API.BeanAttributes
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        IndexedPickListRow(
            title: BeanAttributeField.origin.title,
            selection: $picks.origin,
            vocabulary: vocabulary,
            language: language,
            sections: { [vocabulary, language] in
                PickListSections.origins(locale: BeanEntryScreen.locale(for: language)) { origin in
                    VocabularyLabels.label(for: origin, in: vocabulary, language: language)
                }
            }
        )
        .accessibilityIdentifier("bean-entry-origin")
        OptionalVocabularyPicker(
            title: BeanAttributeField.species.title,
            selection: $picks.species,
            vocabulary: vocabulary,
            language: language
        )
        .pickerStyle(.navigationLink)
        .accessibilityIdentifier("bean-entry-species")
        OptionalVocabularyPicker(
            title: BeanAttributeField.process.title,
            selection: $picks.process,
            vocabulary: vocabulary,
            language: language
        )
        .pickerStyle(.navigationLink)
        .accessibilityIdentifier("bean-entry-process")
        IndexedPickListRow(
            title: BeanAttributeField.variety.title,
            selection: $picks.variety,
            vocabulary: vocabulary,
            language: language,
            sections: { [vocabulary, language] in
                PickListSections.alphabetical(Vocabulary.Variety.self, locale: BeanEntryScreen.locale(for: language)) { variety in
                    VocabularyLabels.label(for: variety, in: vocabulary, language: language)
                }
            }
        )
        .accessibilityIdentifier("bean-entry-variety")
        RoastLevelPicker(selection: $picks.roastLevel, vocabulary: vocabulary, language: language)
    }
}
