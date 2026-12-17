import Foundation
import SwiftData

// Version 14 of the local schema (ADR 0102 point 2): the baseline's models, with one change. `StoredProfile` gains the
// optional `sharingOptOut`, a subscriber's choice to keep their ratings out of the combined numbers. It is nil on every
// profile of an older store and read as false, so a store written by version 13 migrates with one lightweight stage:
// every stored value, `contributeToAggregates` included, is carried over as it is. No other model changes, so the
// other models stay the baseline's and keep their hash.

/// Version 14: version 13's models with the new `StoredProfile` in place of the old one.
enum CupmarkSchemaV14: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(14, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            CupmarkSchemaV13.StoredBean.self, CupmarkSchemaV13.StoredShelfEntry.self, CupmarkSchemaV13.StoredBrew.self,
            CupmarkSchemaV13.StoredRecipe.self, StoredProfile.self, CupmarkSchemaV13.OutboxOperation.self,
            CupmarkSchemaV13.QueuedLabelPhoto.self, CupmarkSchemaV13.StoredBrewPhoto.self, CupmarkSchemaV13.PrivateNote.self,
            CupmarkSchemaV13.OwnBagText.self, CupmarkSchemaV13.LocalOnlyMark.self, CupmarkSchemaV13.StoredSyncCursor.self,
        ]
    }

    /// The user's profile (API `Profile`): one per store. The API addresses it as `/profile` through the token and gives
    /// it no id, so it has a `localID` but no `serverID`; `syncState` says whether the server has the current values.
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
        /// `consent.sharing_opt_out` (ADR 0102): nil on every profile that never had it, which reads as false. Not read
        /// or written by any screen or by sync while the build switch is off.
        var sharingOptOut: Bool?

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
            self.sharingOptOut = nil
        }

        /// The opt-out as a plain flag: an absent value is false.
        var isSharingOptedOut: Bool {
            get { sharingOptOut ?? false }
            set { sharingOptOut = newValue }
        }
    }
}

/// Migrations between local schema versions. A new version adds its schema to `schemas` and a `MigrationStage` here.
enum CupmarkMigrationPlan: SchemaMigrationPlan {
    static var schemas: [any VersionedSchema.Type] {
        [CupmarkSchemaV13.self, CupmarkSchemaV14.self]
    }

    /// Version 13 to 14 adds one optional attribute (`StoredProfile.sharingOptOut`, nil): lightweight.
    static var stages: [MigrationStage] {
        [MigrationStage.lightweight(fromVersion: CupmarkSchemaV13.self, toVersion: CupmarkSchemaV14.self)]
    }
}
