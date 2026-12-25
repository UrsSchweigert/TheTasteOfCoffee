import Foundation
import SwiftData

// Typed access to the stored models and conversion to and from the generated API types.
// Reading is lenient (an unknown id reads as nil); converting to an API value is strict
// (an unknown id throws `LocalStoreError.unknownVocabularyID`), so nothing unknown is sent.

// MARK: - Sync state

/// What every synced model has: a local id, its vocabulary version, its sync state and,
/// its sync issue and the resource its outbox operations name.
protocol SyncTracked: AnyObject {
    var localID: UUID { get }
    var vocabularyVersion: Int { get set }
    var syncStateRaw: String { get set }
    var syncIssueRaw: String? { get set }
    /// The API resource of this model (`Store/Outbox.swift`).
    static var outboxResource: OutboxResource { get }
}

extension SyncTracked {
    /// The sync state. A raw value that is not a `SyncState` (it is never written) reads as
    /// `pendingUpdate`, so the item is sent again rather than lost.
    var syncState: SyncState {
        get { SyncState(rawValue: syncStateRaw) ?? .pendingUpdate }
        set { syncStateRaw = newValue.rawValue }
    }

    /// What went wrong when the item was last sent, nil when nothing did. A raw
    /// value that is not a `SyncIssue` reads as `rejected`.
    var syncIssue: SyncIssue? {
        get { syncIssueRaw.map { raw in SyncIssue(rawValue: raw) ?? .rejected } }
        set { syncIssueRaw = newValue?.rawValue }
    }
}

extension StoredBean: SyncTracked {}
extension StoredShelfEntry: SyncTracked {}
extension StoredBrew: SyncTracked {}
extension StoredRecipe: SyncTracked {}
extension StoredProfile: SyncTracked {}

/// The models `AccountStore.markDeleted(_:)` accepts. The profile is not one of them.
protocol LocalDeletable: SyncTracked {}

extension StoredBean: LocalDeletable {}
extension StoredShelfEntry: LocalDeletable {}
extension StoredBrew: LocalDeletable {}
extension StoredRecipe: LocalDeletable {}

// MARK: - Beans

/// The five bean attributes as contract ids, one group of `StoredBean`, and the bag's own
/// override of them (`StoredShelfEntry.attributeOverrideIDs`, ADR 0052). Codable for
/// the entry's stored override only; the bean keeps its groups in columns.
struct BeanAttributeIDs: Codable, Equatable, Sendable {
    var process: String?
    var roastLevel: String?
    var origin: String?
    var species: String?
    var variety: String?

    init(process: String? = nil, roastLevel: String? = nil, origin: String? = nil, species: String? = nil, variety: String? = nil) {
        self.process = process
        self.roastLevel = roastLevel
        self.origin = origin
        self.species = species
        self.variety = variety
    }

    init(_ attributes: API.BeanAttributes) {
        self.init(
            process: attributes.process?.rawValue,
            roastLevel: attributes.roastLevel?.rawValue,
            origin: attributes.origin?.rawValue,
            species: attributes.species?.rawValue,
            variety: attributes.variety?.rawValue
        )
    }

    /// True when no attribute is set.
    var isEmpty: Bool {
        process == nil && roastLevel == nil && origin == nil && species == nil && variety == nil
    }

    /// True when an id is set that the bundled vocabulary does not know (picked with a newer
    /// version on another device). Such an id is kept, never sent (`apiAttributes()` throws).
    var hasUnknownIDs: Bool {
        (try? apiAttributes()) == nil
    }

    /// Whether `field` holds an id the bundled vocabulary does not know (picked with a newer version on another
    /// device). Its picker shows "Not set" for it; only another pick or "Use the bean's value" replaces it.
    func holdsUnknownID(of field: BeanAttributeField) -> Bool {
        guard id(of: field) != nil else {
            return false
        }
        let known = self.known
        switch field {
        case .origin: return known.origin == nil
        case .species: return known.species == nil
        case .variety: return known.variety == nil
        case .process: return known.process == nil
        case .roastLevel: return known.roastLevel == nil
        }
    }

    /// The id of `field`, nil when it is not set.
    func id(of field: BeanAttributeField) -> String? {
        switch field {
        case .origin: origin
        case .species: species
        case .variety: variety
        case .process: process
        case .roastLevel: roastLevel
        }
    }

    /// Sets (or clears, for nil) the id of `field`.
    mutating func setID(_ id: String?, for field: BeanAttributeField) {
        switch field {
        case .origin: origin = id
        case .species: species = id
        case .variety: variety = id
        case .process: process = id
        case .roastLevel: roastLevel = id
        }
    }

    /// The values the bundled vocabulary knows; unknown ids are nil.
    var known: API.BeanAttributes {
        API.BeanAttributes(
            process: StoredVocabulary.decode(process),
            roastLevel: StoredVocabulary.decode(roastLevel),
            origin: StoredVocabulary.decode(origin),
            species: StoredVocabulary.decode(species),
            variety: StoredVocabulary.decode(variety)
        )
    }

    /// All values, or `unknownVocabularyID` for the first id the vocabulary does not know.
    func apiAttributes() throws -> API.BeanAttributes {
        API.BeanAttributes(
            process: try StoredVocabulary.require(process),
            roastLevel: try StoredVocabulary.require(roastLevel),
            origin: try StoredVocabulary.require(origin),
            species: try StoredVocabulary.require(species),
            variety: try StoredVocabulary.require(variety)
        )
    }

    /// The bag's override as `ShelfEntryInput.attribute_overrides` (ADR 0052): nil when no
    /// attribute is set, so an entry without an override sends none (absent means none), and
    /// `unknownVocabularyID` for an id the vocabulary does not know, so nothing unknown is sent.
    func apiOverride() throws -> API.BeanAttributes? {
        guard !isEmpty else {
            return nil
        }
        return try apiAttributes()
    }

    /// The bag's override as the server sent it; absent (or an empty object) is no override.
    init(override: API.BeanAttributes?) {
        if let override {
            self.init(override)
        } else {
            self.init()
        }
    }
}

extension StoredBean {
    /// A bean read from the server.
    convenience init(_ bean: API.Bean) {
        self.init(serverID: bean.beanId, vocabularyVersion: bean.vocabularyVersion, barcode: bean.barcode)
        apply(bean)
    }

    /// A bean picked from lists (or confirmed from Open Food Facts) on the device. A body with
    /// `catalogue_coffee_id` (the pick flow) keeps that id; `catalogueCoffee` gives the
    /// coffee's name and credit link, as the pick flow read them, for the screens until the server
    /// answers. A catalogue coffee other than the body's is ignored.
    convenience init(_ create: API.BeanCreate, catalogueCoffee: API.BeanCatalogueCoffee? = nil) {
        self.init(vocabularyVersion: create.vocabularyVersion, barcode: create.barcode)
        openFoodFactsConfirmed = create.openFoodFactsConfirmed ?? false
        pickedAttributeIDs = BeanAttributeIDs(create.attributes)
        if let coffeeID = create.catalogueCoffeeId {
            if let catalogueCoffee, catalogueCoffee.catalogueCoffeeId == coffeeID {
                self.catalogueCoffee = catalogueCoffee
            } else {
                catalogueCoffeeID = coffeeID
            }
        }
    }

    /// Takes every value of the server's bean, including its id.
    func apply(_ bean: API.Bean) {
        serverID = bean.beanId
        vocabularyVersion = bean.vocabularyVersion
        barcode = bean.barcode
        verified = bean.verified
        openFoodFactsMatch = bean.openFoodFactsMatch
        hasOpenFoodFactsProduct = bean.openFoodFacts != nil
        openFoodFactsName = bean.openFoodFacts?.name
        openFoodFactsBrand = bean.openFoodFacts?.brand
        openFoodFactsImageID = bean.openFoodFacts?.imageId
        pickedAttributeIDs = BeanAttributeIDs(bean.pickedAttributes)
        operatorAttributeIDs = BeanAttributeIDs(bean.operatorAttributes)
        // `roaster` is not stored: it is held for the session only (`CatalogueSession`).
        catalogueCoffee = bean.catalogueCoffee
        curated = bean.curated
    }

    /// The published curated entry of the bean (`curated`, version 19, ADR 0069), nil for a bean without one. Admin
    /// text shown as plain text only, never sent back: no request body is built from it (`apiCreate()` leaves it out).
    /// A stored group that misses a required part reads as nil. Setting nil clears all five columns.
    var curated: API.BeanCurated? {
        get {
            guard let curatedName, let curatedMakerID, let curatedMaker, let curatedRevision else {
                return nil
            }
            return API.BeanCurated(
                name: curatedName,
                makerId: curatedMakerID,
                maker: curatedMaker,
                imageId: curatedImageID,
                revision: curatedRevision
            )
        }
        set {
            curatedName = newValue?.name
            curatedMakerID = newValue?.makerId
            curatedMaker = newValue?.maker
            curatedImageID = newValue?.imageId
            curatedRevision = newValue?.revision
        }
    }

    /// The catalogue coffee the bean was created from (`catalogue_coffee`, version 10,
    /// ADR 0067 point 3), nil for every other bean. A bean made on the device from a picked coffee
    /// that has only the id (no name or link was given) reads as nil here; `catalogueCoffeeID`
    /// still says what its create sends. Setting nil clears all three columns.
    var catalogueCoffee: API.BeanCatalogueCoffee? {
        get {
            guard let catalogueCoffeeID, let catalogueCoffeeName, let catalogueCoffeeURL else {
                return nil
            }
            return API.BeanCatalogueCoffee(catalogueCoffeeId: catalogueCoffeeID, name: catalogueCoffeeName, coffeedbUrl: catalogueCoffeeURL)
        }
        set {
            catalogueCoffeeID = newValue?.catalogueCoffeeId
            catalogueCoffeeName = newValue?.name
            catalogueCoffeeURL = newValue?.coffeedbUrl
        }
    }

    /// Whether the bean was (or is to be) created from a catalogue coffee of the pick flow.
    var isFromCatalogueCoffee: Bool {
        catalogueCoffeeID != nil
    }

    var pickedAttributeIDs: BeanAttributeIDs {
        get {
            BeanAttributeIDs(
                process: pickedProcessID,
                roastLevel: pickedRoastLevelID,
                origin: pickedOriginID,
                species: pickedSpeciesID,
                variety: pickedVarietyID
            )
        }
        set {
            pickedProcessID = newValue.process
            pickedRoastLevelID = newValue.roastLevel
            pickedOriginID = newValue.origin
            pickedSpeciesID = newValue.species
            pickedVarietyID = newValue.variety
        }
    }

    var operatorAttributeIDs: BeanAttributeIDs {
        get {
            BeanAttributeIDs(
                process: operatorProcessID,
                roastLevel: operatorRoastLevelID,
                origin: operatorOriginID,
                species: operatorSpeciesID,
                variety: operatorVarietyID
            )
        }
        set {
            operatorProcessID = newValue.process
            operatorRoastLevelID = newValue.roastLevel
            operatorOriginID = newValue.origin
            operatorSpeciesID = newValue.species
            operatorVarietyID = newValue.variety
        }
    }

    /// `picked_attributes` as far as the bundled vocabulary knows them.
    var pickedAttributes: API.BeanAttributes { pickedAttributeIDs.known }

    /// `operator_attributes` as far as the bundled vocabulary knows them.
    var operatorAttributes: API.BeanAttributes { operatorAttributeIDs.known }

    /// The `Bean` the server sent, rebuilt. Throws without a server id or for an unknown id.
    func apiBean() throws -> API.Bean {
        guard let serverID else {
            throw LocalStoreError.missingServerID
        }
        return API.Bean(
            beanId: serverID,
            vocabularyVersion: vocabularyVersion,
            verified: verified,
            barcode: barcode,
            openFoodFactsMatch: openFoodFactsMatch,
            openFoodFacts: hasOpenFoodFactsProduct
                ? API.OpenFoodFactsProduct(name: openFoodFactsName, brand: openFoodFactsBrand, imageId: openFoodFactsImageID)
                : nil,
            pickedAttributes: try pickedAttributeIDs.apiAttributes(),
            operatorAttributes: try operatorAttributeIDs.apiAttributes(),
            catalogueCoffee: catalogueCoffee,
            curated: curated
        )
    }

    /// The `POST /beans` body for a bean made on the device. No Open Food Facts text is in it
    /// (ADR 0005), and no CoffeeDB text: a bean from a picked coffee sends only the coffee's id
    /// (`catalogue_coffee_id`), and never with a barcode or an Open Food Facts
    /// confirmation, which the contract does not allow with it (such a bean is never made with
    /// either; should one be, they are left out rather than refused by the server).
    func apiCreate() throws -> API.BeanCreate {
        let attributes = try pickedAttributeIDs.apiAttributes()
        if let catalogueCoffeeID {
            return API.BeanCreate(vocabularyVersion: vocabularyVersion, attributes: attributes, catalogueCoffeeId: catalogueCoffeeID)
        }
        return API.BeanCreate(
            vocabularyVersion: vocabularyVersion,
            barcode: barcode,
            openFoodFactsConfirmed: openFoodFactsConfirmed ? true : nil,
            attributes: attributes
        )
    }
}

// MARK: - Shelf entries

extension StoredShelfEntry {
    /// An entry with the values of `input`. The caller links the bean (`AccountStore`).
    convenience init(_ input: API.ShelfEntryInput, serverID: String? = nil) {
        self.init(serverID: serverID, vocabularyVersion: input.vocabularyVersion, purchaseDate: input.purchaseDate)
        apply(input)
    }

    /// Takes every value of `input` but `bean_id`: the caller links the matching bean. An absent
    /// `finished` is false (ADR 0038); an absent `position` is none (ADR 0041), taken as it is, so
    /// a duplicate or a gap from another device is left to the reading order to repair.
    ///
    /// The day the bag was finished (`finished_date`, ADR 0086 point 3, ADR 0025 note of 2026-12-18): a finished bag
    /// takes the server's day when the server has one (finished on another device, or this device's own word coming
    /// back); a finished bag the server holds without a day (written by an older build, or finished before the day was
    /// kept) keeps the day this device has, if any, and nothing is made up; a bag the server holds on the shelf has none.
    func apply(_ input: API.ShelfEntryInput) {
        vocabularyVersion = input.vocabularyVersion
        purchaseDateRaw = input.purchaseDate.description
        roastDateRaw = input.roastDate?.description
        bagSizeID = input.bagSize?.rawValue
        priceBandID = input.priceBand?.rawValue
        finished = input.isFinished
        if !input.isFinished {
            finishedDateRaw = nil
        } else if let serverDay = input.finishedDate {
            finishedDateRaw = serverDay.description
        }
        position = input.position
        attributeOverrideIDs = BeanAttributeIDs(override: input.attributeOverrides)
    }

    /// The bag's own bean characteristics (`attribute_overrides`, version 7, ADR 0052):
    /// an attribute set here replaces the bean's value for this bag only. Empty when the bag has
    /// none. Stored as JSON in `attributeOverridesData`; an empty override is stored as nil, and
    /// stored bytes that do not decode read as empty (never a crash).
    var attributeOverrideIDs: BeanAttributeIDs {
        get {
            guard let attributeOverridesData else {
                return BeanAttributeIDs()
            }
            return (try? JSONDecoder().decode(BeanAttributeIDs.self, from: attributeOverridesData)) ?? BeanAttributeIDs()
        }
        set {
            guard !newValue.isEmpty else {
                attributeOverridesData = nil
                return
            }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            // A struct of optional strings always encodes; should it ever not, the stored value
            // is left as it was rather than cleared.
            if let encoded = try? encoder.encode(newValue) {
                attributeOverridesData = encoded
            }
        }
    }

    var purchaseDate: API.CalendarDate? { API.CalendarDate(purchaseDateRaw) }

    var roastDate: API.CalendarDate? {
        get { roastDateRaw.flatMap { raw in API.CalendarDate(raw) } }
        set { roastDateRaw = newValue?.description }
    }

    /// The day the bag was switched to finished (ADR 0086 point 3), nil while it has none. Written by `markFinished`
    /// on this device and by `apply` with the server's day.
    var finishedDate: API.CalendarDate? {
        finishedDateRaw.flatMap { raw in API.CalendarDate(raw) }
    }

    /// Sets `finished`. A change to finished records the day `now` falls on in `calendar`'s time zone (the person's own
    /// calendar day); a change back to the shelf clears it. When the value does not change, the recorded day stays as
    /// it is, so an edit of another value of the bag never moves or clears it.
    func markFinished(_ isFinished: Bool, now: Date = Date(), calendar: Calendar = .current) {
        guard finished != isFinished else {
            return
        }
        finished = isFinished
        finishedDateRaw = isFinished ? ShelfDates.day(of: now, calendar: calendar)?.description : nil
    }

    var bagSize: Vocabulary.BagSize? {
        get { StoredVocabulary.decode(bagSizeID) }
        set { bagSizeID = newValue?.rawValue }
    }

    var priceBand: Vocabulary.PriceBand? {
        get { StoredVocabulary.decode(priceBandID) }
        set { priceBandID = newValue?.rawValue }
    }

    /// The brews not removed on the device, newest first.
    var liveBrewsNewestFirst: [StoredBrew] {
        brews
            .filter { brew in brew.syncState != .pendingDelete }
            .sorted { lhs, rhs in lhs.brewedAtMilliseconds > rhs.brewedAtMilliseconds }
    }

    /// `day` when the server takes it: not later than the UTC day after `now`, as the server checks.
    private static func dayTheServerTakes(_ day: API.CalendarDate, now: Date) -> API.CalendarDate? {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC") ?? .gmt
        guard let latest = ShelfDates.day(of: now.addingTimeInterval(86_400), calendar: utc) else {
            return day
        }
        return day.description <= latest.description ? day : nil
    }

    /// The `POST /shelf` or `PUT /shelf/{id}` body. Throws while the bean has no server id.
    /// `finished` is always in it, `true` or `false`: a PUT replaces the whole entry,
    /// so an omitted value would clear the flag on the server. `position` is the entry's current
    /// one (ADR 0041) for the same reason; an entry without one sends none. So is
    /// `attribute_overrides` (ADR 0052): every PUT carries the entry's current override,
    /// also one that only changes `finished` or `position`, since a PUT without it clears it on the
    /// server; an entry without an override sends none. So is `finished_date` (ADR 0086 point 3): the day the bag was
    /// finished, sent only while `finished` is true (the server answers 400 for a day on a bag on the shelf); a
    /// finished bag without a day (finished before the day was kept) sends none, and a stored day that does not read
    /// as a date is left out rather than holding up the bag's other values, and so is a day later than tomorrow in UTC
    /// (a phone whose clock is far ahead): the server would answer 400 and park the whole bag.
    func apiInput(now: Date = Date()) throws -> API.ShelfEntryInput {
        guard let beanID = bean?.serverID else {
            throw LocalStoreError.missingServerID
        }
        guard let purchaseDate else {
            throw LocalStoreError.invalidDate
        }
        var roast: API.CalendarDate?
        if let roastDateRaw {
            guard let parsed = API.CalendarDate(roastDateRaw) else {
                throw LocalStoreError.invalidDate
            }
            roast = parsed
        }
        return API.ShelfEntryInput(
            vocabularyVersion: vocabularyVersion,
            beanId: beanID,
            purchaseDate: purchaseDate,
            roastDate: roast,
            bagSize: try StoredVocabulary.require(bagSizeID),
            priceBand: try StoredVocabulary.require(priceBandID),
            finished: finished,
            finishedDate: finished ? finishedDate.flatMap { Self.dayTheServerTakes($0, now: now) } : nil,
            position: position,
            attributeOverrides: try attributeOverrideIDs.apiOverride()
        )
    }
}

extension API.ShelfEntryInput {
    /// `finished` as the contract means it: absent is false (ADR 0038). The server returns the
    /// value as stored, so an entry written by an older build, or never marked, has none.
    var isFinished: Bool { finished ?? false }

    /// Whether `self` and `other` describe the same shelf entry values, with an absent
    /// `finished` counted as false. The one comparison of shelf entry values: the
    /// pull uses it to leave an entry that already has the server's values alone, and the
    /// engine to find the entry an unanswered create made (ADR 0025). A plain `==` would see
    /// the app's explicit `false` and the server's absent value as a change, rewrite the entry
    /// on every pull, and miss the entry the app already created. `position` needs no such rule:
    /// absent means none on both sides, the app never sends a value for none, so it is
    /// compared as it is, and a position changed on another device is taken like any other value.
    ///
    /// `attribute_overrides` (ADR 0052) is compared with an empty object counted as
    /// absent: the app never sends an empty one, but the contract allows it and both mean no
    /// override, so such an entry is neither rewritten on every pull nor missed after a create.
    func hasSameValues(as other: API.ShelfEntryInput) -> Bool {
        var lhs = self
        var rhs = other
        lhs.finished = lhs.isFinished
        rhs.finished = rhs.isFinished
        lhs.attributeOverrides = lhs.attributeOverrides.flatMap { value in value == API.BeanAttributes() ? nil : value }
        rhs.attributeOverrides = rhs.attributeOverrides.flatMap { value in value == API.BeanAttributes() ? nil : value }
        return lhs == rhs
    }
}

// MARK: - Brew parameters (brews and recipes)

/// The `BrewParameters` columns, which brews and recipes share.
protocol BrewParameterColumns: AnyObject {
    /// The vocabulary version the values were picked from; its method rules are the ones the
    /// values keep (ADR 0071 point 5).
    var vocabularyVersion: Int { get set }
    var methodID: String { get set }
    var doseDg: Int? { get set }
    var waterG: Int? { get set }
    var waterTempC: Int? { get set }
    var waterTempSpecialID: String? { get set }
    var brewTimeS: Int? { get set }
    var grindNormalised: Double? { get set }
    var waterTypeID: String? { get set }
    var milkID: String? { get set }
    /// `grinder` and `grind_setting` (vocabulary v3 on).
    var grinderID: String? { get set }
    var grindSetting: Double? { get set }
    /// `machine_strength` and `machine_amount` (vocabulary v7 on, ADR 0071), as contract ids.
    var machineStrengthID: String? { get set }
    var machineAmountID: String? { get set }
}

extension StoredBrew: BrewParameterColumns {}
extension StoredRecipe: BrewParameterColumns {}

extension BrewParameterColumns {
    /// The method, nil for an id the bundled vocabulary does not know.
    var method: Vocabulary.Method? { StoredVocabulary.decode(methodID) }

    var waterType: Vocabulary.WaterType? {
        get { StoredVocabulary.decode(waterTypeID) }
        set { waterTypeID = newValue?.rawValue }
    }

    var milk: Vocabulary.MilkType? {
        get { StoredVocabulary.decode(milkID) }
        set { milkID = newValue?.rawValue }
    }

    /// The step of the strength wheel, nil for none and for an id the bundled vocabulary does not know.
    var machineStrength: Vocabulary.MachineStrength? { StoredVocabulary.decode(machineStrengthID) }

    /// The step of the amount wheel, nil for none and for an id the bundled vocabulary does not know.
    var machineAmount: Vocabulary.MachineAmount? { StoredVocabulary.decode(machineAmountID) }

    var grinder: Vocabulary.Grinder? {
        get { StoredVocabulary.decode(grinderID) }
        set { grinderID = newValue?.rawValue }
    }

    /// `water_temp_c` or `water_temp_special`. Setting one clears the other. Reading prefers
    /// `water_temp_c` if both columns were ever set; `apiParameters()` refuses that case.
    var waterTemperature: API.WaterTemperature? {
        get {
            if let waterTempC {
                return .celsius(waterTempC)
            }
            let special: Vocabulary.WaterTempSpecial? = StoredVocabulary.decode(waterTempSpecialID)
            return special.map { value in API.WaterTemperature.special(value) }
        }
        set {
            switch newValue {
            case .celsius(let celsius):
                waterTempC = celsius
                waterTempSpecialID = nil
            case .special(let special):
                waterTempC = nil
                waterTempSpecialID = special.rawValue
            case nil:
                waterTempC = nil
                waterTempSpecialID = nil
            }
        }
    }

    /// The ratio (`BrewDerivedValues.ratio`).
    var ratio: Double? { BrewDerivedValues.ratio(doseDg: doseDg, waterG: waterG) }

    /// Takes every value of `parameters`.
    func setParameters(_ parameters: API.BrewParameters) {
        methodID = parameters.method.rawValue
        doseDg = parameters.doseDg
        waterG = parameters.waterG
        waterTemperature = parameters.waterTemperature
        brewTimeS = parameters.brewTimeS
        grindNormalised = parameters.grindNormalised
        waterTypeID = parameters.waterType?.rawValue
        milkID = parameters.milk?.rawValue
        grinderID = parameters.grinder?.rawValue
        grindSetting = parameters.grindSetting
        machineStrengthID = parameters.machineStrength?.rawValue
        machineAmountID = parameters.machineAmount?.rawValue
    }

    /// The parameters to send. Throws for any id the bundled vocabulary does not know, and
    /// `conflictingWaterTemperature` when both temperature columns are set (the contract
    /// allows at most one; `waterTemperature` never writes both).
    func apiParameters() throws -> API.BrewParameters {
        guard let method = try StoredVocabulary.require(methodID, as: Vocabulary.Method.self) else {
            throw LocalStoreError.unknownVocabularyID(namespace: Vocabulary.Method.namespace, id: methodID)
        }
        guard waterTempC == nil || waterTempSpecialID == nil else {
            throw LocalStoreError.conflictingWaterTemperature
        }
        var temperature: API.WaterTemperature?
        if let waterTempC {
            temperature = .celsius(waterTempC)
        } else if let special = try StoredVocabulary.require(waterTempSpecialID, as: Vocabulary.WaterTempSpecial.self) {
            temperature = .special(special)
        }
        return API.BrewParameters(
            method: method,
            doseDg: doseDg,
            waterG: waterG,
            waterTemperature: temperature,
            brewTimeS: brewTimeS,
            grindNormalised: grindNormalised,
            waterType: try StoredVocabulary.require(waterTypeID),
            milk: try StoredVocabulary.require(milkID),
            grinder: try StoredVocabulary.require(grinderID),
            grindSetting: grindSetting,
            machineStrength: try StoredVocabulary.requireStep(machineStrengthID, of: .machineStrength),
            machineAmount: try StoredVocabulary.requireStep(machineAmountID, of: .machineAmount)
        )
    }
}

extension StoredVocabulary {
    /// The step of a machine wheel for `id`, nil when `id` is nil; throws `unknownMachineStep` for
    /// an id this build does not know, so nothing unknown is sent. The step type is the
    /// one `API.BrewParameters` holds for `field`: the contract's own list while the bundled
    /// vocabulary is older than v7, the bundled vocabulary's from v7 on. Both have the contract
    /// ids as raw values, so this code is the same for either.
    static func requireStep<Step: RawRepresentable>(
        _ id: String?,
        of field: Vocabulary.BrewField,
        as type: Step.Type = Step.self
    ) throws -> Step? where Step.RawValue == String {
        guard let id else {
            return nil
        }
        guard let step = Step(rawValue: id) else {
            throw LocalStoreError.unknownMachineStep(field: field, id: id)
        }
        return step
    }
}

// MARK: - Ratings

/// A stored rating: every value as its contract id, so a rating made with a newer
/// vocabulary survives on a device with an older one.
struct RatingValues: Codable, Equatable, Sendable {
    /// Score by criterion id.
    var scores: [String: Double]
    /// Intensity level id by dimension id; nil when the rating has no intensities.
    var intensities: [String: String]?
    /// Flavour note ids, in the order picked.
    var flavourNotes: [String]?
    var buyAgain: Bool?

    init(scores: [String: Double], intensities: [String: String]? = nil, flavourNotes: [String]? = nil, buyAgain: Bool? = nil) {
        self.scores = scores
        self.intensities = intensities
        self.flavourNotes = flavourNotes
        self.buyAgain = buyAgain
    }

    init(_ rating: API.Rating) {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = rating.scores[criterion]
        }
        let intensities = rating.intensities.map { values in
            var levels: [String: String] = [:]
            for dimension in Vocabulary.IntensityDimension.allCases {
                levels[dimension.rawValue] = values[dimension]?.rawValue
            }
            return levels
        }
        self.init(
            scores: scores,
            intensities: intensities,
            flavourNotes: rating.flavourNotes?.map(\.rawValue),
            buyAgain: rating.buyAgain
        )
    }

    /// The score for `criterion`, nil if it is not stored.
    func score(for criterion: Vocabulary.Criterion) -> API.Score? {
        scores[criterion.rawValue]
    }

    /// The flavour notes the bundled vocabulary knows.
    var knownFlavourNotes: [Vocabulary.FlavourNote] {
        (flavourNotes ?? []).compactMap { id in StoredVocabulary.decode(id, as: Vocabulary.FlavourNote.self) }
    }

    /// The rating to send with `vocabularyVersion`. Throws for an unknown id,
    /// `incompleteRating` when a criterion of the bundled vocabulary has no score, and
    /// `scoreOffScale` or `unknownScoreScale` unless every score lies on the scale of
    /// `vocabularyVersion` (`RatingScale.validate`): the scores are sent as they are,
    /// never converted, so they must already be on the scale of the version they go with.
    /// `checksScale` false skips that last check; only the pull's comparison uses it.
    func apiRating(vocabularyVersion: Int, checksScale: Bool = true) throws -> API.Rating {
        for id in scores.keys.sorted() where Vocabulary.Criterion(rawValue: id) == nil {
            throw LocalStoreError.unknownVocabularyID(namespace: Vocabulary.Criterion.namespace, id: id)
        }
        let missing = Vocabulary.Criterion.allCases.filter { criterion in scores[criterion.rawValue] == nil }
        guard missing.isEmpty else {
            throw LocalStoreError.incompleteRating(missing: missing)
        }
        if checksScale {
            try RatingScale.validate(scores, version: vocabularyVersion)
        }
        // `API.Scores` has one property per criterion, keyed by the criterion id, so it is
        // built from the id map without naming any criterion here.
        let apiScores = try JSONDecoder().decode(API.Scores.self, from: JSONEncoder().encode(scores))

        var apiIntensities: API.Intensities?
        if let intensities {
            var levels = API.Intensities()
            for (dimensionID, levelID) in intensities.sorted(by: { lhs, rhs in lhs.key < rhs.key }) {
                guard let dimension = try StoredVocabulary.require(dimensionID, as: Vocabulary.IntensityDimension.self),
                      let level = try StoredVocabulary.require(levelID, as: Vocabulary.IntensityLevel.self) else {
                    continue
                }
                levels[dimension] = level
            }
            apiIntensities = levels
        }

        let notes = try flavourNotes?.map { (id: String) throws -> Vocabulary.FlavourNote in
            guard let note = try StoredVocabulary.require(id, as: Vocabulary.FlavourNote.self) else {
                throw LocalStoreError.unknownVocabularyID(namespace: Vocabulary.FlavourNote.namespace, id: id)
            }
            return note
        }

        return API.Rating(scores: apiScores, intensities: apiIntensities, flavourNotes: notes, buyAgain: buyAgain)
    }

    /// The stored bytes, with sorted keys, so the same rating always encodes the same way.
    /// Throws `nonFiniteScore` for a score that is NaN or infinite (JSON cannot hold it), and
    /// passes on any other encoding error. Never returns nothing for a rating.
    static func encoded(_ values: RatingValues) throws -> Data {
        for id in values.scores.keys.sorted() where values.scores[id].map({ score in !score.isFinite }) == true {
            throw LocalStoreError.nonFiniteScore(id: id)
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(values)
    }

    static func decoded(_ data: Data) -> RatingValues? {
        try? JSONDecoder().decode(RatingValues.self, from: data)
    }
}

// MARK: - Brews

extension StoredBrew {
    /// A brew with the values of `input`. The caller links the shelf entry (`AccountStore`).
    /// Throws like `setRating(_:)` for a rating that cannot be stored.
    convenience init(_ input: API.BrewInput, serverID: String? = nil) throws {
        self.init(
            serverID: serverID,
            vocabularyVersion: input.vocabularyVersion,
            brewedAtMilliseconds: input.brewedAt.millisecondsSince1970,
            methodID: input.parameters.method.rawValue
        )
        try apply(input)
    }

    /// Takes every value of `input` but `shelf_entry_id`: the caller links the entry.
    /// The rating is encoded first, so a rating that cannot be stored throws and changes
    /// nothing.
    func apply(_ input: API.BrewInput) throws {
        let ratingBytes = try input.rating.map { value in try RatingValues.encoded(RatingValues(value)) }
        vocabularyVersion = input.vocabularyVersion
        brewedAtMilliseconds = input.brewedAt.millisecondsSince1970
        setParameters(input.parameters)
        ratingData = ratingBytes
    }

    var brewedAt: Date {
        Date(timeIntervalSince1970: Double(brewedAtMilliseconds) / 1000)
    }

    /// The rating, nil for an unrated brew (or stored bytes that do not decode).
    /// Set it with `setRating(_:)`.
    var rating: RatingValues? {
        ratingData.flatMap { data in RatingValues.decoded(data) }
    }

    /// Stores `values`, or removes the rating for nil. Throws `nonFiniteScore` (or an
    /// encoding error) and keeps the previous rating, instead of dropping it silently.
    func setRating(_ values: RatingValues?) throws {
        ratingData = try values.map { value in try RatingValues.encoded(value) }
    }

    /// Days since roast (`BrewDerivedValues.daysSinceRoast`), in the device calendar unless
    /// another is given.
    func daysSinceRoast(calendar: Calendar = .current) -> Int? {
        BrewDerivedValues.daysSinceRoast(roastDate: shelfEntry?.roastDate, brewedAt: brewedAt, calendar: calendar)
    }

    /// The `POST /brews` or `PUT /brews/{id}` body: the stored values with the stored
    /// `vocabulary_version`, the rating's scores as stored (never converted). Throws
    /// while the shelf entry has no server id, and for a rating that is not on the scale of the
    /// brew's version (`RatingValues.apiRating(vocabularyVersion:)`), so the engine parks it
    /// instead of sending it. `checksScale` false skips that check; only the pull's comparison
    /// with the server's values uses it.
    func apiInput(checksScale: Bool = true) throws -> API.BrewInput {
        guard let shelfEntryID = shelfEntry?.serverID else {
            throw LocalStoreError.missingServerID
        }
        guard let brewedAt = API.Timestamp(millisecondsSince1970: brewedAtMilliseconds) else {
            throw LocalStoreError.invalidDate
        }
        return API.BrewInput(
            vocabularyVersion: vocabularyVersion,
            shelfEntryId: shelfEntryID,
            brewedAt: brewedAt,
            parameters: try apiParameters(),
            rating: try rating?.apiRating(vocabularyVersion: vocabularyVersion, checksScale: checksScale)
        )
    }
}

// MARK: - Recipes

extension StoredRecipe {
    convenience init(_ input: API.RecipeInput, serverID: String? = nil) {
        self.init(serverID: serverID, vocabularyVersion: input.vocabularyVersion, methodID: input.parameters.method.rawValue)
        apply(input)
    }

    func apply(_ input: API.RecipeInput) {
        vocabularyVersion = input.vocabularyVersion
        setParameters(input.parameters)
    }

    /// The `POST /recipes` or `PUT /recipes/{id}` body.
    func apiInput() throws -> API.RecipeInput {
        API.RecipeInput(vocabularyVersion: vocabularyVersion, parameters: try apiParameters())
    }
}

// MARK: - Profile

extension StoredProfile {
    /// A profile from the server's values: the shelf-statistics and the coach consent as the server holds them, none
    /// when the answer has none (read as false). A `coach_review` in the answer is not read (ADR 0117 "The old review"
    /// point 3): the stored `coachReview` stays in the schema, unused.
    convenience init(_ profile: API.Profile) {
        self.init(localeID: profile.locale.rawValue, contributeToAggregates: profile.consent.contributeToAggregates)
        contributeShelfStatistics = profile.consent.contributeShelfStatistics
        aiCoach = profile.consent.aiCoach
    }

    /// Locale and the aggregates consent. The shelf-statistics and coach consents are left as they are: a screen's
    /// write of the other values carries none, and the server's word goes through `adoptShelfStatistics(from:)` and
    /// `adoptCoachConsent(from:)`.
    func apply(_ profile: API.Profile) {
        localeID = profile.locale.rawValue
        contributeToAggregates = profile.consent.contributeToAggregates
    }

    /// Takes the server's shelf-statistics consent when the answer says true or false; an answer without it (an
    /// older server) keeps the local value. True when the value as read changed. A local nil that the server
    /// confirms as false stays nil: both read as false.
    @discardableResult
    func adoptShelfStatistics(from consent: API.Consent) -> Bool {
        guard let server = consent.contributeShelfStatistics, server != isContributingShelfStatistics else {
            return false
        }
        contributeShelfStatistics = server
        return true
    }

    /// Takes the server's coach consent when the answer says true or false; an answer that leaves it out keeps the
    /// local value. True when the value as read changed. A local nil that the server confirms as false stays nil: both
    /// read as false. A `coach_review` in the answer is ignored (ADR 0117 "The old review" point 3).
    @discardableResult
    func adoptCoachConsent(from consent: API.Consent) -> Bool {
        guard let server = consent.aiCoach, server != isUsingAICoach else {
            return false
        }
        aiCoach = server
        return true
    }

    /// The locale, nil for a language the app has no labels for.
    var locale: VocabularyLanguage? { VocabularyLanguage(rawValue: localeID) }

    /// The `PUT /profile` body. It always carries the shelf-statistics consent, false when none was ever set: the
    /// server stores a write without it as false (ADR 0086 point 4), so leaving it out would withdraw it. The coach
    /// consent goes only once the person has set it, true or false, and is left out while it was never set (ADR 0078):
    /// the server keeps a flag a write leaves out, so a device that never had the choice cannot turn another device's
    /// "yes" off, and a withdrawal is one plain write of false. `coach_review` is never sent (ADR 0117 "The old review"
    /// point 3), whatever an older build stored in `coachReview`.
    ///
    /// `carryingAnswers` (the lawyer preview's build switch is on, `AgreementsSyncState.carriesAnswers`; ADR 0112, 0113,
    /// 0114): the body also carries the roaster-talks answer and the offers answer, always, false when never set (the
    /// server stores a write without either as false, so leaving one out would withdraw it), the one version of the
    /// sharing and offers text when one is stored, and the version of the AI terms when one is stored (with the answer,
    /// a yes or a withdrawal). A stored number outside the contract's range is left out (`AgreementTextVersion`).
    /// Without it the body is as before the preview.
    func apiProfile(carryingAnswers: Bool = false) throws -> API.Profile {
        guard let locale else {
            throw LocalStoreError.unknownLanguage(localeID)
        }
        var consent = API.Consent(
            contributeToAggregates: contributeToAggregates,
            aiCoach: aiCoach,
            contributeShelfStatistics: isContributingShelfStatistics
        )
        if carryingAnswers {
            consent.contributeRoasterTalks = isContributingRoasterTalks
            consent.offers = isReceivingOffers
            consent.agreementsVersion = AgreementTextVersion.sendable(agreementsVersion)
            consent.aiTermsVersion = AgreementTextVersion.sendable(aiTermsVersion)
        }
        return API.Profile(locale: locale, consent: consent)
    }

    /// Takes the server's word on the lawyer preview's answers (ADR 0112, 0113, 0114) when no local edit waits: the
    /// roaster-talks and offers answers both ways, each version the server states, and the server's two dates from
    /// `agreements`. A value the answer leaves out keeps the local one (an older server, or a server that never had
    /// it); a local nil that the server confirms as false stays nil (both read as false). The dates are only ever the
    /// server's. The three older answers are taken by `apply(_:)` (`contributeToAggregates`) and
    /// `adoptShelfStatistics(from:)`, the AI-terms answer by `adoptCoachConsent(from:)`. True when a value changed.
    @discardableResult
    func adoptAgreements(from profile: API.Profile) -> Bool {
        var changed = false
        let consent = profile.consent
        if let server = consent.contributeRoasterTalks, server != isContributingRoasterTalks {
            contributeRoasterTalks = server
            changed = true
        }
        if let server = consent.offers, server != isReceivingOffers {
            offers = server
            changed = true
        }
        if let server = consent.agreementsVersion, server != agreementsVersion {
            agreementsVersion = server
            changed = true
        }
        if let server = consent.aiTermsVersion, server != aiTermsVersion {
            aiTermsVersion = server
            changed = true
        }
        if let date = profile.agreements?.answeredAt?.date, date != answeredAt {
            answeredAt = date
            changed = true
        }
        if let date = profile.agreements?.aiTermsAt?.date, date != aiTermsAt {
            aiTermsAt = date
            changed = true
        }
        return changed
    }

    /// A conflict (ADR 0025 addendum 2026-12-22): a local edit that already waited when the server's profile was read
    /// meets it. Each of the five answers (the three sharing answers, the offers answer and the AI-terms answer) is
    /// false if either side says false, the more private answer; a side that has no value says nothing. Versions and
    /// dates stay as they are: the waiting write sends the versions and its answer brings the dates. True when a
    /// value changed.
    @discardableResult
    func mergeAnswersPrivately(with consent: API.Consent) -> Bool {
        var changed = false
        if contributeToAggregates, !consent.contributeToAggregates {
            contributeToAggregates = false
            changed = true
        }
        if isContributingShelfStatistics, consent.contributeShelfStatistics == false {
            contributeShelfStatistics = false
            changed = true
        }
        if isContributingRoasterTalks, consent.contributeRoasterTalks == false {
            contributeRoasterTalks = false
            changed = true
        }
        if isReceivingOffers, consent.offers == false {
            offers = false
            changed = true
        }
        if isUsingAICoach, consent.aiCoach == false {
            aiCoach = false
            changed = true
        }
        return changed
    }
}
