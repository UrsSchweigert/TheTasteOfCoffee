import Foundation
import SwiftData

// Version 17 of the local schema (ADR 0078 point 10 and its addendum of 2026-12-09 section 7): version 16's models, with
// one change. `StoredProfile` gains the optional `aiCoach` and `coachReview`, the person's own consent to the AI coach and
// to the operator's review of their coaching sessions. Both are nil on every profile of an older store and read as false:
// never pre-set, and never derived from another consent. A store written by version 16 migrates with one lightweight
// stage and every stored value is carried over as it is. The profile has no relationship, so no other model is copied:
// every other model stays the baseline's or version 15's and keeps its hash.

/// Version 17: version 16's models with the new `StoredProfile` in place of version 16's.
enum CupmarkSchemaV17: VersionedSchema {
    static var versionIdentifier: Schema.Version { Schema.Version(17, 0, 0) }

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
        /// `consent.ai_coach` (ADR 0078 point 10): nil on every profile that never had it, which reads as false. Set only
        /// by the person's own choice or taken from the server; the server refuses every coach request without it.
        var aiCoach: Bool?
        /// `consent.coach_review` (ADR 0078 addendum 2026-12-09 section 7): nil on every profile that never had it, which
        /// reads as false. A separate consent, never set from or setting `aiCoach`.
        var coachReview: Bool?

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
            self.aiCoach = nil
            self.coachReview = nil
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

        /// The coach consent as a plain flag: an absent value is false.
        var isUsingAICoach: Bool {
            get { aiCoach ?? false }
            set { aiCoach = newValue }
        }

        /// The session-review consent as a plain flag: an absent value is false.
        var isAllowingCoachReview: Bool {
            get { coachReview ?? false }
            set { coachReview = newValue }
        }
    }
}

/// Migrations between local schema versions. A new version adds its schema to `schemas` and a `MigrationStage` here.
enum CupmarkMigrationPlan: SchemaMigrationPlan {
    static var schemas: [any VersionedSchema.Type] {
        [CupmarkSchemaV13.self, CupmarkSchemaV14.self, CupmarkSchemaV15.self, CupmarkSchemaV16.self, CupmarkSchemaV17.self]
    }

    /// Version 13 to 14 adds one optional attribute (`StoredProfile.sharingOptOut`, nil), version 14 to 15 one more
    /// (`StoredShelfEntry.finishedDateRaw`, nil), version 15 to 16 one more (`StoredProfile.contributeShelfStatistics`,
    /// nil), and version 16 to 17 two more (`StoredProfile.aiCoach` and `coachReview`, nil): all lightweight.
    static var stages: [MigrationStage] {
        [
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV13.self, toVersion: CupmarkSchemaV14.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV14.self, toVersion: CupmarkSchemaV15.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV15.self, toVersion: CupmarkSchemaV16.self),
            MigrationStage.lightweight(fromVersion: CupmarkSchemaV16.self, toVersion: CupmarkSchemaV17.self),
        ]
    }
}
