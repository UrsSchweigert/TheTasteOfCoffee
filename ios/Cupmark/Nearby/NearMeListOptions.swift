import Foundation

/// The order of the "Roasters near you" list (M14-T72): by distance, the default, or by name. Kept for the screen only.
enum NearMeSort: String, CaseIterable, Identifiable, Sendable {
    case distance
    case name

    var id: String { rawValue }
}

/// The list's sort and its typed filter (M14-T72, ADR 0097). The filter is a string the person types, used only to
/// pick the rows already on the screen by name and town. It is never stored, sent, logged or exported, and the screen
/// clears it when it closes. Pure, so the unit tests check it without a screen.
enum NearMeListOptions {
    /// The longest filter: a short single line.
    static let filterMaximumLength = 40

    /// The filter as it may be kept: at most `filterMaximumLength` characters.
    static func clipped(_ text: String) -> String {
        String(text.prefix(filterMaximumLength))
    }

    /// Whether the row's name or town contains the filter, both folded the same way (case, diacritics, white space).
    /// An empty filter matches every row.
    static func matches(_ entry: NearbyRoasterEntry, query: String) -> Bool {
        let needle = NearbyRules.normalizedName(query)
        guard !needle.isEmpty else {
            return true
        }
        let fields = [entry.name, entry.city ?? ""].map(NearbyRules.normalizedName)
        return fields.contains { $0.contains(needle) }
    }

    /// The rows of a strip that the filter keeps, in the chosen order: nearest first for distance, A to Z for name.
    static func arrange(_ entries: [NearbyRoasterEntry], sort: NearMeSort, query: String) -> [NearbyRoasterEntry] {
        let kept = entries.filter { matches($0, query: query) }
        switch sort {
        case .distance:
            return kept.sorted(by: NearbyRoasterEntry.isBefore)
        case .name:
            return kept.sorted(by: byName)
        }
    }

    /// The CoffeeDB rows without a distance, filtered the same way (their order is A to Z already).
    static func filter(_ rows: [NearMeRow], query: String) -> [NearMeRow] {
        rows.filter { matches(.catalogue($0), query: query) }
    }

    /// Name, then distance, then id.
    static func byName(_ left: NearbyRoasterEntry, _ right: NearbyRoasterEntry) -> Bool {
        let leftName = NearbyRules.normalizedName(left.name)
        let rightName = NearbyRules.normalizedName(right.name)
        if leftName != rightName {
            return leftName < rightName
        }
        if left.distanceMeters != right.distanceMeters {
            return left.distanceMeters < right.distanceMeters
        }
        return left.id < right.id
    }
}
