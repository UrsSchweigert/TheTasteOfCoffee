import Foundation
import SwiftData

// The local-only mark (M7-T144, ADR 0091): a flag on a bean, a shelf entry or a brew that lives on this device only. The
// item has no server id, and nothing about it is ever queued: not its create, not an edit, not a delete (see
// `AccountStore+LocalOnly.swift`). It exists for the test data of a TestFlight build (`Settings/TestData/`).
//
// The mark names its item by the item's `localID` (which is also the mark's own `localID`, so an item has at most one),
// not by a relationship, so no model that sync reads changes. It holds no text, no server id and no vocabulary id; it is
// never sent, exported or pulled.

/// What a mark was made for. A raw value is stored, so a build that does not know a later tag still keeps the item
/// local-only (any mark counts).
enum LocalOnlyTag: String, CaseIterable, Sendable {
    /// Rows made by "Add test bags and brews" in Settings of a TestFlight build.
    case testData = "test_data"
}

extension CupmarkSchemaV12 {
    /// The flag of one local-only item (schema version 12).
    @Model
    final class LocalOnlyMark {
        /// The `localID` of the flagged item (`StoredBean`, `StoredShelfEntry` or `StoredBrew`).
        @Attribute(.unique) var localID: UUID = UUID()
        /// A `LocalOnlyTag` raw value.
        var tagRaw: String = LocalOnlyTag.testData.rawValue

        init(itemLocalID: UUID, tag: LocalOnlyTag) {
            self.localID = itemLocalID
            self.tagRaw = tag.rawValue
        }
    }
}

extension LocalOnlyMark {
    /// The tag; a raw value this build does not know reads as the test data tag, so the item stays local.
    var tag: LocalOnlyTag {
        LocalOnlyTag(rawValue: tagRaw) ?? .testData
    }
}

extension LocalOnlyMark: SavedValuesRestorable {
    static func savedCopy(of model: LocalOnlyMark, in context: ModelContext) throws -> LocalOnlyMark? {
        let localID = model.localID
        var descriptor = FetchDescriptor<LocalOnlyMark>(predicate: #Predicate<LocalOnlyMark> { mark in mark.localID == localID })
        descriptor.fetchLimit = 1
        return try context.fetch(descriptor).first
    }

    static var restoredProperties: [RestoredProperty<LocalOnlyMark>] {
        [
            .attribute("tagRaw", \.tagRaw),
        ]
    }
}
