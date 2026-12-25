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
// - `syncIssueRaw` holds a `SyncIssue` raw value, nil while nothing went wrong (M2-T16).
//
// Device-only models (the brew photo, ADR 0033; the private note, ADR 0044; the bag's own
// texts, ADR 0058; the local-only mark, ADR 0091; the sync cursor, ADR 0101) are never synced,
// so the rules about `serverID`, `syncStateRaw` and `vocabularyVersion` do not apply to them.
//
// One baseline (M19-T83, ADR 0025 addendum 2026-12-15). Versions 1 to 13 were squashed into
// this one schema before the public launch: it is version 13, unchanged, so every model keeps
// its entity name, attributes and hash, and a store written by version 13 opens as it is. An
// older store (versions 1 to 12, only on development and TestFlight devices) is migrated by
// SwiftData from the model kept in the store file when it can be, and otherwise reset by
// `StoreOpening` (the local copy only; the next pull fetches the server's data again).
//
// Version 14 (`StoreSchemaV14.swift`, ADR 0102) changes `StoredProfile` only, and version 15 (`StoreSchemaV15.swift`,
// ADR 0086) `StoredShelfEntry` only (with copies of the bean and brew that point to it), version 16
// (`StoreSchemaV16.swift`, ADR 0086) `StoredProfile` again, version 17 (`StoreSchemaV17.swift`, ADR 0078) `StoredProfile`
// once more, version 18 (`StoreSchemaV18.swift`, ADR 0112 to 0114) `StoredProfile` again, and version 19
// (`StoreSchemaV19.swift`, ADR 0069) `StoredBean` (with copies of the shelf entry and brew); this file keeps the
// baseline's copies, which the migrations need.

/// The baseline of the local schema (version 13, M19-T83). The models of `Store/PrivateNoteModel.swift`,
/// `Store/BagTextModel.swift`, `Store/LocalOnlyMarkModel.swift` and `Store/SyncCursorModel.swift` belong to it too.
enum CupmarkSchemaV13: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(13, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            StoredBean.self, StoredShelfEntry.self, StoredBrew.self, StoredRecipe.self, StoredProfile.self,
            OutboxOperation.self, QueuedLabelPhoto.self, StoredBrewPhoto.self, PrivateNote.self, OwnBagText.self,
            LocalOnlyMark.self, StoredSyncCursor.self,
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

// The current models, by their plain names.
typealias StoredBean = CupmarkSchemaV19.StoredBean
typealias StoredShelfEntry = CupmarkSchemaV19.StoredShelfEntry
typealias StoredBrew = CupmarkSchemaV19.StoredBrew
typealias StoredRecipe = CupmarkSchemaV13.StoredRecipe
typealias StoredProfile = CupmarkSchemaV18.StoredProfile
typealias OutboxOperation = CupmarkSchemaV13.OutboxOperation
typealias QueuedLabelPhoto = CupmarkSchemaV13.QueuedLabelPhoto
typealias StoredBrewPhoto = CupmarkSchemaV13.StoredBrewPhoto
typealias PrivateNote = CupmarkSchemaV13.PrivateNote
typealias OwnBagText = CupmarkSchemaV13.OwnBagText
typealias LocalOnlyMark = CupmarkSchemaV13.LocalOnlyMark
typealias StoredSyncCursor = CupmarkSchemaV13.StoredSyncCursor
