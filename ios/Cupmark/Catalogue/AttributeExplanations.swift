import Foundation

// Short explanations of a coffee's origin, variety and process (M7-T114, ADR 0076 point 7): our own wording, in the
// app, read offline. The texts are in their own String Catalog table, `AttributeExplanations.xcstrings`, one key per
// vocabulary id. The key is built from the id (`origins.ethiopia`), so there is no second list of ids: an id without
// a text has no explanation, and the tests name every id that lacks one and every key that names no id.

enum AttributeExplanations {
    /// The String Catalog table of the texts.
    static let table = "AttributeExplanations"
    /// The longest a text may be, in characters.
    static let maximumLength = 280
    /// Ids that say nothing about a coffee and so have no text.
    static let unexplained: Set<String> = ["other", "unknown", "mixed"]

    /// The catalogue key of an entry: its list and its id, `varieties.geisha`.
    static func key<Item: VocabularyItem>(for item: Item) -> String {
        "\(Item.namespace.rawValue).\(item.rawValue)"
    }

    /// The explanation of `item` in `language`, or nil when the catalogue has none. `bundle` is the app bundle.
    static func text<Item: VocabularyItem>(for item: Item, language: VocabularyLanguage, bundle: Bundle = .main) -> String? {
        let strings = bundle.path(forResource: language.rawValue, ofType: "lproj").flatMap(Bundle.init(path:)) ?? bundle
        let key = key(for: item)
        // The catalogue gives the key back for a key it does not have; the marker tells that from a text.
        let missing = "\u{1}"
        let text = strings.localizedString(forKey: key, value: missing, table: table)
        return text == missing || text.isEmpty ? nil : text
    }
}
