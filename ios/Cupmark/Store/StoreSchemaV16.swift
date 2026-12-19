import Foundation
import SwiftData

// Version 16 of the local schema (ADR 0086 point 4): version 15's models, with one change. `StoredProfile` gains the
// optional `contributeShelfStatistics`, the person's own consent to the operator's shelf statistics. It is nil on every
// profile of an older store and read as false: never pre-set, and never derived from `contributeToAggregates`, which is a
// separate consent. A store written by version 15 migrates with one lightweight stage and every stored value is carried
// over as it is. The profile has no relationship, so no other model is copied: every other model stays the baseline's or
// version 15's and keeps its hash.

/// Version 16: version 15's models with the new `StoredProfile` in place of version 14's.
enum CupmarkSchemaV16: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(16, 0, 0) }

    static var models: [any PersistentModel.Type] {
        [
            CupmarkSchemaV15.StoredBean.self, CupmarkSchemaV15.StoredShelfEntry.self, CupmarkSchemaV15.StoredBrew.self,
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
        /// `consent.contribute_shelf_statistics` (ADR 0086 point 4): nil on every profile that never had it, which reads
        /// as false. Set only by the person's own choice; never set from, or setting, `contributeToAggregates`.
        var contributeShelfStatistics: Bool?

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
            self.contributeShelfStatistics = nil
        }

        /// The opt-out as a plain flag: an absent value is false.
        var isSharingOptedOut: Bool {
            get { sharingOptOut ?? false }
            set { sharingOptOut = newValue }
        }

        /// The shelf-statistics consent as a plain flag: an absent value is false.
        var isContributingShelfStatistics: Bool {
            get { contributeShelfStatistics ?? false }
            set { contributeShelfStatistics = newValue }
        }
    }
}
