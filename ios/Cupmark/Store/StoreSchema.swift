import Foundation
import SwiftData

// The local store (M2-T15). SwiftData is the device's copy of the user's own data
// (docs/04, Non-functional: Offline). One store per account (`StoreLocation`, ADR 0020).
//
// Rules for every model:
// - `localID` is created on the device and never changes. `serverID` is the server's id,
//   nil until the server has the item.
// - `vocabularyVersion` is the version the values were picked from.
// - `syncStateRaw` holds a `SyncState` raw value.
// - Vocabulary values are stored as their contract ids (`...ID` properties) and read through
//   the generated `Vocabulary` types: an id the bundled vocabulary does not know reads as nil
//   and is kept as it is, never dropped and never a crash. No list is defined here.
//
// - `syncIssueRaw` holds a `SyncIssue` raw value, nil while nothing went wrong (M2-T16).
//
// Version 3 (M2-T26) adds the grinder and its setting to brews and recipes. Version 4 (M2-T42,
// ADR 0033) adds `StoredBrewPhoto`, a device-only photo of a brew; it is not synced, so the
// rules about `serverID`, `syncStateRaw` and `vocabularyVersion` do not apply to it. Version 5
// (M2-T67, ADR 0038) adds `finished` to shelf entries, version 6 (M2-T78, ADR 0041) `position`,
// version 7 (M2-T104, ADR 0052) the bag's own bean characteristics (`attributeOverridesData`).
// Version 8 (M4-T19, ADR 0044) adds `PrivateNote`, a note the user typed that stays on the device;
// like the brew photo it is not synced, so the sync rules above do not apply to it. Version 9
// (M2-T128, ADR 0058) adds `OwnBagText`; version 10 (M7-T26, ADR 0067) the catalogue coffee of a
// bean (`catalogueCoffeeID`, `catalogueCoffeeName`, `catalogueCoffeeURL`); version 11 (M9-T4,
// ADR 0071) the two machine wheels of brews and recipes (`machineStrengthID`, `machineAmountID`); version 12
// (M7-T144, ADR 0091) adds `LocalOnlyMark`, a flag on an item that never goes to the server. Version 13 (M19-T61,
// M19-T64, ADR 0101) adds the outbox's idempotency key and `StoredSyncCursor`, the change cursor of a list; the cursor is
// not an item, so the sync rules above do not apply to it.
//
// `OutboxOperation` (M2-T16, ADR 0025) joined version 1 before any release: no store with
// the shorter model list exists outside development, so no migration stage is needed.
// Later versions add a `CupmarkSchemaV<N>` and a stage in `CupmarkMigrationPlan`; version 2
// (M2-T25) adds `QueuedLabelPhoto` and changes no model of version 1.

/// Version 1 of the local schema.
enum CupmarkSchemaV1: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(1, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [StoredBean.self, StoredShelfEntry.self, StoredBrew.self, StoredRecipe.self, StoredProfile.self, OutboxOperation.self]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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
            self.ratingData = nil
        }
    }

    /// A saved set of brew parameters (API `RecipeInput` / `Recipe`).
    @Model
    final class StoredRecipe {
        @Attribute(.unique) var localID: UUID = UUID()
        /// `recipe_id`.
        var serverID: String?
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?
        /// When the recipe was made on this device; recipes list newest first.
        var createdAt: Date = Date.now

        var methodID: String = ""
        var doseDg: Int?
        var waterG: Int?
        var waterTempC: Int?
        var waterTempSpecialID: String?
        var brewTimeS: Int?
        var grindNormalised: Double?
        var waterTypeID: String?
        var milkID: String?

        init(
            localID: UUID = UUID(),
            serverID: String? = nil,
            vocabularyVersion: Int = Vocabulary.version,
            methodID: String,
            createdAt: Date = Date.now
        ) {
            self.localID = localID
            self.serverID = serverID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.createdAt = createdAt
            self.methodID = methodID
            self.doseDg = nil
            self.waterG = nil
            self.waterTempC = nil
            self.waterTempSpecialID = nil
            self.brewTimeS = nil
            self.grindNormalised = nil
            self.waterTypeID = nil
            self.milkID = nil
        }
    }

    /// The user's profile (API `Profile`): one per store. The API addresses it as `/profile`
    /// through the token and gives it no id, so it has a `localID` but no `serverID`;
    /// `syncState` says whether the server has the current values.
    @Model
    final class StoredProfile {
        @Attribute(.unique) var localID: UUID = UUID()
        /// Kept for the same rule as every model. The profile holds no vocabulary list value.
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?

        /// `locale`, a `VocabularyLanguage` raw value.
        var localeID: String = VocabularyLanguage.fallback.rawValue
        /// `consent.contribute_to_aggregates`. False until the user agrees (D1, ADR 0017).
        var contributeToAggregates: Bool = false

        init(
            localID: UUID = UUID(),
            vocabularyVersion: Int = Vocabulary.version,
            localeID: String,
            contributeToAggregates: Bool
        ) {
            self.localID = localID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.localeID = localeID
            self.contributeToAggregates = contributeToAggregates
        }
    }

    /// One local write waiting for the server (M2-T16, ADR 0025). It is written in the same
    /// save as the item change, so a write that returned is also queued. It names the item by
    /// `localID` only: the request body is built from the item's current values when the
    /// operation is sent, so a reference to another item (a shelf entry's bean, a brew's
    /// shelf entry) is resolved to that item's server id at that moment.
    @Model
    final class OutboxOperation {
        /// The order of the operations of this store: lower goes first. Not unique on
        /// purpose; SwiftData would make a duplicate an upsert.
        var sequence: Int = 0
        /// An `OutboxResource` raw value.
        var resourceRaw: String = ""
        /// An `OutboxAction` raw value.
        var actionRaw: String = ""
        /// The `localID` of the item.
        var localID: UUID = UUID()
        var createdAt: Date = Date.now
        /// How often it was sent. Counted before each send.
        var attemptCount: Int = 0
        /// Not sent again before this moment (backoff).
        var nextAttemptAt: Date = Date.distantPast
        /// True once the request may have reached the server without an answer that says
        /// what happened. Version 1's rule (ADR 0025): a create with this flag was checked against
        /// the server's list before it was sent again; since version 13 it is sent again with its
        /// idempotency key (M19-T64).
        var sentWithoutAnswer: Bool = false
        /// The JSON body of the last send of a create, nil before. The check before a retry
        /// matches the server's items against it, not against the item's current values.
        var sentBody: Data?
        /// A parked operation failed for good and is never sent again; the item is flagged.
        var parked: Bool = false
        /// An `OutboxParkReason` raw value, nil unless parked.
        var parkReasonRaw: String?

        init(sequence: Int, resourceRaw: String, actionRaw: String, localID: UUID, createdAt: Date = Date.now) {
            self.sequence = sequence
            self.resourceRaw = resourceRaw
            self.actionRaw = actionRaw
            self.localID = localID
            self.createdAt = createdAt
            self.attemptCount = 0
            self.nextAttemptAt = Date.distantPast
            self.sentWithoutAnswer = false
            self.sentBody = nil
            self.parked = false
            self.parkReasonRaw = nil
        }
    }
}

/// Version 2 of the local schema (M2-T25): version 1's models, unchanged, and
/// `QueuedLabelPhoto`, a label photo waiting for its bean's server id or for the network.
///
/// The models of version 1 are listed as they are, so their entities keep the hashes of
/// version 1 and a store written by version 1 migrates with one lightweight stage that only
/// adds the new entity. Stores of version 1 may exist on development devices, so
/// the new model is a new version rather than an edit of version 1.
enum CupmarkSchemaV2: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(2, 0, 0) }

    static var models: [any PersistentModel.Type] {
        CupmarkSchemaV1.models + [QueuedLabelPhoto.self]
    }

    /// A label photo taken for a bean, kept in the account's store until it is uploaded
    /// (M2-T25, ADR 0016). The JPEG is a file of the account's queue folder
    /// (`LabelPhotoFolders`); `fileName` names it, so a moved app container does not matter.
    /// The upload runs once the bean has a server id, and resumes from `jobData`.
    @Model
    final class QueuedLabelPhoto {
        @Attribute(.unique) var localID: UUID = UUID()
        /// The `localID` of the `StoredBean` the photo is for.
        var beanLocalID: UUID = UUID()
        /// The JPEG's file name in the account's queue folder.
        var fileName: String = ""
        var createdAt: Date = Date.now
        /// The encoded `LabelPhotoUploadJob` of the last run, nil before the first. A retry
        /// resumes from its stage, so a successful S3 POST is not repeated.
        var jobData: Data?
        /// Runs so far; the backoff after a failed run grows with it.
        var attemptCount: Int = 0
        /// Not run again before this moment.
        var nextAttemptAt: Date = Date.distantPast

        init(localID: UUID = UUID(), beanLocalID: UUID, fileName: String, createdAt: Date = Date.now) {
            self.localID = localID
            self.beanLocalID = beanLocalID
            self.fileName = fileName
            self.createdAt = createdAt
            self.jobData = nil
            self.attemptCount = 0
            self.nextAttemptAt = Date.distantPast
        }
    }
}

/// Version 3 of the local schema (M2-T26, vocabulary v3): `StoredBrew` and `StoredRecipe` gain
/// `grinderID` and `grindSetting`, both optional, so a store of version 2 migrates with one
/// lightweight stage (existing brews and recipes read as "no grinder").
///
/// `StoredBean` and `StoredShelfEntry` change nothing, but their relationships name
/// `StoredBrew`, so they are listed again here with it; the other models are version 1's and
/// version 2's, unchanged.
enum CupmarkSchemaV3: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(3, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, StoredRecipe.self,
            CupmarkSchemaV1.StoredProfile.self, CupmarkSchemaV1.OutboxOperation.self, CupmarkSchemaV2.QueuedLabelPhoto.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?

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
            self.ratingData = nil
        }
    }

    /// A saved set of brew parameters (API `RecipeInput` / `Recipe`).
    @Model
    final class StoredRecipe {
        @Attribute(.unique) var localID: UUID = UUID()
        /// `recipe_id`.
        var serverID: String?
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?
        /// When the recipe was made on this device; recipes list newest first.
        var createdAt: Date = Date.now

        var methodID: String = ""
        var doseDg: Int?
        var waterG: Int?
        var waterTempC: Int?
        var waterTempSpecialID: String?
        var brewTimeS: Int?
        var grindNormalised: Double?
        var waterTypeID: String?
        var milkID: String?
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?

        init(
            localID: UUID = UUID(),
            serverID: String? = nil,
            vocabularyVersion: Int = Vocabulary.version,
            methodID: String,
            createdAt: Date = Date.now
        ) {
            self.localID = localID
            self.serverID = serverID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.createdAt = createdAt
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
        }
    }
}

/// Version 4 of the local schema (M2-T42, ADR 0033): version 3's models, unchanged, and
/// `StoredBrewPhoto`, a photo of a brew that stays on the device.
///
/// The photo names its brew by the brew's `localID`, not by a relationship, so `StoredBrew`
/// (and the models whose relationships name it) keep the hashes of version 3, and a store
/// written by version 3 migrates with one lightweight stage that only adds the new entity.
/// Stores of version 3 may exist on development devices, so the new model is a new version
/// rather than an edit of version 3 (as for versions 2 and 3, ADR 0030).
enum CupmarkSchemaV4: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(4, 0, 0) }

    static var models: [any PersistentModel.Type] {
        CupmarkSchemaV3.models + [StoredBrewPhoto.self]
    }

    /// One photo of a brew (M2-T42, ADR 0033). The JPEG is a file of the account's brew photo
    /// folder (`BrewPhotoFolders`); `fileName` names it, so a moved app container does not
    /// matter. It is never uploaded: it is in no API type, no outbox operation and no export,
    /// so it has no `serverID` and no sync state, and no `vocabularyVersion` since it holds no
    /// vocabulary value. It has no caption and no other text (invariant 1).
    @Model
    final class StoredBrewPhoto {
        @Attribute(.unique) var localID: UUID = UUID()
        /// The `localID` of the `StoredBrew` the photo belongs to.
        var brewLocalID: UUID = UUID()
        /// The JPEG's file name in the account's brew photo folder, `<UUID>.jpg`.
        var fileName: String = ""
        /// When the photo was added; photos list newest first.
        var createdAt: Date = Date.distantPast

        init(localID: UUID = UUID(), brewLocalID: UUID, fileName: String, createdAt: Date) {
            self.localID = localID
            self.brewLocalID = brewLocalID
            self.fileName = fileName
            self.createdAt = createdAt
        }
    }
}

/// Version 5 of the local schema (M2-T67, ADR 0038): `StoredShelfEntry` gains `finished`, a
/// boolean with the default false, so a store of version 4 migrates with one lightweight stage
/// and every existing bag reads as on the shelf (the server treats an absent `finished` as
/// false too).
///
/// `StoredBean` and `StoredBrew` change nothing, but their relationships name
/// `StoredShelfEntry`, so they are listed again here with it (as version 3 did for the brew);
/// the other models are those of versions 1 to 4, unchanged.
enum CupmarkSchemaV5: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(5, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, CupmarkSchemaV3.StoredRecipe.self,
            CupmarkSchemaV1.StoredProfile.self, CupmarkSchemaV1.OutboxOperation.self, CupmarkSchemaV2.QueuedLabelPhoto.self,
            CupmarkSchemaV4.StoredBrewPhoto.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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
        /// `finished` (version 5, M2-T67, ADR 0038): the bag is finished and no longer on the
        /// shelf. Set by hand only (`AccountStore.setFinished`). An entry of an older store, and
        /// a server value without the field, read as false. Always sent as a boolean.
        var finished: Bool = false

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
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?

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
            self.ratingData = nil
        }
    }
}

/// Version 6 of the local schema (M2-T78, ADR 0041): `StoredShelfEntry` gains `position`, an
/// optional integer, so a store of version 5 migrates with one lightweight stage and every
/// existing bag reads as not ordered (nil); bags without a position keep the shelf's order.
///
/// As in version 5, `StoredBean` and `StoredBrew` change nothing but are listed again for their
/// relationships to the entry; the other models are those of versions 1 to 4, unchanged.
enum CupmarkSchemaV6: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(6, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, CupmarkSchemaV3.StoredRecipe.self,
            CupmarkSchemaV1.StoredProfile.self, CupmarkSchemaV1.OutboxOperation.self, CupmarkSchemaV2.QueuedLabelPhoto.self,
            CupmarkSchemaV4.StoredBrewPhoto.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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
        /// `finished` (version 5, M2-T67, ADR 0038): the bag is finished and no longer on the
        /// shelf. Set by hand only (`AccountStore.setFinished`). An entry of an older store, and
        /// a server value without the field, read as false. Always sent as a boolean.
        var finished: Bool = false
        /// `position` (version 6, M2-T78, ADR 0041): the bag's place in the user's order of the
        /// current bags, lower is earlier; nil for a finished bag and for a bag never ordered (an
        /// entry of an older store, a server value without the field). Read through
        /// `AccountStore.currentShelfEntriesInOrder()`, never as a sort key alone. Always sent
        /// as it is (a PUT is a full replace).
        var position: Int?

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
            self.position = nil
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
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?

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
            self.ratingData = nil
        }
    }
}

/// Version 7 of the local schema (M2-T104, ADR 0052): `StoredShelfEntry` gains
/// `attributeOverridesData`, the bag's own bean characteristics, one optional attribute, so a
/// store of version 6 migrates with one lightweight stage and every existing bag reads as having
/// no override (nil): it shows the bean's values as before.
///
/// As in versions 5 and 6, `StoredBean` and `StoredBrew` change nothing but are listed again for
/// their relationships to the entry; the other models are those of versions 1 to 4, unchanged.
enum CupmarkSchemaV7: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(7, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, CupmarkSchemaV3.StoredRecipe.self,
            CupmarkSchemaV1.StoredProfile.self, CupmarkSchemaV1.OutboxOperation.self, CupmarkSchemaV2.QueuedLabelPhoto.self,
            CupmarkSchemaV4.StoredBrewPhoto.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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
        /// `finished` (version 5, M2-T67, ADR 0038): the bag is finished and no longer on the
        /// shelf. Set by hand only (`AccountStore.setFinished`). An entry of an older store, and
        /// a server value without the field, read as false. Always sent as a boolean.
        var finished: Bool = false
        /// `position` (version 6, M2-T78, ADR 0041): the bag's place in the user's order of the
        /// current bags, lower is earlier; nil for a finished bag and for a bag never ordered (an
        /// entry of an older store, a server value without the field). Read through
        /// `AccountStore.currentShelfEntriesInOrder()`, never as a sort key alone. Always sent
        /// as it is (a PUT is a full replace).
        var position: Int?
        /// `attribute_overrides` (version 7, M2-T104, ADR 0052): the user's own species, origin,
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
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?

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
            self.ratingData = nil
        }
    }
}

/// Version 8 of the local schema (M4-T19, ADR 0044): version 7's models, unchanged, and
/// `PrivateNote`, the user's own note on a recipe, a brew or a place, kept on the device only.
///
/// The note names its subject by a key (a recipe's or a brew's `localID`, or a place's
/// `MKMapItem.Identifier` raw value), not by a relationship, so no model of version 7 changes its
/// hash, and a store written by version 7 migrates with one lightweight stage that only adds the
/// new entity (as version 4 added the brew photo). The model itself, its rules and its restore
/// list are in `Store/PrivateNoteModel.swift`, so its setters can stay private to that file.
enum CupmarkSchemaV8: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(8, 0, 0) }

    static var models: [any PersistentModel.Type] {
        CupmarkSchemaV7.models + [PrivateNote.self]
    }
}

/// Version 9 of the local schema (M2-T128, ADR 0058): version 8's models, unchanged, and
/// `OwnBagText`, the person's own name and maker for a bag, kept on the device only.
///
/// The record points at its bag by the bag's `localID`, not by a relationship, so no model of
/// version 8 changes its hash, and a store written by version 8 migrates with one lightweight
/// stage that only adds the new entity. The model and its rules are in
/// `Store/BagTextModel.swift`.
enum CupmarkSchemaV9: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(9, 0, 0) }

    static var models: [any PersistentModel.Type] {
        CupmarkSchemaV8.models + [OwnBagText.self]
    }
}

/// Version 10 of the local schema (M7-T26, ADR 0067 point 3): `StoredBean` gains the catalogue
/// coffee it was created from (`catalogueCoffeeID`, `catalogueCoffeeName`, `catalogueCoffeeURL`),
/// three optional attributes, so a store of version 9 migrates with one lightweight stage and every
/// existing bean reads as having none (nil): it shows as before.
///
/// As in versions 5 to 7, the models related to the changed one are listed again (here
/// `StoredShelfEntry` and `StoredBrew`, unchanged, for their relationships to the bean); the other
/// models are those of versions 1 to 9, unchanged.
enum CupmarkSchemaV10: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(10, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, CupmarkSchemaV3.StoredRecipe.self,
            CupmarkSchemaV1.StoredProfile.self, CupmarkSchemaV1.OutboxOperation.self, CupmarkSchemaV2.QueuedLabelPhoto.self,
            CupmarkSchemaV4.StoredBrewPhoto.self, CupmarkSchemaV8.PrivateNote.self, CupmarkSchemaV9.OwnBagText.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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

        /// `catalogue_coffee` (version 10, M7-T26, ADR 0067 point 3): the catalogue coffee the bean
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
        /// `finished` (version 5, M2-T67, ADR 0038): the bag is finished and no longer on the
        /// shelf. Set by hand only (`AccountStore.setFinished`). An entry of an older store, and
        /// a server value without the field, read as false. Always sent as a boolean.
        var finished: Bool = false
        /// `position` (version 6, M2-T78, ADR 0041): the bag's place in the user's order of the
        /// current bags, lower is earlier; nil for a finished bag and for a bag never ordered (an
        /// entry of an older store, a server value without the field). Read through
        /// `AccountStore.currentShelfEntriesInOrder()`, never as a sort key alone. Always sent
        /// as it is (a PUT is a full replace).
        var position: Int?
        /// `attribute_overrides` (version 7, M2-T104, ADR 0052): the user's own species, origin,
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
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?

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
            self.ratingData = nil
        }
    }
}

/// Version 11 of the local schema (M9-T4, ADR 0071): `StoredBrew` and `StoredRecipe` gain the two
/// machine wheels (`machineStrengthID`, `machineAmountID`), both optional, so a store of version 10
/// migrates with one lightweight stage and every existing brew and recipe reads as having none
/// (nil): a fully automatic brew logged in grams keeps its grams and shows as before.
///
/// As in version 3, `StoredBean` and `StoredShelfEntry` change nothing but are listed again for
/// their relationships to the brew; the other models are those of versions 1 to 9, unchanged.
enum CupmarkSchemaV11: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(11, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, StoredRecipe.self,
            CupmarkSchemaV1.StoredProfile.self, CupmarkSchemaV1.OutboxOperation.self, CupmarkSchemaV2.QueuedLabelPhoto.self,
            CupmarkSchemaV4.StoredBrewPhoto.self, CupmarkSchemaV8.PrivateNote.self, CupmarkSchemaV9.OwnBagText.self,
        ]
    }

    /// A catalogue bean the user has on a shelf entry or has scanned (API `Bean`), or a bean
    /// picked from lists on the device and not yet created (API `BeanCreate`).
    @Model
    final class StoredBean {
        /// The only unique attribute: the outbox (M2-T16) finds items by it.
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

        /// `catalogue_coffee` (version 10, M7-T26, ADR 0067 point 3): the catalogue coffee the bean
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
        /// `finished` (version 5, M2-T67, ADR 0038): the bag is finished and no longer on the
        /// shelf. Set by hand only (`AccountStore.setFinished`). An entry of an older store, and
        /// a server value without the field, read as false. Always sent as a boolean.
        var finished: Bool = false
        /// `position` (version 6, M2-T78, ADR 0041): the bag's place in the user's order of the
        /// current bags, lower is earlier; nil for a finished bag and for a bag never ordered (an
        /// entry of an older store, a server value without the field). Read through
        /// `AccountStore.currentShelfEntriesInOrder()`, never as a sort key alone. Always sent
        /// as it is (a PUT is a full replace).
        var position: Int?
        /// `attribute_overrides` (version 7, M2-T104, ADR 0052): the user's own species, origin,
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
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?
        /// `machine_strength`, a contract id of the list of that name (version 11, M9-T4, ADR 0071;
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

    /// A saved set of brew parameters (API `RecipeInput` / `Recipe`).
    @Model
    final class StoredRecipe {
        @Attribute(.unique) var localID: UUID = UUID()
        /// `recipe_id`.
        var serverID: String?
        var vocabularyVersion: Int = Vocabulary.version
        var syncStateRaw: String = SyncState.pendingCreate.rawValue
        /// A `SyncIssue` raw value, nil while the item has none.
        var syncIssueRaw: String?
        /// When the recipe was made on this device; recipes list newest first.
        var createdAt: Date = Date.now

        var methodID: String = ""
        var doseDg: Int?
        var waterG: Int?
        var waterTempC: Int?
        var waterTempSpecialID: String?
        var brewTimeS: Int?
        var grindNormalised: Double?
        var waterTypeID: String?
        var milkID: String?
        /// `grinder`, a contract id (vocabulary v3 on, M2-T26).
        var grinderID: String?
        /// `grind_setting`, on the scale of the grinder.
        var grindSetting: Double?
        /// `machine_strength`, a contract id of the list of that name (version 11, M9-T4, ADR 0071;
        /// vocabulary v7 on): the strength wheel of a fully automatic or pod machine. Nil for every
        /// other recipe and for every recipe of an older store.
        var machineStrengthID: String?
        /// `machine_amount`, a contract id of the list of that name: the amount wheel.
        var machineAmountID: String?

        init(
            localID: UUID = UUID(),
            serverID: String? = nil,
            vocabularyVersion: Int = Vocabulary.version,
            methodID: String,
            createdAt: Date = Date.now
        ) {
            self.localID = localID
            self.serverID = serverID
            self.vocabularyVersion = vocabularyVersion
            self.syncStateRaw = SyncState.pendingCreate.rawValue
            self.syncIssueRaw = nil
            self.createdAt = createdAt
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
        }
    }
}

/// Version 12 of the local schema (M7-T144): version 11's models, unchanged, and `LocalOnlyMark`, the flag of an item that
/// stays on the device and is never queued for the server (the test data of a TestFlight build). The mark names its item
/// by the item's `localID`, not by a relationship, so no model of version 11 changes its hash, and a store written by
/// version 11 migrates with one lightweight stage that only adds the new entity. The model and its rules are in
/// `Store/LocalOnlyMarkModel.swift`.
enum CupmarkSchemaV12: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(12, 0, 0) }

    static var models: [any PersistentModel.Type] {
        CupmarkSchemaV11.models + [LocalOnlyMark.self]
    }
}

/// Version 13 of the local schema (M19-T61, M19-T64, ADR 0101): version 12's models, with two changes.
/// - `OutboxOperation` gains `idempotencyKey`, the UUID sent as the `Idempotency-Key` header of a create; made once when
///   the create is first sent and kept, so a repeat after a lost answer sends the same key (M19-T64). Optional, nil on
///   every operation of an older store.
/// - `StoredSyncCursor` is new: the change cursor of one list (`GET /shelf`, `/brews`, `/recipes`) and when that list
///   was last pulled in full (M19-T61). It belongs to the account's store, so it goes with the store, and the host
///   removes it when the account is left (`SyncHost.switchTo(_:)`).
///
/// An optional attribute and a new entity: a store written by version 12 migrates with one lightweight stage. No other
/// model changes (none has a relationship to the outbox). The cursor model and its rules are in
/// `Store/SyncCursorModel.swift`.
enum CupmarkSchemaV13: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(13, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            CupmarkSchemaV11.StoredBean.self, CupmarkSchemaV11.StoredShelfEntry.self, CupmarkSchemaV11.StoredBrew.self,
            CupmarkSchemaV11.StoredRecipe.self, CupmarkSchemaV1.StoredProfile.self, OutboxOperation.self,
            CupmarkSchemaV2.QueuedLabelPhoto.self, CupmarkSchemaV4.StoredBrewPhoto.self, CupmarkSchemaV8.PrivateNote.self,
            CupmarkSchemaV9.OwnBagText.self, CupmarkSchemaV12.LocalOnlyMark.self, StoredSyncCursor.self,
        ]
    }

    /// One local write that still has to reach the server (M2-T16, ADR 0025). Version 1's model and `idempotencyKey`.
    @Model
    final class OutboxOperation {
        /// The order of the operations of this store: lower goes first. Not unique on
        /// purpose; SwiftData would make a duplicate an upsert.
        var sequence: Int = 0
        /// An `OutboxResource` raw value.
        var resourceRaw: String = ""
        /// An `OutboxAction` raw value.
        var actionRaw: String = ""
        /// The `localID` of the item.
        var localID: UUID = UUID()
        var createdAt: Date = Date.now
        /// How often it was sent. Counted before each send.
        var attemptCount: Int = 0
        /// Not sent again before this moment (backoff).
        var nextAttemptAt: Date = Date.distantPast
        /// True once the request may have reached the server without an answer that says
        /// what happened. A create with this flag is sent again with the same body and the same
        /// `idempotencyKey` (M19-T64, ADR 0101), so the server answers the first result.
        var sentWithoutAnswer: Bool = false
        /// The JSON body of the last send of a create, nil before. A repeat after a lost answer
        /// sends this body again, not the item's current values (an edit made since is queued as
        /// an update behind the create), because the server answers 409 to the same key with
        /// another body.
        var sentBody: Data?
        /// A parked operation failed for good and is never sent again; the item is flagged.
        var parked: Bool = false
        /// An `OutboxParkReason` raw value, nil unless parked.
        var parkReasonRaw: String?
        /// The `Idempotency-Key` of a create (a UUID in text form, ADR 0101), nil until the create is first sent and
        /// for every other action. Never typed, never a user id, never shown.
        var idempotencyKey: String?

        init(sequence: Int, resourceRaw: String, actionRaw: String, localID: UUID, createdAt: Date = Date.now) {
            self.sequence = sequence
            self.resourceRaw = resourceRaw
            self.actionRaw = actionRaw
            self.localID = localID
            self.createdAt = createdAt
            self.attemptCount = 0
            self.nextAttemptAt = Date.distantPast
            self.sentWithoutAnswer = false
            self.sentBody = nil
            self.parked = false
            self.parkReasonRaw = nil
            self.idempotencyKey = nil
        }
    }
}

/// Migrations between local schema versions. A new version adds its schema to `schemas` and
/// a `MigrationStage` here.
enum CupmarkMigrationPlan: SchemaMigrationPlan {
    static var schemas: [any VersionedSchema.Type] {
        [
            CupmarkSchemaV1.self, CupmarkSchemaV2.self, CupmarkSchemaV3.self, CupmarkSchemaV4.self, CupmarkSchemaV5.self,
            CupmarkSchemaV6.self, CupmarkSchemaV7.self, CupmarkSchemaV8.self, CupmarkSchemaV9.self, CupmarkSchemaV10.self,
            CupmarkSchemaV11.self, CupmarkSchemaV12.self, CupmarkSchemaV13.self,
        ]
    }

    /// Version 1 to 2 adds an entity and changes none: lightweight. Version 2 to 3 adds two
    /// optional attributes to two entities: lightweight. Version 3 to 4 adds an entity and
    /// changes none: lightweight. Version 4 to 5 adds one attribute with a default value
    /// (`StoredShelfEntry.finished`, false): lightweight. Version 5 to 6 adds one optional
    /// attribute (`StoredShelfEntry.position`, nil): lightweight. Version 6 to 7 adds one optional
    /// attribute (`StoredShelfEntry.attributeOverridesData`, nil): lightweight. Version 7 to 8 adds
    /// an entity (`PrivateNote`) and changes none: lightweight. Version 8 to 9 adds an entity
    /// (`OwnBagText`) and changes none: lightweight. Version 9 to 10 adds three optional attributes
    /// to one entity (`StoredBean.catalogueCoffeeID`, `catalogueCoffeeName`, `catalogueCoffeeURL`,
    /// nil): lightweight. Version 10 to 11 adds two optional attributes to two entities
    /// (`machineStrengthID` and `machineAmountID` of `StoredBrew` and `StoredRecipe`, nil): lightweight. Version 11 to 12
    /// adds an entity (`LocalOnlyMark`) and changes none: lightweight. Version 12 to 13 adds one optional attribute
    /// (`OutboxOperation.idempotencyKey`, nil) and an entity (`StoredSyncCursor`): lightweight.
    static var stages: [MigrationStage] {
        [
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV1.self, toVersion: CupmarkSchemaV2.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV2.self, toVersion: CupmarkSchemaV3.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV3.self, toVersion: CupmarkSchemaV4.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV4.self, toVersion: CupmarkSchemaV5.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV5.self, toVersion: CupmarkSchemaV6.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV6.self, toVersion: CupmarkSchemaV7.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV7.self, toVersion: CupmarkSchemaV8.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV8.self, toVersion: CupmarkSchemaV9.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV9.self, toVersion: CupmarkSchemaV10.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV10.self, toVersion: CupmarkSchemaV11.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV11.self, toVersion: CupmarkSchemaV12.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV12.self, toVersion: CupmarkSchemaV13.self),
        ]
    }
}

// The current models. A new schema version moves these aliases; version 3 (M2-T26) changed
// `StoredBrew` and `StoredRecipe`, and listed `StoredBean` and `StoredShelfEntry` again for
// their relationships. The profile and the outbox are still version 1's, the label photo
// queue version 2's. Version 4 (M2-T42) changes none of them and adds the brew photo, so
// only that alias is new and the others stay where they are. Version 5 (M2-T67) changes
// `StoredShelfEntry` and lists `StoredBean` and `StoredBrew` again for their relationships, so
// those three aliases move to it. Version 6 (M2-T78) does the same for `position`, version 7
// (M2-T104) for `attributeOverridesData`. Version 8 (M4-T19) changes none of them and adds the
// private note, so only that alias is new; version 9 (M2-T128) likewise adds the bag texts.
// Version 10 (M7-T26) changes `StoredBean` and lists `StoredShelfEntry` and `StoredBrew` again for
// their relationships, so those three aliases move to it. Version 11 (M9-T4) changes `StoredBrew`
// and `StoredRecipe` (the machine wheels) and lists `StoredBean` and `StoredShelfEntry` again for
// their relationships, so those four aliases move to it. Version 12 (M7-T144) changes none of them and adds the
// local-only mark, so only that alias is new. Version 13 (M19-T61, M19-T64) changes `OutboxOperation` (the idempotency
// key) and adds the sync cursor, so those two aliases move to it.
typealias StoredBean = CupmarkSchemaV11.StoredBean
typealias StoredShelfEntry = CupmarkSchemaV11.StoredShelfEntry
typealias StoredBrew = CupmarkSchemaV11.StoredBrew
typealias StoredRecipe = CupmarkSchemaV11.StoredRecipe
typealias StoredProfile = CupmarkSchemaV1.StoredProfile
typealias OutboxOperation = CupmarkSchemaV13.OutboxOperation
typealias QueuedLabelPhoto = CupmarkSchemaV2.QueuedLabelPhoto
typealias StoredBrewPhoto = CupmarkSchemaV4.StoredBrewPhoto
typealias PrivateNote = CupmarkSchemaV8.PrivateNote
typealias OwnBagText = CupmarkSchemaV9.OwnBagText
typealias LocalOnlyMark = CupmarkSchemaV12.LocalOnlyMark
typealias StoredSyncCursor = CupmarkSchemaV13.StoredSyncCursor
