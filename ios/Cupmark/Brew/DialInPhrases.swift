import Foundation

/// The words of the dial-in changes (M12-T21): one String Catalog entry per change id of the reference file, in their own
/// table (`DialInPhrases.xcstrings`, key `dialin.change.<id>`), English and German. The ids come from
/// `contracts/reference/dialin.v1.json`; a test checks that every id of the file has its phrase and no phrase is left over.
enum DialInPhrases {
    static let table = "DialInPhrases"
    static let keyPrefix = "dialin.change."

    /// The catalogue key of a change id.
    static func key(for changeID: String) -> String { keyPrefix + changeID }

    /// The phrase of a change in the person's language, nil when the catalogue has none (the card then leaves it out
    /// rather than show an id).
    static func phrase(for changeID: String, bundle: Bundle = .main) -> String? {
        let key = key(for: changeID)
        let text = bundle.localizedString(forKey: key, value: key, table: table)
        return text == key ? nil : text
    }
}
