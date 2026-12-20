import XCTest
@testable import Cupmark

/// One word per action (M14-T11, ADR 0074 f; the word table of docs/04 "One word per action"). The retired variants
/// are listed here and must not come back: not in a string of the catalogue in either language (which is every text
/// and every VoiceOver label the app shows), and not in `L10n.swift` outside its comments. The words that replace
/// them are pinned too. M7-T112 added the name of CoffeeDB's nearby roasters ("Artisan Roasters" / "Artisan
/// Röstereien"): the old name stands in no string of either language.
final class RetiredWordsTests: XCTestCase {
    /// A retired variant: what to look for, and whether upper and lower case differ.
    private struct Retired {
        let pattern: String
        var caseSensitive = false
        let why: String
    }

    private static let english: [Retired] = [
        Retired(pattern: #"log a brew"#, why: "start a brew is \"Add Brew\""),
        Retired(pattern: #"logs a brew"#, why: "the hint of Add Brew says \"Adds a brew\""),
        // As a name only: "a new brew" in a sentence stays.
        Retired(pattern: #"New Brew"#, caseSensitive: true, why: "the form's title is \"Add Brew\""),
        Retired(pattern: #"\bMy\b"#, caseSensitive: true, why: "the app says \"Your\""),
        Retired(pattern: #"title screen"#, why: "the first screen is \"Home\""),
        Retired(pattern: #"brew photos?"#, why: "the pictures are \"Brew Shots\", their list the \"Gallery\""),
        Retired(pattern: #"^More$"#, why: "the bag menu is gone: a tap opens the bag"),
        // M7-T112 (owner, 2026-12-08): the CoffeeDB roasters nearby have a name of their own.
        Retired(pattern: #"roasters near me"#, why: "the longer list is \"More Artisans\", the strip \"Roasters near you\""),
        Retired(pattern: #"artisan roasters"#, why: "the longer list is \"More Artisans\""),
        Retired(pattern: #"roasters nearby"#, why: "the strip is \"Roasters near you\""),
        // M7-T129 (ADR 0096): the public name is Mokiva; the old working name is shown nowhere.
        Retired(pattern: #"cupmark"#, why: "the app is called Mokiva"),
    ]

    private static let german: [Retired] = [
        Retired(pattern: #"brew erfassen"#, why: "einen Brew starten heißt „Brew hinzufügen“"),
        Retired(pattern: #"^Erfassen$"#, caseSensitive: true, why: "„Erfassen“ ist kein Aktionsname mehr"),
        Retired(pattern: #"Neuer Brew"#, caseSensitive: true, why: "der Titel des Formulars ist „Brew hinzufügen“"),
        Retired(pattern: #"pläne"#, why: "die Angebote heißen „Abos“"),
        Retired(pattern: #"tarif"#, why: "die Angebote heißen „Abos“"),
        Retired(pattern: #"aufgebrauch"#, why: "eine leere Packung ist „Leer“"),
        Retired(pattern: #"\bMein(e|en|em|er|es)?\b"#, caseSensitive: true, why: "die App sagt „Deine“"),
        Retired(pattern: #"meine rezepte|mein kaffee|meine daten|meine brews"#, why: "die App sagt „Deine“"),
        Retired(pattern: #"startbildschirm|titelbildschirm"#, why: "der erste Bildschirm heißt „Start“"),
        Retired(pattern: #"fotos von brews"#, why: "die Bilder heißen „Brew Shots“, ihre Liste „Galerie“"),
        Retired(pattern: #"^Mehr$"#, why: "das Packungsmenü ist entfallen"),
        Retired(pattern: #"röstereien in meiner nähe"#, why: "die längere Liste heißt „Weitere Artisan Röstereien“"),
        Retired(pattern: #"(?<!weitere )artisan röstereien"#, why: "die längere Liste heißt „Weitere Artisan Röstereien“"),
        // M7-T129 (ADR 0096): die Öffentlichkeit sieht nur noch „Mokiva“.
        Retired(pattern: #"cupmark"#, why: "die App heißt Mokiva"),
    ]

    /// The words that replaced them, by key: the action has one name wherever it stands.
    private static let pinned: [String: [String: String]] = [
        "en": [
            "home.add_brew": "Add Brew", "brew.start": "Add Brew", "brew.title": "Add Brew", "shelf.entry.action.brew": "Add Brew",
            "trial_banner.view_plans": "View plans", "settings.subscription.plans": "View plans",
            "shelf.finished.header": "Finished", "shelf.entry.finished": "Finished", "shelf.finished.mark": "Mark as finished",
            "coffee_averages.header": "Your brews", "export.title": "Export Your Data",
            "home.cup_shot": "Brew Shot",
            "home.explore.near": "More Artisans", "settings.nearby.near_me_distance": "More Artisans within",
            "near.distance.label": "Distance for More Artisans", "near.unavailable": "More Artisans are not available right now.",
            // The strip's name, and the line under the longer list about what Apple Maps shows.
            "nearby.roasters.header": "Roasters near you",
            "near.honest": "Apple Maps shows only some places, and not all of them need be roasters.",
        ],
        "de": [
            "home.add_brew": "Brew hinzufügen", "brew.start": "Brew hinzufügen", "brew.title": "Brew hinzufügen", "shelf.entry.action.brew": "Brew hinzufügen",
            "trial_banner.view_plans": "Abos ansehen", "settings.subscription.plans": "Abos ansehen",
            "shelf.finished.header": "Leer", "shelf.entry.finished": "Leer", "shelf.finished.mark": "Als leer markieren",
            "coffee_averages.header": "Deine Brews", "export.title": "Deine Daten exportieren",
            "home.cup_shot": "Brew Shot",
            "home.explore.near": "Weitere Artisan Röstereien", "settings.nearby.near_me_distance": "Weitere Artisan Röstereien im Umkreis von",
            "near.distance.label": "Entfernung für Weitere Artisan Röstereien", "near.unavailable": "Weitere Artisan Röstereien sind gerade nicht verfügbar.",
            "nearby.roasters.header": "Röstereien in der Nähe",
            "near.honest": "Apple Karten zeigt nur manche Orte, und nicht alle davon müssen Röstereien sein.",
        ],
    ]

    private func table(_ language: String) throws -> [String: String] {
        let app = Bundle(for: AppBundleToken.self)
        let path = try XCTUnwrap(
            app.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: language),
            "no compiled Localizable.strings for \(language)"
        )
        return try XCTUnwrap(NSDictionary(contentsOfFile: path) as? [String: String])
    }

    private func matches(_ retired: Retired, in text: String) -> Bool {
        let options: NSRegularExpression.Options = retired.caseSensitive ? [] : [.caseInsensitive]
        guard let expression = try? NSRegularExpression(pattern: retired.pattern, options: options) else {
            XCTFail("the pattern \(retired.pattern) does not compile")
            return false
        }
        return expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    /// The retired variants found in `strings`, as "key: text (why)".
    private func findings(_ variants: [Retired], in strings: [String: String]) -> [String] {
        var found: [String] = []
        for (key, text) in strings.sorted(by: { lhs, rhs in lhs.key < rhs.key }) {
            // The shelf statistics wording is the owner's approved text, used exactly (ADR 0086 addendum, 2026-12-19): its
            // first-person "Mein Regal" is a consent sentence, like "meine Bewertungen" above.
            if key.hasPrefix("shelf_stats.") {
                continue
            }
            for retired in variants where matches(retired, in: text) {
                found.append("\(key): \(text) (\(retired.why))")
            }
        }
        return found
    }

    func testNoEnglishStringCarriesARetiredVariant() throws {
        let found = findings(Self.english, in: try table("en"))
        XCTAssertEqual(found, [], "retired variants in the English strings:\n" + found.joined(separator: "\n"))
    }

    func testNoGermanStringCarriesARetiredVariant() throws {
        let found = findings(Self.german, in: try table("de"))
        XCTAssertEqual(found, [], "retired variants in the German strings:\n" + found.joined(separator: "\n"))
    }

    func testTheOneWordStandsWhereverTheActionIs() throws {
        for (language, words) in Self.pinned {
            let strings = try table(language)
            for (key, word) in words {
                XCTAssertEqual(strings[key], word, "\(language): \(key)")
            }
        }
    }

    /// `L10n.swift` holds the keys and no text of its own: outside comments no retired variant stands in it.
    func testTheKeysFileCarriesNoRetiredVariantOutsideComments() throws {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark/L10n.swift")
        let source = try String(contentsOf: file, encoding: .utf8)
        var found: [String] = []
        for (index, line) in source.components(separatedBy: "\n").enumerated() {
            let code = line.components(separatedBy: "//").first ?? ""
            for retired in Self.english + Self.german where !retired.pattern.hasPrefix("^") && matches(retired, in: code) {
                found.append("line \(index + 1): \(code.trimmingCharacters(in: .whitespaces))")
            }
        }
        XCTAssertEqual(found, [], "retired variants in L10n.swift:\n" + found.joined(separator: "\n"))
    }

    /// M7-T129 (ADR 0096): the name a person sees is Mokiva. The Info.plist texts (the camera and location prompts and
    /// the name under the icon) are in the project's build settings and in `InfoPlist.xcstrings`; neither may say the
    /// old name. The bundle id and the Xcode names keep it, by design, and are not read here.
    func testNoOldNameInTheInfoPlistTexts() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("ios")
        let project = try String(contentsOf: root.appendingPathComponent("Cupmark.xcodeproj/project.pbxproj"), encoding: .utf8)
        let infoPlist = try String(contentsOf: root.appendingPathComponent("Cupmark/InfoPlist.xcstrings"), encoding: .utf8)
        let keyLines = project.components(separatedBy: "\n").filter { $0.contains("INFOPLIST_KEY_") }
        XCTAssertFalse(keyLines.isEmpty, "the app's INFOPLIST_KEY_ lines were not found")
        let found = (keyLines + [infoPlist]).filter { $0.range(of: "cupmark", options: .caseInsensitive) != nil }
        XCTAssertEqual(found.count, 0, "the old name in the Info.plist texts:\n" + found.joined(separator: "\n"))
    }

    /// The test itself: each list finds its own examples, and leaves the words that stay.
    func testTheListsFindTheRetiredVariantsAndLeaveTheWordsThatStay() {
        let retiredEnglish = ["a": "Log a Brew", "b": "New Brew", "c": "My brews", "d": "Export My Data", "e": "on the title screen", "f": "Include brew photos", "g": "More", "h": "Roasters near me", "i": "Distance for roasters near me"]
        for (key, text) in retiredEnglish {
            XCTAssertFalse(findings(Self.english, in: [key: text]).isEmpty, "not found: \(text)")
        }
        let keptEnglish = ["a": "Add Brew", "b": "Your brews", "c": "I agree to share my ratings anonymously", "d": "More Artisans", "j": "Roasters near you", "k": "Show places near me", "e": "Brew", "f": "Details", "g": "You can put the bag on your shelf and log brews now.", "h": "Take photo", "i": "Opens a new brew of this bag with these values."]
        XCTAssertEqual(findings(Self.english, in: keptEnglish), [])

        let retiredGerman = ["a": "Brew erfassen", "b": "Erfassen", "c": "Neuer Brew", "d": "Pläne ansehen", "e": "Tarife werden geladen", "f": "Öffnet die Abo-Tarife.", "g": "Als aufgebraucht markieren", "h": "Aufgebraucht", "i": "Meine Brews", "j": "Meine Daten exportieren", "k": "auf dem Startbildschirm", "l": "Fotos von Brews bleiben", "m": "Mehr", "n": "Nicht mein Kaffee", "o": "Röstereien in meiner Nähe im Umkreis von"]
        for (key, text) in retiredGerman {
            XCTAssertFalse(findings(Self.german, in: [key: text]).isEmpty, "not found: \(text)")
        }
        let keptGerman = ["a": "Brew hinzufügen", "b": "Abos ansehen", "c": "Leer", "d": "Erfassen, Bewerten, Fotos, deine eigene Statistik und der Export.", "e": "Ich stimme zu, meine Bewertungen anonym zu teilen", "f": "Weitere Artisan Röstereien", "k": "Röstereien in der Nähe", "l": "Orte in meiner Nähe zeigen", "g": "Abo-Status", "h": "Details", "i": "Foto aufnehmen", "j": "Öffnet einen neuen Brew dieser Packung mit diesen Werten."]
        XCTAssertEqual(findings(Self.german, in: keptGerman), [])
    }
}
