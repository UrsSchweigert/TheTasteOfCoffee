import Foundation

extension ShelfBeanSummary {
    /// The bean as one short line for a carousel tile: the person's own name for the bag
    /// (M2-T128), else the Open Food Facts name (else its brand), else the attribute labels as a list in the device language, else "Bean without
    /// details". Open Food Facts text is untrusted (ADR 0005): show the result with
    /// `Text(verbatim:)` only.
    ///
    /// `join` makes the list of attribute labels one line (the device's list formatter by default;
    /// `BrewPhotoTexts` passes its own, made for its locale), so the gallery and the carousel
    /// share this one rule.
    func title(
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        bundle: Bundle = .main,
        join: ([String]) -> String = { ListFormatter.localizedString(byJoining: $0) }
    ) -> String {
        if let named = title {
            return named
        }
        let labels = attributes.map { row in
            (try? vocabulary.label(namespace: row.field.namespace, id: row.valueID, language: language)) ?? row.valueID
        }
        return labels.isEmpty ? L10n.galleryBeanUnnamed(bundle: bundle) : join(labels)
    }
}
