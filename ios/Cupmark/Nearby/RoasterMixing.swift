import Foundation

/// One roaster of the strip "Roasters near you" or of "More Artisans" (M7-T121 to T123): a CoffeeDB roaster or an Apple
/// Maps place. Built and held in memory only; nothing of one source is written onto a record of the other.
enum NearbyRoasterEntry: Identifiable, Hashable, Sendable {
    case catalogue(NearMeRow)
    case apple(NearbyPlace)

    var id: String {
        switch self {
        case .catalogue(let row): return "catalogue:" + row.id
        case .apple(let place): return "apple:" + place.id
        }
    }

    var name: String {
        switch self {
        case .catalogue(let row): return row.roaster.name
        case .apple(let place): return place.name
        }
    }

    var city: String? {
        switch self {
        case .catalogue(let row): return row.city
        case .apple(let place): return place.city.isEmpty ? nil : place.city
        }
    }

    var distanceMeters: Double {
        switch self {
        case .catalogue(let row): return row.distanceMeters ?? 0
        case .apple(let place): return place.distanceMeters
        }
    }

    /// Distance, then name, then id.
    static func isBefore(_ left: NearbyRoasterEntry, _ right: NearbyRoasterEntry) -> Bool {
        if left.distanceMeters != right.distanceMeters {
            return left.distanceMeters < right.distanceMeters
        }
        let leftName = NearbyRules.normalizedName(left.name)
        let rightName = NearbyRules.normalizedName(right.name)
        if leftName != rightName {
            return leftName < rightName
        }
        return left.id < right.id
    }
}

/// Whether an Apple Maps place and a CoffeeDB roaster are the same business (M7-T121, ADR 0070 addendum of 2026-12-08).
/// Pure, with no similarity guessing: in doubt both are shown. `RoasterSummary` has no website or address, so none is used.
enum RoasterMatching {
    /// The Apple pin may be this far from the CoffeeDB roaster's town centre when the town texts differ.
    static let pinRadiusMeters = 25_000.0
    /// A town text that matches counts only when the pin is not further than this from the town's centre: two towns of the
    /// same name far apart are two roasters.
    static let sameTownLimitMeters = 50_000.0

    /// Words that say what a business is, or its legal form, not which one it is.
    private static let genericWords: Set<String> = [
        "rosterei", "roesterei", "kaffeerosterei", "kaffeeroesterei", "kaffee", "coffee", "cafe", "caffe",
        "roaster", "roasters", "roastery", "roasting",
        "gmbh", "ug", "ek", "ev", "ohg", "gbr", "kg", "co", "mbh", "ag", "ltd", "llc", "inc", "haftungsbeschrankt", "haftungsbeschraenkt",
    ]

    /// The name to compare: case, diacritics, "ß" and punctuation folded, generic words and legal forms dropped. Empty for a
    /// name made of such words only, which therefore never matches.
    static func nameKey(_ name: String) -> String {
        var text = NearbyRules.normalizedName(name.replacingOccurrences(of: "ß", with: "ss").replacingOccurrences(of: "ẞ", with: "ss"))
        for form in ["e. k.", "e.k.", "e. v.", "e.v."] {
            text = text.replacingOccurrences(of: form, with: " ")
        }
        for apostrophe in ["'", "\u{2019}", "´", "`"] {
            text = text.replacingOccurrences(of: apostrophe, with: "")
        }
        let separated = String(text.map { character in character.isLetter || character.isNumber ? character : " " })
        return separated
            .split(separator: " ")
            .map(String.init)
            .filter { !genericWords.contains($0) }
            .joined(separator: " ")
    }

    /// The town part of the rule. `town` and `townPlace` are the CoffeeDB roaster's town text and its place in the table;
    /// `centre` is where that town is (the table's place or the phone's town cache), nil when unknown.
    static func isSameTown(place: NearbyPlace, town: String?, townPlace: CityPlace?, centre: NearbyCoordinate?, matcher: RoasterCityMatcher) -> Bool {
        let pinMeters = centre.map { NearbyRules.distance(from: $0, to: place.coordinate) }
        if let pinMeters, pinMeters <= pinRadiusMeters {
            return true
        }
        guard let town, !place.city.isEmpty else {
            return false
        }
        if let pinMeters, pinMeters > sameTownLimitMeters {
            return false
        }
        if let townPlace, matcher.match(place.city) == townPlace {
            return true
        }
        let key = RoasterCityMatcher.tableKey(town)
        return !key.isEmpty && key == RoasterCityMatcher.tableKey(place.city)
    }
}
