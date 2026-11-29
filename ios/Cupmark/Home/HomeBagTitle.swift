import Foundation

extension ShelfBeanSummary {
    /// The bean as one short line for a carousel tile: the Open Food Facts name (else its
    /// brand), else the attribute labels as a list in the device language, else "Bean without
    /// details". Open Food Facts text is untrusted (ADR 0005): show the result with
    /// `Text(verbatim:)` only.
    func title(vocabulary: VocabularyStore, language: VocabularyLanguage, bundle: Bundle = .main) -> String {
        if hasOpenFoodFactsText, let named = name ?? brand {
            return named
        }
        let labels = attributes.map { row in
            (try? vocabulary.label(namespace: row.field.namespace, id: row.valueID, language: language)) ?? row.valueID
        }
        return labels.isEmpty ? L10n.galleryBeanUnnamed(bundle: bundle) : ListFormatter.localizedString(byJoining: labels)
    }
}
