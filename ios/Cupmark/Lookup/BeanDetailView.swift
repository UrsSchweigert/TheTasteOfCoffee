import SwiftUI

extension BeanAttributeField {
    /// The field's name on screen.
    var title: LocalizedStringKey {
        switch self {
        case .origin: L10n.beanAttributeOrigin
        case .species: L10n.beanAttributeSpecies
        case .variety: L10n.beanAttributeVariety
        case .process: L10n.beanAttributeProcess
        case .roastLevel: L10n.beanAttributeRoastLevel
        }
    }
}

extension BeanAttributeSource {
    /// Where the value came from, on screen.
    var title: LocalizedStringKey {
        switch self {
        case .operatorSet: L10n.beanSourceOperator
        case .picked: L10n.beanSourcePicked
        case .own: L10n.beanSourceOwn
        }
    }
}

/// F1 step 2: a catalogue bean. Its verified state, its attributes (the operator's value wins
/// over a picked one) and, if present, its catalogue coffee and roaster from CoffeeDB with their credits (M7-T16), else
/// its published curated entry (ADR 0069) and the Open Food Facts name, brand and image that nothing before them gives
/// (credited on the Sources page of Settings). Read-only.
struct BeanDetailView: View {
    let bean: API.Bean
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let loadImage: CatalogueImageLoader
    /// The label photos of a bean the user just entered (M2-T24); nil elsewhere.
    var labelPhotos: LabelPhotoUploadSection? = nil

    var body: some View {
        List {
            // The bean's card: its verified state first (M2-T56a). No lone badge row above it (M2-T81): it
            // looked like a button; the attributes section below has the bean header.
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Label {
                        Text(bean.verified ? L10n.beanVerified : L10n.beanUnverified)
                    } icon: {
                        if bean.verified {
                            ThemeGlyph(Theme.Icon.seal)
                                .accessibilityHidden(true)
                        } else {
                            Image(systemName: "questionmark.circle")
                                .accessibilityHidden(true)
                        }
                    }
                    .font(.headline)
                    Text(bean.verified ? L10n.beanVerifiedMessage : L10n.beanUnverifiedMessage)
                        .font(.footnote)
                        .secondaryText()
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("bean-verified-state")
            }
            .cardRow()

            // CoffeeDB comes before Open Food Facts (ADR 0061 addendum): a bean from a catalogue coffee shows its name
            // and roaster with the credits (M7-T16) and no Open Food Facts text.
            if bean.catalogueCoffee != nil || bean.roaster != nil {
                CatalogueRecordSection(record: CatalogueRecord(bean: bean, locale: BeanEntryScreen.locale(for: language)))
            } else {
                // The published curated entry comes before Open Food Facts (ADR 0069 point 2); Open Food Facts shows only
                // the fields nothing before it gives, with its credit, and nothing (no credit) when it gives none.
                if CuratedPrecedence.showsCuratedEntry(bean), let curated = bean.curated {
                    CuratedEntrySection(curated: curated, loadImage: loadImage)
                }
                if let product = CuratedPrecedence(bean: bean).shownOpenFoodFacts(of: bean) {
                    OpenFoodFactsSection(product: product, loadImage: loadImage)
                }
            }

            Section {
                let rows = bean.attributeRows
                if rows.isEmpty {
                    Text(L10n.beanAttributesEmpty)
                        .secondaryText()
                } else {
                    ForEach(rows) { row in
                        LabeledContent {
                            VStack(alignment: .trailing) {
                                Text(verbatim: label(for: row))
                                Text(row.source.title)
                                    .font(.caption)
                                    .secondaryText()
                            }
                            .multilineTextAlignment(.trailing)
                        } label: {
                            Text(row.field.title)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.beanAttributesHeader)
            }
            .surfaceRow()

            // The taste reference for the bean as shown (M2-T97).
            TasteReferenceSection(query: TasteReferenceQuery(rows: bean.attributeRows), vocabulary: vocabulary, language: language)

            if let labelPhotos {
                labelPhotos
            }
        }
        .marbleScreen()
        .accessibilityIdentifier("bean-detail")
    }

    /// The vocabulary label of the row's value; the id if the bundled labels lack it.
    private func label(for row: BeanAttributeRow) -> String {
        (try? vocabulary.label(namespace: row.field.namespace, id: row.valueID, language: language)) ?? row.valueID
    }
}
