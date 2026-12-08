import SwiftUI

/// The bag's own bean characteristics on the bag screen (M2-T104, ADR 0052), below the bean picker:
/// origin, species, process, variety and roast level (on the five swatches, M2-T97), each from its
/// closed pick list; nothing is typed (invariant 1).
///
/// - Each row shows the value in use: the bag's own, else the bean's (the operator's, then the picked
///   one). A row holding the bag's own value says so with a short mark ("Own", with the bean's value
///   beside it; the sentence "your value for this bag" is in the group's info, M2-T183) and offers
///   "Use the bean's value", which removes it.
/// - Editable with brews or without: only the removal is locked by brews (ADR 0012, ADR 0064). The
///   values change only this bag, never the shared bean or the brews. On a stored bag each pick is
///   written at once, like the dates (M2-T168); while adding they are saved with the bag.
/// - Picking the bean's own value, or "Not set", removes the bag's value: the override cannot say
///   "unset although the bean has a value" (ADR 0052).
struct ShelfEntryCharacteristicsSection: View {
    let model: ShelfEntryEditorModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// True on a stored bag, where this is the bean's description and open when the screen opens (M2-T118).
    var startsOpen = false

    var body: some View {
        CollapsibleFormSection(title: L10n.shelfEntryAttributesHeader, identifier: "form-characteristics", info: InfoSpec(L10n.shelfEntryAttributesFooter, identifier: "info-shelf-entry-attributes-footer", more: [L10n.shelfEntryAttributesOwnInfo]), startsOpen: startsOpen) {
            field(.origin) {
                IndexedPickListRow(
                    title: BeanAttributeField.origin.title,
                    selection: binding(.origin, as: Vocabulary.Origin.self),
                    vocabulary: vocabulary,
                    language: language,
                    sections: { [vocabulary, language] in
                        PickListSections.origins(locale: BeanEntryScreen.locale(for: language)) { origin in
                            VocabularyLabels.label(for: origin, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("shelf-entry-attribute-origin")
            }
            field(.species) {
                OptionalVocabularyPicker(
                    title: BeanAttributeField.species.title,
                    selection: binding(.species, as: Vocabulary.Species.self),
                    vocabulary: vocabulary,
                    language: language
                )
                .pickerStyle(.navigationLink)
                .accessibilityIdentifier("shelf-entry-attribute-species")
            }
            field(.process) {
                OptionalVocabularyPicker(
                    title: BeanAttributeField.process.title,
                    selection: binding(.process, as: Vocabulary.Process.self),
                    vocabulary: vocabulary,
                    language: language
                )
                .pickerStyle(.navigationLink)
                .accessibilityIdentifier("shelf-entry-attribute-process")
            }
            field(.variety) {
                IndexedPickListRow(
                    title: BeanAttributeField.variety.title,
                    selection: binding(.variety, as: Vocabulary.Variety.self),
                    vocabulary: vocabulary,
                    language: language,
                    sections: { [vocabulary, language] in
                        PickListSections.alphabetical(Vocabulary.Variety.self, locale: BeanEntryScreen.locale(for: language)) { variety in
                            VocabularyLabels.label(for: variety, in: vocabulary, language: language)
                        }
                    }
                )
                .accessibilityIdentifier("shelf-entry-attribute-variety")
            }
            field(.roastLevel) {
                // The five swatches of the reference scale (M2-T97); VoiceOver adjusts them by swipe.
                RoastLevelPicker(selection: binding(.roastLevel, as: Vocabulary.RoastLevel.self), vocabulary: vocabulary, language: language)
            }
        }
        .disabled(!model.canEditAttributes)
    }

    /// One characteristic: its picker as a row of its own (a pick list stays one tappable row), and below
    /// it, while it holds the bag's own value, a second row with the mark and "Use the bean's value",
    /// stacked, so nothing is cut at the largest text sizes.
    private func field<Content: View>(_ field: BeanAttributeField, @ViewBuilder picker: () -> Content) -> some View {
        Group {
            picker()
            if model.isOwnAttribute(field) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: ownMark(field))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("shelf-entry-attribute-own-\(ShelfEntryCharacteristicsSection.identifier(of: field))")
                    Button {
                        model.useBeanValue(for: field)
                    } label: {
                        Text(L10n.shelfEntryAttributesUseBeanValue)
                            .fixedSize(horizontal: false, vertical: true)
                            .multilineTextAlignment(.leading)
                            .minimumTapTarget()
                    }
                    .buttonStyle(.borderless)
                    .tint(Theme.accent)
                    .accessibilityLabel(Text(ShelfEntryCharacteristicsSection.useBeanValueLabel(for: field)))
                    .accessibilityIdentifier("shelf-entry-attribute-use-bean-\(ShelfEntryCharacteristicsSection.identifier(of: field))")
                }
            }
        }
    }

    /// The short mark (M2-T183): "Own (coffee: Light)", or "Own (coffee: none)". What "Own" means is the second
    /// paragraph behind the group's info icon.
    private func ownMark(_ field: BeanAttributeField) -> String {
        guard let beanID = model.beanAttributeID(for: field) else {
            return L10n.shelfEntryAttributeOwnBeanNone
        }
        let label = (try? vocabulary.label(namespace: field.namespace, id: beanID, language: language)) ?? beanID
        return L10n.shelfEntryAttributeOwn(beanValue: label)
    }

    /// The value in use as the picker's selection; a pick goes to the model, which keeps it as the
    /// bag's own value or, for the bean's value or "Not set", removes it.
    private func binding<Item: VocabularyItem>(_ field: BeanAttributeField, as type: Item.Type) -> Binding<Item?> {
        Binding(
            get: { model.attributeID(for: field).flatMap { id in Item(rawValue: id) } },
            set: { item in model.setAttribute(item?.rawValue, for: field) }
        )
    }

    /// The stable part of the identifiers of a field's mark and button.
    static func identifier(of field: BeanAttributeField) -> String {
        switch field {
        case .origin: "origin"
        case .species: "species"
        case .variety: "variety"
        case .process: "process"
        case .roastLevel: "roast-level"
        }
    }

    /// VoiceOver's name of the "Use the bean's value" button, which names the field.
    static func useBeanValueLabel(for field: BeanAttributeField) -> LocalizedStringKey {
        switch field {
        case .origin: L10n.shelfEntryAttributesUseBeanOrigin
        case .species: L10n.shelfEntryAttributesUseBeanSpecies
        case .variety: L10n.shelfEntryAttributesUseBeanVariety
        case .process: L10n.shelfEntryAttributesUseBeanProcess
        case .roastLevel: L10n.shelfEntryAttributesUseBeanRoastLevel
        }
    }
}
