import Foundation

/// Matches the city text of a CoffeeDB roaster to a place of the bundled table (M7-T87, ADR 0070 point 3.6).
/// Pure: no location framework, no UI, no network. Built for one country, because a roaster is matched only within its own
/// country. Lookup has two tiers: the name and the ASCII name first, the alternate names only when that misses, so a
/// big city's exonym never beats a smaller place that really carries the name. Nothing is guessed by similarity.
struct RoasterCityMatcher: Sendable {
    private let primary: [String: [CityPlace]]
    private let alternates: [String: [CityPlace]]

    init(places: [CityPlace]) {
        var primary: [String: [CityPlace]] = [:]
        var alternates: [String: [CityPlace]] = [:]
        for place in places {
            var keys = Set<String>()
            for text in [place.name, place.asciiName] {
                keys.insert(Self.tableKey(text))
            }
            for key in keys where !key.isEmpty {
                primary[key, default: []].append(place)
            }
            var alternateKeys = Set<String>()
            for text in place.alternateNames {
                alternateKeys.insert(Self.tableKey(text))
            }
            for key in alternateKeys where !key.isEmpty && !keys.contains(key) {
                alternates[key, default: []].append(place)
            }
        }
        self.primary = primary
        self.alternates = alternates
    }

    /// The place of a roaster's city text, or nil.
    func match(_ city: String) -> CityPlace? {
        for part in Self.candidates(city) {
            for key in Self.lookupKeys(part) {
                if let hit = Self.best(primary[key]) { return hit }
                if let hit = Self.best(alternates[key]) { return hit }
            }
        }
        return nil
    }

    /// The most people wins; equal populations go by name so the answer is stable.
    private static func best(_ places: [CityPlace]?) -> CityPlace? {
        guard let places else { return nil }
        var winner: CityPlace?
        for place in places {
            guard let current = winner else {
                winner = place
                continue
            }
            if place.population > current.population || (place.population == current.population && place.name < current.name) {
                winner = place
            }
        }
        return winner
    }

    // MARK: - Normalisation

    /// The whole text, then the part before the first separator (",", "/", " - ", "-"), then the part after it.
    static func candidates(_ city: String) -> [String] {
        var result = [city]
        var first: Range<String.Index>?
        for separator in [" - ", ",", "/", "-"] {
            guard let range = city.range(of: separator) else { continue }
            if let current = first, current.lowerBound <= range.lowerBound { continue }
            first = range
        }
        if let first {
            result.append(String(city[city.startIndex..<first.lowerBound]))
            result.append(String(city[first.upperBound...]))
        }
        return result
    }

    /// The keys to try for one text of a roaster: with the content of parentheses kept ("Frankfurt (Oder)"), then dropped
    /// ("Berlin (Mitte)").
    static func lookupKeys(_ text: String) -> [String] {
        let kept = normalize(text, dropParentheses: false)
        let dropped = normalize(text, dropParentheses: true)
        var keys: [String] = []
        if !kept.isEmpty { keys.append(kept) }
        if !dropped.isEmpty && dropped != kept { keys.append(dropped) }
        return keys
    }

    /// The key of a name in the table. A name with parentheses is kept with their content, so "Frankfurt (Oder)" is not
    /// "Frankfurt".
    static func tableKey(_ text: String) -> String {
        normalize(text, dropParentheses: false)
    }

    /// Trim, fold case and diacritics, "ß" to "ss", digits dropped, parentheses with their content dropped (or only the
    /// brackets), every other sign and hyphen as a space, spaces collapsed, "St." and "Saint" the same word as "Sankt".
    static func normalize(_ text: String, dropParentheses: Bool) -> String {
        var source = text
        if dropParentheses {
            source = removeParentheses(source)
        }
        source = source.replacingOccurrences(of: "ß", with: "ss").replacingOccurrences(of: "ẞ", with: "ss")
        var letters = ""
        for scalar in source.unicodeScalars {
            if CharacterSet.letters.contains(scalar) || CharacterSet.nonBaseCharacters.contains(scalar) {
                letters.unicodeScalars.append(scalar)
            } else {
                letters.append(" ")
            }
        }
        let folded = NearbyRules.normalizedName(letters)
        let words = folded.split(separator: " ").map { word -> String in
            word == "st" || word == "saint" ? "sankt" : String(word)
        }
        return words.joined(separator: " ")
    }

    private static func removeParentheses(_ text: String) -> String {
        var result = ""
        var depth = 0
        for character in text {
            if character == "(" {
                depth += 1
            } else if character == ")" {
                depth = max(depth - 1, 0)
            } else if depth == 0 {
                result.append(character)
            }
        }
        return result
    }
}
