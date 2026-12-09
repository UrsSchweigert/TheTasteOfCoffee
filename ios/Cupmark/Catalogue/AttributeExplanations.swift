import Foundation

// Short explanations of a coffee's origin, variety and process (M7-T114, ADR 0076 point 7): our own wording, in the
// app, read offline. The texts are in their own String Catalog table, `AttributeExplanations.xcstrings`, one key per
// vocabulary id and wording. The key is built from the id (`origins.ethiopia`, `origins.ethiopia.2`), so there is no
// second list of ids: an id without a text has no explanation, and the tests name every id that lacks one and every key
// that names no id.
//
// Each id has five wordings with the same facts (M7-T128), so neighbouring coffees do not read alike. Which one a page
// shows follows from the coffee and the attribute alone, so a page reads the same every time.

enum AttributeExplanations {
    /// The String Catalog table of the texts.
    static let table = "AttributeExplanations"
    /// The longest a text may be, in characters.
    static let maximumLength = 280
    /// Ids that say nothing about a coffee and so have no text.
    static let unexplained: Set<String> = ["other", "unknown", "mixed"]

    /// How many wordings each explained id has.
    static let wordings = 5

    /// The catalogue key of a wording of an entry: its list and its id, `varieties.geisha`, and for the second to fifth
    /// wording the number, `varieties.geisha.2`.
    static func key<Item: VocabularyItem>(for item: Item, wording: Int = 0) -> String {
        let key = "\(Item.namespace.rawValue).\(item.rawValue)"
        return wording == 0 ? key : "\(key).\(wording + 1)"
    }

    /// The wording a coffee's page starts with for one attribute: a hash that is the same on every launch (FNV-1a),
    /// not Swift's seeded one.
    static func wording(coffeeID: String, field: BeanAttributeField) -> Int {
        var hash: UInt64 = 0xcbf2_9ce4_8422_2325
        for byte in "\(coffeeID)|\(String(describing: field))".utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x0000_0100_0000_01b3
        }
        return Int((hash >> 32) % UInt64(wordings))
    }

    /// The first word of a text, which two blocks of one page must not share.
    static func opening(of text: String) -> String {
        String(text.prefix { character in character.isLetter || character.isNumber }).lowercased()
    }

    /// The explanation of `item` for one coffee's page: its wording, or the next one whose first word is not among
    /// `openings`.
    static func text<Item: VocabularyItem>(
        for item: Item,
        language: VocabularyLanguage,
        coffeeID: String,
        field: BeanAttributeField,
        avoiding openings: Set<String>,
        bundle: Bundle = .main
    ) -> String? {
        let first = wording(coffeeID: coffeeID, field: field)
        for offset in 0..<wordings {
            if let text = text(for: item, language: language, wording: (first + offset) % wordings, bundle: bundle),
               !openings.contains(opening(of: text)) {
                return text
            }
        }
        return text(for: item, language: language, wording: first, bundle: bundle)
    }

    /// The explanation of `item` in `language`, or nil when the catalogue has none. `bundle` is the app bundle.
    static func text<Item: VocabularyItem>(for item: Item, language: VocabularyLanguage, wording: Int = 0, bundle: Bundle = .main) -> String? {
        let strings = bundle.path(forResource: language.rawValue, ofType: "lproj").flatMap(Bundle.init(path:)) ?? bundle
        let key = key(for: item, wording: wording)
        // The catalogue gives the key back for a key it does not have; the marker tells that from a text.
        let missing = "\u{1}"
        let text = strings.localizedString(forKey: key, value: missing, table: table)
        return text == missing || text.isEmpty ? nil : text
    }
}
