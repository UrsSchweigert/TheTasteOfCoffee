import Foundation
import OSLog

// The taste reference: what graders scored specialty coffees like the bag, and the typical
// tendency of its roast (M2-T92, ADR 0050).
//
// The data is `contracts/reference/taste.v1.json`, bundled as a resource like the reference
// recipes (ADR 0034): ids and numbers only, never ratings, never counted as raters, never read
// from or sent to the network. Decoding is defensive: a resource that is missing, is not JSON,
// is of another kind or format version, or was made for a newer vocabulary than this build
// bundles gives no reference (`TasteReferenceSet.load` logs one fixed message and returns an
// empty set), and a single entry with an unknown id (an unknown criterion id drops its whole group) or a broken number is left out on its own.
//
// The lookup is pure: `TasteReferenceSet.match(for:)` takes the bag's species, origin, process
// and roast level (each optional) and returns the most specific published group by the fallback
// order of ADR 0050, the roast tendencies for acidity and bitterness, and the roast scale.

/// The bag's attributes the lookup reads.
struct TasteReferenceQuery: Equatable, Sendable {
    var species: Vocabulary.Species?
    var origin: Vocabulary.Origin?
    var process: Vocabulary.Process?
    var roastLevel: Vocabulary.RoastLevel?

    init(
        species: Vocabulary.Species? = nil,
        origin: Vocabulary.Origin? = nil,
        process: Vocabulary.Process? = nil,
        roastLevel: Vocabulary.RoastLevel? = nil
    ) {
        self.species = species
        self.origin = origin
        self.process = process
        self.roastLevel = roastLevel
    }

    /// The picked or looked-up attributes of a bean being confirmed.
    init(attributes: API.BeanAttributes) {
        self.init(
            species: attributes.species,
            origin: attributes.origin,
            process: attributes.process,
            roastLevel: attributes.roastLevel
        )
    }

    /// The attribute rows of a stored bean (the operator's value wins over a picked one).
    init(rows: [BeanAttributeRow]) {
        func value(_ field: BeanAttributeField) -> String? {
            rows.first { row in row.field == field }?.valueID
        }
        self.init(
            species: value(.species).flatMap { id in Vocabulary.Species(rawValue: id) },
            origin: value(.origin).flatMap { id in Vocabulary.Origin(rawValue: id) },
            process: value(.process).flatMap { id in Vocabulary.Process(rawValue: id) },
            roastLevel: value(.roastLevel).flatMap { id in Vocabulary.RoastLevel(rawValue: id) }
        )
    }
}

/// How specific a published group is, most specific first (the fallback order of ADR 0050).
enum TasteReferenceLevel: String, CaseIterable, Sendable {
    case speciesOriginProcess = "species_origin_process"
    case speciesOrigin = "species_origin"
    case speciesProcess = "species_process"
    case species = "species"
}

/// One published group: how many coffees it rests on and the p10, median and p90 of each
/// criterion that has a range (never sweetness).
struct TasteReferenceGroup: Equatable, Sendable {
    let level: TasteReferenceLevel
    let species: Vocabulary.Species
    let origin: Vocabulary.Origin?
    let process: Vocabulary.Process?
    let n: Int
    let ranges: [Vocabulary.Criterion: ReferenceSpread]
}

/// The typical level of an intensity dimension for a roast, and the adjacent second level when
/// the tendency spans two.
struct TasteTendency: Equatable, Sendable {
    let level: Vocabulary.IntensityLevel
    let also: Vocabulary.IntensityLevel?

    /// The level or levels it spans, lowest first.
    var levels: [Vocabulary.IntensityLevel] {
        guard let also else {
            return [level]
        }
        return [level, also].sorted { left, right in index(of: left) < index(of: right) }
    }

    func spans(_ other: Vocabulary.IntensityLevel) -> Bool {
        level == other || also == other
    }

    private func index(of item: Vocabulary.IntensityLevel) -> Int {
        Vocabulary.IntensityLevel.allCases.firstIndex(of: item) ?? 0
    }
}

/// One tendency row of the card.
struct TasteTendencyRow: Identifiable, Equatable, Sendable {
    let dimension: Vocabulary.IntensityDimension
    let tendency: TasteTendency

    var id: String { dimension.rawValue }
}

/// One step of the roast scale: the level and its swatch colour as 0 to 1 components.
struct TasteRoastScaleLevel: Equatable, Sendable {
    let level: Vocabulary.RoastLevel
    let red: Double
    let green: Double
    let blue: Double
}

/// What the lookup found for a bag.
struct TasteReferenceMatch: Equatable, Sendable {
    /// The most specific published group; its `level` says which attributes matched.
    let group: TasteReferenceGroup
    let roastLevel: Vocabulary.RoastLevel?
    /// The five steps in order. Shown only with a known roast level.
    let roastScale: [TasteRoastScaleLevel]
    /// Acidity and bitterness for the roast (with the species override), empty without a roast
    /// level. A tendency flagged `roast_independent` (body) is not in it.
    let tendencies: [Vocabulary.IntensityDimension: TasteTendency]
    /// True when the bag has no species and the arabica reference is shown instead (most coffee is arabica,
    /// M2-T97). The card says so in words; it goes away once a species is set.
    let assumedArabica: Bool
    /// The `vocabulary_version` of the reference file: the scale its numbers are on (M2-T138).
    var referenceVersion: Int = Vocabulary.version

    /// The scale bar is drawn only when the bag's roast level is known and on the scale.
    var showsRoastScale: Bool {
        guard let roastLevel else {
            return false
        }
        return roastScale.contains { step in step.level == roastLevel }
    }

    /// The tendency rows in vocabulary order.
    var tendencyRows: [TasteTendencyRow] {
        Vocabulary.IntensityDimension.allCases.compactMap { dimension in
            tendencies[dimension].map { tendency in TasteTendencyRow(dimension: dimension, tendency: tendency) }
        }
    }

    /// The reference range of one criterion, nil for sweetness and any criterion without one. Converted from the
    /// file's `vocabulary_version` to the shown scale by the one conversion (`RatingScale.convert`, M2-T138): a median
    /// of 7.6 shows 3.8 on a scale of 1 to 5. The file is not changed; the numbers stay cupping scores.
    func range(for criterion: Vocabulary.Criterion) -> ReferenceSpread? {
        group.ranges[criterion].flatMap { spread in spread.converted(from: referenceVersion, to: RatingScale.shownVersion) }
    }

    /// Robusta has one species-level group (28 coffees): it is named the standard robusta
    /// reference, never an origin or process match.
    var isStandardRobusta: Bool {
        group.species == .robusta && !assumedArabica
    }
}

/// Why the bundled file could not be used. Developer diagnostics only, never shown.
enum TasteReferenceError: Error, Equatable, Sendable {
    case missingResource
    case unreadable
    case invalidJSON
    /// Not a taste reference of format version 1.
    case unsupportedFormat
    /// Made for a newer vocabulary than this build bundles: it needs a newer build.
    case newerVocabulary
}

/// The decoded file.
struct TasteReferenceSet: Equatable, Sendable {
    static let formatVersion = 1
    static let kind = "reference_taste"
    /// The name of the bundled file, without `.json`.
    static let resourceName = "taste.v1"

    let groups: [TasteReferenceGroup]
    private let byRoast: [Vocabulary.RoastLevel: [Vocabulary.IntensityDimension: TasteTendency]]
    private let speciesOverrides: [Vocabulary.Species: [Vocabulary.IntensityDimension: TasteTendency]]
    let roastScale: [TasteRoastScaleLevel]
    /// How many entries of the file were left out because an id or a number was not usable.
    let skippedEntries: Int
    /// The file's `vocabulary_version`: the scale of its numbers (M2-T138).
    var vocabularyVersion: Int = Vocabulary.version

    static let empty = TasteReferenceSet(groups: [], byRoast: [:], speciesOverrides: [:], roastScale: [], skippedEntries: 0)

    var isEmpty: Bool { groups.isEmpty }

    // MARK: - The lookup

    /// The reference for a bag: the first published group in the fallback order (species,
    /// origin, process), (species, origin), (species, process), (species); nil when no group is
    /// published for the species. A bag with no species or the species `unknown` gets the arabica reference, marked
    /// `assumedArabica` (M2-T97). An origin or process without a group falls back to a less
    /// specific one, and `group.level` says which matched.
    func match(for query: TasteReferenceQuery) -> TasteReferenceMatch? {
        // No species, or `unknown`, is not a species: the arabica reference is assumed.
        let assumed = query.species == nil || query.species == .unknown
        let species = assumed ? Vocabulary.Species.arabica : (query.species ?? .arabica)
        guard let group = bestGroup(species: species, origin: query.origin, process: query.process) else {
            return nil
        }
        var tendencies: [Vocabulary.IntensityDimension: TasteTendency] = [:]
        if let roast = query.roastLevel {
            tendencies = byRoast[roast] ?? [:]
            for (dimension, tendency) in speciesOverrides[species] ?? [:] {
                tendencies[dimension] = tendency
            }
        }
        return TasteReferenceMatch(
            group: group,
            roastLevel: query.roastLevel,
            roastScale: roastScale,
            tendencies: tendencies,
            assumedArabica: assumed,
            referenceVersion: vocabularyVersion
        )
    }

    /// The species of a bag that has one but no published group (other, unknown, blend, liberica, excelsa),
    /// so the screen can say that no reference exists for it (M2-T97). Nil with no species, with a species
    /// that has a group, and with an empty set (a file that could not be used says nothing).
    func unavailableSpecies(for query: TasteReferenceQuery) -> Vocabulary.Species? {
        guard !groups.isEmpty, let species = query.species, species != .unknown else {
            return nil
        }
        return groups.contains { group in group.species == species } ? nil : species
    }

    private func bestGroup(species: Vocabulary.Species, origin: Vocabulary.Origin?, process: Vocabulary.Process?) -> TasteReferenceGroup? {
        var wanted: [(TasteReferenceLevel, Vocabulary.Origin?, Vocabulary.Process?)] = []
        if let origin, let process {
            wanted.append((.speciesOriginProcess, origin, process))
        }
        if let origin {
            wanted.append((.speciesOrigin, origin, nil))
        }
        if let process {
            wanted.append((.speciesProcess, nil, process))
        }
        wanted.append((.species, nil, nil))
        for (level, wantedOrigin, wantedProcess) in wanted {
            if let found = groups.first(where: { group in
                group.level == level && group.species == species && group.origin == wantedOrigin && group.process == wantedProcess
            }) {
                return found
            }
        }
        return nil
    }

    // MARK: - Loading

    /// The set bundled with the app, read once.
    static let bundled = load(from: .main)

    /// The set in `bundle`, or an empty one when it cannot be used. Logs one fixed message.
    static func load(from bundle: Bundle) -> TasteReferenceSet {
        do {
            return try decode(try resource(in: bundle))
        } catch {
            Logger(subsystem: "Cupmark", category: "TasteReference").error("The bundled taste reference could not be used; no reference is shown.")
            return .empty
        }
    }

    private static func resource(in bundle: Bundle) throws -> Data {
        guard let url = bundle.url(forResource: resourceName, withExtension: "json") else {
            throw TasteReferenceError.missingResource
        }
        do {
            return try Data(contentsOf: url)
        } catch {
            throw TasteReferenceError.unreadable
        }
    }

    /// Decodes `data`. Throws for a file that cannot be used as a whole; an entry with an
    /// unknown id (an unknown criterion id drops its whole group) or a broken number is left out and does not fail the set.
    static func decode(_ data: Data) throws -> TasteReferenceSet {
        let file: File
        do {
            file = try JSONDecoder().decode(File.self, from: data)
        } catch {
            throw TasteReferenceError.invalidJSON
        }
        guard file.kind == kind, file.formatVersion == formatVersion else {
            throw TasteReferenceError.unsupportedFormat
        }
        guard file.vocabularyVersion <= Vocabulary.version else {
            throw TasteReferenceError.newerVocabulary
        }
        var skipped = 0

        var groups: [TasteReferenceGroup] = []
        for entry in file.groups {
            guard let group = entry.value.flatMap(RawGroup.group(_:)) else {
                skipped += 1
                continue
            }
            let duplicate = groups.contains { known in
                known.level == group.level && known.species == group.species && known.origin == group.origin && known.process == group.process
            }
            if duplicate {
                skipped += 1
            } else {
                groups.append(group)
            }
        }

        var byRoast: [Vocabulary.RoastLevel: [Vocabulary.IntensityDimension: TasteTendency]] = [:]
        for (roastID, dimensions) in file.roastTendencies?.value?.byRoast ?? [:] {
            guard let roast = Vocabulary.RoastLevel(rawValue: roastID) else {
                skipped += 1
                continue
            }
            byRoast[roast] = tendencies(dimensions, skipped: &skipped)
        }
        var overrides: [Vocabulary.Species: [Vocabulary.IntensityDimension: TasteTendency]] = [:]
        for (speciesID, dimensions) in file.roastTendencies?.value?.speciesOverrides ?? [:] {
            guard let species = Vocabulary.Species(rawValue: speciesID) else {
                skipped += 1
                continue
            }
            overrides[species] = tendencies(dimensions, skipped: &skipped)
        }

        var scale: [TasteRoastScaleLevel] = []
        for entry in file.roastScale?.value?.levels ?? [] {
            if let step = entry.value.flatMap(RawScaleLevel.step(_:)), !scale.contains(where: { known in known.level == step.level }) {
                scale.append(step)
            } else {
                skipped += 1
            }
        }
        return TasteReferenceSet(
            groups: groups, byRoast: byRoast, speciesOverrides: overrides, roastScale: scale, skippedEntries: skipped,
            vocabularyVersion: file.vocabularyVersion
        )
    }

    /// The tendencies of one roast or species: an entry flagged `roast_independent` is not a
    /// tendency (it is not counted as skipped); an unknown id or an invalid span is skipped.
    private static func tendencies(
        _ entries: [String: Lossy<RawTendency>],
        skipped: inout Int
    ) -> [Vocabulary.IntensityDimension: TasteTendency] {
        var result: [Vocabulary.IntensityDimension: TasteTendency] = [:]
        for (dimensionID, entry) in entries {
            guard let raw = entry.value, let dimension = Vocabulary.IntensityDimension(rawValue: dimensionID) else {
                skipped += 1
                continue
            }
            if raw.roastIndependent == true {
                continue
            }
            if let tendency = raw.tendency {
                result[dimension] = tendency
            } else {
                skipped += 1
            }
        }
        return result
    }

    // MARK: - The file

    /// Decodes a value or, when it does not fit, nothing, without failing the container
    /// around it.
    private struct Lossy<Value: Decodable>: Decodable {
        let value: Value?

        init(from decoder: Decoder) throws {
            value = try? Value(from: decoder)
        }
    }

    private struct File: Decodable {
        let kind: String
        let formatVersion: Int
        let vocabularyVersion: Int
        let groups: [Lossy<RawGroup>]
        let roastTendencies: Lossy<RawTendencies>?
        let roastScale: Lossy<RawScale>?

        enum CodingKeys: String, CodingKey {
            case kind
            case formatVersion = "format_version"
            case vocabularyVersion = "vocabulary_version"
            case groups
            case roastTendencies = "roast_tendencies"
            case roastScale = "roast_scale"
        }
    }

    private struct RawSpread: Decodable {
        let p10: Double
        let median: Double
        let p90: Double

        /// The spread if it lies on the 0 to 10 scale of the cupper and is ordered.
        var spread: ReferenceSpread? {
            let values = [p10, median, p90]
            guard values.allSatisfy({ value in value.isFinite && value >= 0 && value <= 10 }), p10 <= median, median <= p90 else {
                return nil
            }
            return ReferenceSpread(p10: p10, median: median, p90: p90)
        }
    }

    private struct RawGroup: Decodable {
        let level: String
        let species: String
        let origin: String?
        let process: String?
        let n: Int
        let criteria: [String: Lossy<RawSpread>]

        /// The group if every id is in the bundled vocabulary, the attributes fit the level,
        /// n is positive and every range is usable; else nil. Sweetness is never a range.
        static func group(_ raw: RawGroup) -> TasteReferenceGroup? {
            guard let level = TasteReferenceLevel(rawValue: raw.level),
                  let species = Vocabulary.Species(rawValue: raw.species), raw.n >= 1 else {
                return nil
            }
            var origin: Vocabulary.Origin?
            if let id = raw.origin {
                guard let known = Vocabulary.Origin(rawValue: id) else {
                    return nil
                }
                origin = known
            }
            var process: Vocabulary.Process?
            if let id = raw.process {
                guard let known = Vocabulary.Process(rawValue: id) else {
                    return nil
                }
                process = known
            }
            let hasOrigin = origin != nil
            let hasProcess = process != nil
            switch level {
            case .speciesOriginProcess where !(hasOrigin && hasProcess): return nil
            case .speciesOrigin where !(hasOrigin && !hasProcess): return nil
            case .speciesProcess where !(!hasOrigin && hasProcess): return nil
            case .species where hasOrigin || hasProcess: return nil
            default: break
            }
            var ranges: [Vocabulary.Criterion: ReferenceSpread] = [:]
            for (id, entry) in raw.criteria {
                guard let criterion = Vocabulary.Criterion(rawValue: id), let spread = entry.value?.spread else {
                    return nil
                }
                if criterion != .sweetness {
                    ranges[criterion] = spread
                }
            }
            guard !ranges.isEmpty else {
                return nil
            }
            return TasteReferenceGroup(level: level, species: species, origin: origin, process: process, n: raw.n, ranges: ranges)
        }
    }

    private struct RawTendency: Decodable {
        let level: String
        let also: String?
        let roastIndependent: Bool?

        enum CodingKeys: String, CodingKey {
            case level
            case also
            case roastIndependent = "roast_independent"
        }

        /// The tendency if its levels are in the vocabulary and a second level is the
        /// adjacent one; else nil.
        var tendency: TasteTendency? {
            guard let first = Vocabulary.IntensityLevel(rawValue: level) else {
                return nil
            }
            guard let alsoID = also else {
                return TasteTendency(level: first, also: nil)
            }
            let all = Vocabulary.IntensityLevel.allCases
            guard let second = Vocabulary.IntensityLevel(rawValue: alsoID),
                  let firstIndex = all.firstIndex(of: first), let secondIndex = all.firstIndex(of: second),
                  abs(firstIndex - secondIndex) == 1 else {
                return nil
            }
            return TasteTendency(level: first, also: second)
        }
    }

    private struct RawTendencies: Decodable {
        let byRoast: [String: [String: Lossy<RawTendency>]]?
        let speciesOverrides: [String: [String: Lossy<RawTendency>]]?

        enum CodingKeys: String, CodingKey {
            case byRoast = "by_roast"
            case speciesOverrides = "species_overrides"
        }
    }

    private struct RawScaleLevel: Decodable {
        let id: String
        let swatch: String

        /// The step if the id is a roast level and the swatch is `#RRGGBB`; else nil.
        static func step(_ raw: RawScaleLevel) -> TasteRoastScaleLevel? {
            guard let level = Vocabulary.RoastLevel(rawValue: raw.id), raw.swatch.hasPrefix("#") else {
                return nil
            }
            let digits = String(raw.swatch.dropFirst())
            guard digits.count == 6, digits.allSatisfy({ character in character.isHexDigit }),
                  let number = UInt32(digits, radix: 16) else {
                return nil
            }
            return TasteRoastScaleLevel(
                level: level,
                red: Double((number >> 16) & 0xFF) / 255,
                green: Double((number >> 8) & 0xFF) / 255,
                blue: Double(number & 0xFF) / 255
            )
        }
    }

    private struct RawScale: Decodable {
        let levels: [Lossy<RawScaleLevel>]
    }
}
