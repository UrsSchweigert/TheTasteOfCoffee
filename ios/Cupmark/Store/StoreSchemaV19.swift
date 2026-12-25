import Foundation
import SwiftData

// Version 19 of the local schema (M7-T167, ADR 0069 points 2 and 7): version 18's models, with one change. `StoredBean`
// gains the optional `curatedName`, `curatedMakerID`, `curatedMaker`, `curatedImageID` and `curatedRevision`, the
// published curated entry of the bean (`Bean.curated`) as the server answered it. All five are nil on every bean of an
// older store (no backfill: the next answer of the server that names the bean brings them), so a store written by
// version 18 migrates with one lightweight stage and every stored value is carried over as it is. `StoredShelfEntry`
// and `StoredBrew` are copied here unchanged because their relationships name the bean's and the shelf entry's
// classes; their attributes, and so their hashes, are version 15's. Every other model stays the baseline's or version
// 18's and keeps its hash.

/// Version 19: version 18's models with the new `StoredBean`, and the shelf entry and brew that point to it.
enum CupmarkSchemaV19: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(19, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, CupmarkSchemaV13.StoredRecipe.self,
            CupmarkSchemaV18.StoredProfile.self, CupmarkSchemaV13.OutboxOperation.self, CupmarkSchemaV13.QueuedLabelPhoto.self,
            CupmarkSchemaV13.StoredBrewPhoto.self, CupmarkSchemaV13.PrivateNote.self, CupmarkSchemaV13.OwnBagText.self,
            CupmarkSchemaV13.LocalOnlyMark.self, CupmarkSchemaV13.StoredSyncCursor.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox finds items by it.
        @Attribute(.unique) var localID: UUID = UUID()
        /// `bean_id`.
        var serverID: String?
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?

        /// 13-digit `barcode`, as the server stores it.
        var barcode: String?
        var verified: Bool = false
        /// `open_food_facts_match`.
        var openFoodFactsMatch: Bool = false
        /// `open_food_facts_confirmed` of a bean created on the device.
        var openFoodFactsConfirmed: Bool = false
        /// Whether the server sent an `open_food_facts` object.
        var hasOpenFoodFactsProduct: Bool = false
        /// Untrusted text from the server's Open Food Facts copy (ADR 0005). Shown as plain
        /// text only, never logged, never sent back.
        var openFoodFactsName: String?
        var openFoodFactsBrand: String?
        var openFoodFactsImageID: String?

        /// `picked_attributes`, as contract ids.
        var pickedProcessID: String?
        var pickedRoastLevelID: String?
        var pickedOriginID: String?
        var pickedSpeciesID: String?
        var pickedVarietyID: String?

        /// `operator_attributes`, as contract ids.
        var operatorProcessID: String?
        var operatorRoastLevelID: String?
        var operatorOriginID: String?
        var operatorSpeciesID: String?
        var operatorVarietyID: String?

        /// `catalogue_coffee` (version 10, ADR 0067 point 3): the catalogue coffee the bean
        /// was created from, nil for every other bean (and for every bean of an older store). The
        /// server's id of the coffee (never CoffeeDB's), also the `catalogue_coffee_id` a bean made
        /// on the device from a picked coffee is created with; the coffee's name, untrusted CoffeeDB
        /// text shown as plain text only, never logged and never sent back; and its `coffeedb_url`,
        /// the target of the credit "Data by coffeeDB". Kept with the cached bean as ADR 0067 point
        /// 3 allows for a saved coffee, and refreshed from every answer of the server that names the
        /// bean. Nothing else of CoffeeDB is stored: `Bean.roaster` and the pick lists are held for
        /// the session only (`CatalogueSession`).
        var catalogueCoffeeID: String?
        var catalogueCoffeeName: String?
        var catalogueCoffeeURL: String?

        /// `curated` (version 19, M7-T167, ADR 0069 point 2 and 7): the published curated entry of the bean as the
        /// server last answered it, nil for every bean without one (and for every bean of an older store until the
        /// server answers it again). The name and the maker are text an admin published (`x-free-text-from: curated`,
        /// the register's `curated_published_text`): shown as plain text only, never as markup, never logged, never
        /// typed on the device and never sent back (no request body holds them). The maker's id, the picture's id and
        /// the revision are kept so the stored bean rebuilds the server's answer exactly (`apiBean()`) and the pull can
        /// compare revisions (ADR 0069 point 7). Every answer of the server that names the bean replaces all five.
        var curatedName: String?
        var curatedMakerID: String?
        var curatedMaker: String?
        var curatedImageID: String?
        var curatedRevision: Int?

        @Relationship(deleteRule: .nullify, inverse: \StoredShelfEntry.bean)
        var shelfEntries: [StoredShelfEntry] = []

        init(
            localID: UUID = UUID(),
            serverID: String? = nil,
            vocabularyVersion: Int = Vocabulary.version,
            barcode: String? = nil
        ) {
            self.localID = localID
            self.serverID = serverID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.barcode = barcode
            self.verified = false
            self.openFoodFactsMatch = false
            self.openFoodFactsConfirmed = false
            self.hasOpenFoodFactsProduct = false
            self.openFoodFactsName = nil
            self.openFoodFactsBrand = nil
            self.openFoodFactsImageID = nil
            self.pickedProcessID = nil
            self.pickedRoastLevelID = nil
            self.pickedOriginID = nil
            self.pickedSpeciesID = nil
            self.pickedVarietyID = nil
            self.operatorProcessID = nil
            self.operatorRoastLevelID = nil
            self.operatorOriginID = nil
            self.operatorSpeciesID = nil
            self.operatorVarietyID = nil
            self.catalogueCoffeeID = nil
            self.catalogueCoffeeName = nil
            self.catalogueCoffeeURL = nil
            self.curatedName = nil
            self.curatedMakerID = nil
            self.curatedMaker = nil
            self.curatedImageID = nil
            self.curatedRevision = nil
            self.shelfEntries = []
        }
    }

    /// A bag on the user's shelf (API `ShelfEntryInput` / `ShelfEntry`).
    @Model
    final class StoredShelfEntry {
        @Attribute(.unique) var localID: UUID = UUID()
        /// `shelf_entry_id`.
        var serverID: String?
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?
        /// When the item was made on this device; orders entries with the same purchase date.
        var createdAt: Date = Date.now

        /// The bean; its `serverID` is the entry's `bean_id`.
        var bean: StoredBean?
        /// `purchase_date`, `YYYY-MM-DD`. Sorts as a string.
        var purchaseDateRaw: String = ""
        /// `roast_date`, `YYYY-MM-DD`.
        var roastDateRaw: String?
        /// `bag_size`, a contract id.
        var bagSizeID: String?
        /// `price_band`, a contract id.
        var priceBandID: String?
        /// `finished` (version 5, ADR 0038): the bag is finished and no longer on the
        /// shelf. Set by hand only (`AccountStore.setFinished`). An entry of an older store, and
        /// a server value without the field, read as false. Always sent as a boolean.
        var finished: Bool = false
        /// `finished_date` (version 15, ADR 0086 point 3): the day, in the person's own calendar, the bag was switched
        /// to finished, `YYYY-MM-DD`; nil while the bag is on the shelf, for a bag finished before version 15 (no
        /// backfill), and for a bag finished on another device until sync brings its date. Set and cleared only by the
        /// change of `finished` (`markFinished`); an edit of another value, a change of coffee and a pull keep it.
        var finishedDateRaw: String?
        /// `position` (version 6, ADR 0041): the bag's place in the user's order of the
        /// current bags, lower is earlier; nil for a finished bag and for a bag never ordered (an
        /// entry of an older store, a server value without the field). Read through
        /// `AccountStore.currentShelfEntriesInOrder()`, never as a sort key alone. Always sent
        /// as it is (a PUT is a full replace).
        var position: Int?
        /// `attribute_overrides` (version 7, ADR 0052): the user's own species, origin,
        /// process, roast level and variety for this bag, as a JSON-encoded `BeanAttributeIDs`
        /// (contract ids, the same value type as the bean's `pickedAttributeIDs`); nil while the
        /// bag has no override (an entry of an older store, a server value without the field, or
        /// every attribute cleared). Read and written through `attributeOverrideIDs`, never
        /// directly. One optional attribute rather than five columns or a composite attribute, so
        /// the stage from version 6 is lightweight (as `ratingData` holds a brew's rating). It
        /// never changes the shared bean and is always sent as it is (a PUT is a full replace).
        var attributeOverridesData: Data?

        @Relationship(deleteRule: .nullify, inverse: \StoredBrew.shelfEntry)
        var brews: [StoredBrew] = []

        init(
            localID: UUID = UUID(),
            serverID: String? = nil,
            vocabularyVersion: Int = Vocabulary.version,
            purchaseDate: API.CalendarDate,
            createdAt: Date = Date.now
        ) {
            self.localID = localID
            self.serverID = serverID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.createdAt = createdAt
            self.bean = nil
            self.purchaseDateRaw = purchaseDate.description
            self.roastDateRaw = nil
            self.bagSizeID = nil
            self.priceBandID = nil
            self.finished = false
            self.finishedDateRaw = nil
            self.position = nil
            self.attributeOverridesData = nil
            self.brews = []
        }
    }

    /// One brew with its optional rating (API `BrewInput` / `Brew`).
    @Model
    final class StoredBrew {
        @Attribute(.unique) var localID: UUID = UUID()
        /// `brew_id`.
        var serverID: String?
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?

        /// The shelf entry; its `serverID` is the brew's `shelf_entry_id`.
        var shelfEntry: StoredShelfEntry?
        /// `brewed_at` in whole milliseconds since 1970, exactly as `API.Timestamp` holds it.
        var brewedAtMilliseconds: Int64 = 0

        /// `parameters` (see `BrewParameterColumns`).
        var methodID: String = ""
        var doseDg: Int?
        var waterG: Int?
        var waterTempC: Int?
        var waterTempSpecialID: String?
        var brewTimeS: Int?
        var grindNormalised: Double?
        var waterTypeID: String?
        var milkID: String?
        /// `grinder`, a contract id (vocabulary v3 on).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?
        /// `machine_strength`, a contract id of the list of that name (version 11, ADR 0071;
        /// vocabulary v7 on): the strength wheel of a fully automatic or pod machine. Nil for every
        /// other brew and for every brew of an older store.
        var machineStrengthID: String?
        /// `machine_amount`, a contract id of the list of that name: the amount wheel.
        var machineAmountID: String?

        /// `rating`, a JSON-encoded `RatingValues` (criterion, dimension and note ids as
        /// keys and values), nil for an unrated brew. Read it through `rating`.
        var ratingData: Data?

        init(
            localID: UUID = UUID(),
            serverID: String? = nil,
            vocabularyVersion: Int = Vocabulary.version,
            brewedAtMilliseconds: Int64,
            methodID: String
        ) {
            self.localID = localID
            self.serverID = serverID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.shelfEntry = nil
            self.brewedAtMilliseconds = brewedAtMilliseconds
            self.methodID = methodID
            self.doseDg = nil
            self.waterG = nil
            self.waterTempC = nil
            self.waterTempSpecialID = nil
            self.brewTimeS = nil
            self.grindNormalised = nil
            self.waterTypeID = nil
            self.milkID = nil
            self.grinderID = nil
            self.grindSetting = nil
            self.machineStrengthID = nil
            self.machineAmountID = nil
            self.ratingData = nil
        }
    }
}
