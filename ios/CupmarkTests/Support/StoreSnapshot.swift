import Foundation
import SwiftData
import XCTest
@testable import Cupmark

/// Every stored attribute and relationship of every model of a store, read through one `ModelContext`, as text.
///
/// Written by hand from the schema, not from the store's write code, so it stays a check from the outside: a test that
/// compares two snapshots keeps its meaning however a failed write leaves the store as it was.
/// `RollbackPinTests.testTheSnapshotReadsEveryStoredProperty` checks that the names below are exactly the schema's.
///
/// A to-one relationship is the target's local id; a to-many one is the sorted list of the targets' local ids with
/// duplicates kept, so a target listed twice shows. A model is keyed by its type and the key the app finds it by.
@MainActor
enum StoreSnapshot {
    typealias Values = [String: String]

    /// The stored properties, by entity name, that `take` reads.
    static let properties: [String: Set<String>] = [
        "StoredBean": [
            "localID", "serverID", "vocabularyVersion", "syncStateRaw", "syncIssueRaw", "barcode", "verified",
            "openFoodFactsMatch", "openFoodFactsConfirmed", "hasOpenFoodFactsProduct", "openFoodFactsName",
            "openFoodFactsBrand", "openFoodFactsImageID", "pickedProcessID", "pickedRoastLevelID", "pickedOriginID",
            "pickedSpeciesID", "pickedVarietyID", "operatorProcessID", "operatorRoastLevelID", "operatorOriginID",
            "operatorSpeciesID", "operatorVarietyID", "catalogueCoffeeID", "catalogueCoffeeName", "catalogueCoffeeURL",
            "curatedName", "curatedMakerID", "curatedMaker", "curatedImageID", "curatedRevision", "shelfEntries",
        ],
        "StoredShelfEntry": [
            "localID", "serverID", "vocabularyVersion", "syncStateRaw", "syncIssueRaw", "createdAt", "bean",
            "purchaseDateRaw", "roastDateRaw", "bagSizeID", "priceBandID", "finished", "finishedDateRaw", "position",
            "attributeOverridesData", "brews",
        ],
        "StoredBrew": [
            "localID", "serverID", "vocabularyVersion", "syncStateRaw", "syncIssueRaw", "shelfEntry",
            "brewedAtMilliseconds", "methodID", "doseDg", "waterG", "waterTempC", "waterTempSpecialID", "brewTimeS",
            "grindNormalised", "waterTypeID", "milkID", "grinderID", "grindSetting", "machineStrengthID",
            "machineAmountID", "ratingData",
        ],
        "StoredRecipe": [
            "localID", "serverID", "vocabularyVersion", "syncStateRaw", "syncIssueRaw", "createdAt", "methodID", "doseDg",
            "waterG", "waterTempC", "waterTempSpecialID", "brewTimeS", "grindNormalised", "waterTypeID", "milkID",
            "grinderID", "grindSetting", "machineStrengthID", "machineAmountID",
        ],
        "StoredProfile": [
            "localID", "vocabularyVersion", "syncStateRaw", "syncIssueRaw", "localeID", "contributeToAggregates", "sharingOptOut",
            "contributeShelfStatistics", "aiCoach", "coachReview", "contributeRoasterTalks", "offers", "agreementsVersion",
            "aiTermsVersion", "answeredAt", "aiTermsAt",
        ],
        "OutboxOperation": [
            "sequence", "resourceRaw", "actionRaw", "localID", "createdAt", "attemptCount", "nextAttemptAt",
            "sentWithoutAnswer", "sentBody", "parked", "parkReasonRaw", "idempotencyKey",
        ],
        "QueuedLabelPhoto": ["localID", "beanLocalID", "fileName", "createdAt", "jobData", "attemptCount", "nextAttemptAt"],
        "StoredBrewPhoto": ["localID", "brewLocalID", "fileName", "createdAt"],
        "PrivateNote": ["localID", "kindRaw", "subjectKey", "text", "createdAt", "updatedAt"],
        "OwnBagText": ["localID", "shelfEntryLocalID", "name", "maker"],
        "LocalOnlyMark": ["localID", "tagRaw"],
        "StoredSyncCursor": ["listRaw", "cursor", "fullPullAt"],
    ]

    /// Every model `context` fetches, by "<entity> <key>", with every stored property as text. Nonisolated: it reads
    /// only `context`, on the actor that owns it (a store hook reads the disk on a sync actor).
    nonisolated static func take(_ context: ModelContext) throws -> [String: Values] {
        var result: [String: Values] = [:]
        func add(_ entity: String, _ key: String, _ values: Values) {
            let name = "\(entity) \(key)"
            XCTAssertNil(result[name], "\(name) is listed twice")
            result[name] = values
        }
        for bean in try context.fetch(FetchDescriptor<StoredBean>()) {
            add("StoredBean", bean.localID.uuidString, [
                "localID": text(bean.localID),
                "serverID": text(bean.serverID),
                "vocabularyVersion": text(bean.vocabularyVersion),
                "syncStateRaw": text(bean.syncStateRaw),
                "syncIssueRaw": text(bean.syncIssueRaw),
                "barcode": text(bean.barcode),
                "verified": text(bean.verified),
                "openFoodFactsMatch": text(bean.openFoodFactsMatch),
                "openFoodFactsConfirmed": text(bean.openFoodFactsConfirmed),
                "hasOpenFoodFactsProduct": text(bean.hasOpenFoodFactsProduct),
                "openFoodFactsName": text(bean.openFoodFactsName),
                "openFoodFactsBrand": text(bean.openFoodFactsBrand),
                "openFoodFactsImageID": text(bean.openFoodFactsImageID),
                "pickedProcessID": text(bean.pickedProcessID),
                "pickedRoastLevelID": text(bean.pickedRoastLevelID),
                "pickedOriginID": text(bean.pickedOriginID),
                "pickedSpeciesID": text(bean.pickedSpeciesID),
                "pickedVarietyID": text(bean.pickedVarietyID),
                "operatorProcessID": text(bean.operatorProcessID),
                "operatorRoastLevelID": text(bean.operatorRoastLevelID),
                "operatorOriginID": text(bean.operatorOriginID),
                "operatorSpeciesID": text(bean.operatorSpeciesID),
                "operatorVarietyID": text(bean.operatorVarietyID),
                "catalogueCoffeeID": text(bean.catalogueCoffeeID),
                "catalogueCoffeeName": text(bean.catalogueCoffeeName),
                "catalogueCoffeeURL": text(bean.catalogueCoffeeURL),
                "curatedName": text(bean.curatedName),
                "curatedMakerID": text(bean.curatedMakerID),
                "curatedMaker": text(bean.curatedMaker),
                "curatedImageID": text(bean.curatedImageID),
                "curatedRevision": text(bean.curatedRevision),
                "shelfEntries": ids(bean.shelfEntries.map(\.localID)),
            ])
        }
        for entry in try context.fetch(FetchDescriptor<StoredShelfEntry>()) {
            add("StoredShelfEntry", entry.localID.uuidString, [
                "localID": text(entry.localID),
                "serverID": text(entry.serverID),
                "vocabularyVersion": text(entry.vocabularyVersion),
                "syncStateRaw": text(entry.syncStateRaw),
                "syncIssueRaw": text(entry.syncIssueRaw),
                "createdAt": text(entry.createdAt),
                "bean": text(entry.bean?.localID),
                "purchaseDateRaw": text(entry.purchaseDateRaw),
                "roastDateRaw": text(entry.roastDateRaw),
                "bagSizeID": text(entry.bagSizeID),
                "priceBandID": text(entry.priceBandID),
                "finished": text(entry.finished),
                "finishedDateRaw": text(entry.finishedDateRaw),
                "position": text(entry.position),
                "attributeOverridesData": text(entry.attributeOverridesData),
                "brews": ids(entry.brews.map(\.localID)),
            ])
        }
        for brew in try context.fetch(FetchDescriptor<StoredBrew>()) {
            add("StoredBrew", brew.localID.uuidString, [
                "localID": text(brew.localID),
                "serverID": text(brew.serverID),
                "vocabularyVersion": text(brew.vocabularyVersion),
                "syncStateRaw": text(brew.syncStateRaw),
                "syncIssueRaw": text(brew.syncIssueRaw),
                "shelfEntry": text(brew.shelfEntry?.localID),
                "brewedAtMilliseconds": text(brew.brewedAtMilliseconds),
                "methodID": text(brew.methodID),
                "doseDg": text(brew.doseDg),
                "waterG": text(brew.waterG),
                "waterTempC": text(brew.waterTempC),
                "waterTempSpecialID": text(brew.waterTempSpecialID),
                "brewTimeS": text(brew.brewTimeS),
                "grindNormalised": text(brew.grindNormalised),
                "waterTypeID": text(brew.waterTypeID),
                "milkID": text(brew.milkID),
                "grinderID": text(brew.grinderID),
                "grindSetting": text(brew.grindSetting),
                "machineStrengthID": text(brew.machineStrengthID),
                "machineAmountID": text(brew.machineAmountID),
                "ratingData": text(brew.ratingData),
            ])
        }
        for recipe in try context.fetch(FetchDescriptor<StoredRecipe>()) {
            add("StoredRecipe", recipe.localID.uuidString, [
                "localID": text(recipe.localID),
                "serverID": text(recipe.serverID),
                "vocabularyVersion": text(recipe.vocabularyVersion),
                "syncStateRaw": text(recipe.syncStateRaw),
                "syncIssueRaw": text(recipe.syncIssueRaw),
                "createdAt": text(recipe.createdAt),
                "methodID": text(recipe.methodID),
                "doseDg": text(recipe.doseDg),
                "waterG": text(recipe.waterG),
                "waterTempC": text(recipe.waterTempC),
                "waterTempSpecialID": text(recipe.waterTempSpecialID),
                "brewTimeS": text(recipe.brewTimeS),
                "grindNormalised": text(recipe.grindNormalised),
                "waterTypeID": text(recipe.waterTypeID),
                "milkID": text(recipe.milkID),
                "grinderID": text(recipe.grinderID),
                "grindSetting": text(recipe.grindSetting),
                "machineStrengthID": text(recipe.machineStrengthID),
                "machineAmountID": text(recipe.machineAmountID),
            ])
        }
        for profile in try context.fetch(FetchDescriptor<StoredProfile>()) {
            add("StoredProfile", profile.localID.uuidString, [
                "localID": text(profile.localID),
                "vocabularyVersion": text(profile.vocabularyVersion),
                "syncStateRaw": text(profile.syncStateRaw),
                "syncIssueRaw": text(profile.syncIssueRaw),
                "localeID": text(profile.localeID),
                "contributeToAggregates": text(profile.contributeToAggregates),
                "sharingOptOut": text(profile.sharingOptOut),
                "contributeShelfStatistics": text(profile.contributeShelfStatistics),
                "aiCoach": text(profile.aiCoach),
                "coachReview": text(profile.coachReview),
                "contributeRoasterTalks": text(profile.contributeRoasterTalks),
                "offers": text(profile.offers),
                "agreementsVersion": text(profile.agreementsVersion),
                "aiTermsVersion": text(profile.aiTermsVersion),
                "answeredAt": text(profile.answeredAt),
                "aiTermsAt": text(profile.aiTermsAt),
            ])
        }
        for operation in try context.fetch(FetchDescriptor<OutboxOperation>()) {
            add("OutboxOperation", "\(operation.sequence) \(operation.localID.uuidString)", [
                "sequence": text(operation.sequence),
                "resourceRaw": text(operation.resourceRaw),
                "actionRaw": text(operation.actionRaw),
                "localID": text(operation.localID),
                "createdAt": text(operation.createdAt),
                "attemptCount": text(operation.attemptCount),
                "nextAttemptAt": text(operation.nextAttemptAt),
                "sentWithoutAnswer": text(operation.sentWithoutAnswer),
                "sentBody": text(operation.sentBody),
                "parked": text(operation.parked),
                "parkReasonRaw": text(operation.parkReasonRaw),
                "idempotencyKey": text(operation.idempotencyKey),
            ])
        }
        for photo in try context.fetch(FetchDescriptor<QueuedLabelPhoto>()) {
            add("QueuedLabelPhoto", photo.localID.uuidString, [
                "localID": text(photo.localID),
                "beanLocalID": text(photo.beanLocalID),
                "fileName": text(photo.fileName),
                "createdAt": text(photo.createdAt),
                "jobData": text(photo.jobData),
                "attemptCount": text(photo.attemptCount),
                "nextAttemptAt": text(photo.nextAttemptAt),
            ])
        }
        for photo in try context.fetch(FetchDescriptor<StoredBrewPhoto>()) {
            add("StoredBrewPhoto", photo.localID.uuidString, [
                "localID": text(photo.localID),
                "brewLocalID": text(photo.brewLocalID),
                "fileName": text(photo.fileName),
                "createdAt": text(photo.createdAt),
            ])
        }
        for note in try context.fetch(FetchDescriptor<PrivateNote>()) {
            add("PrivateNote", note.localID.uuidString, [
                "localID": text(note.localID),
                "kindRaw": text(note.kindRaw),
                "subjectKey": text(note.subjectKey),
                "text": text(note.text),
                "createdAt": text(note.createdAt),
                "updatedAt": text(note.updatedAt),
            ])
        }
        for texts in try context.fetch(FetchDescriptor<OwnBagText>()) {
            add("OwnBagText", texts.localID.uuidString, [
                "localID": text(texts.localID),
                "shelfEntryLocalID": text(texts.shelfEntryLocalID),
                "name": text(texts.name),
                "maker": text(texts.maker),
            ])
        }
        for mark in try context.fetch(FetchDescriptor<LocalOnlyMark>()) {
            add("LocalOnlyMark", mark.localID.uuidString, [
                "localID": text(mark.localID),
                "tagRaw": text(mark.tagRaw),
            ])
        }
        for record in try context.fetch(FetchDescriptor<StoredSyncCursor>()) {
            add("StoredSyncCursor", record.listRaw, [
                "listRaw": text(record.listRaw),
                "cursor": text(record.cursor),
                "fullPullAt": text(record.fullPullAt),
            ])
        }
        return result
    }

    /// The models as they are on disk: read through a fresh context on `store`'s container.
    static func saved(_ store: AccountStore) throws -> [String: Values] {
        try saved(store.container)
    }

    /// The models as they are on disk in `container`: for a store hook (`@Sendable`), which holds the container,
    /// not the store.
    nonisolated static func saved(_ container: ModelContainer) throws -> [String: Values] {
        let context = ModelContext(container)
        context.autosaveEnabled = false
        return try withExtendedLifetime(context) {
            try take(context)
        }
    }

    /// The models as the store's own context holds them (the instances the screens and the engine hold).
    static func live(_ store: AccountStore) throws -> [String: Values] {
        try take(store.context)
    }

    /// One failure per property that differs, naming the model and the property, with both values.
    static func assertEqual(
        _ actual: [String: Values],
        _ expected: [String: Values],
        _ label: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        for name in Set(actual.keys).union(expected.keys).sorted() {
            guard let now = actual[name] else {
                XCTFail("\(label): \(name) is gone", file: file, line: line)
                continue
            }
            guard let before = expected[name] else {
                XCTFail("\(label): \(name) is new: \(now)", file: file, line: line)
                continue
            }
            for property in Set(now.keys).union(before.keys).sorted() where now[property] != before[property] {
                XCTFail(
                    "\(label): \(name).\(property) was \(before[property] ?? "missing"), is \(now[property] ?? "missing")",
                    file: file,
                    line: line
                )
            }
        }
    }

    private nonisolated static func text(_ value: Any?) -> String {
        guard let value else {
            return "nil"
        }
        switch value {
        case let data as Data:
            return "data \(data.base64EncodedString())"
        case let date as Date:
            return "date \(date.timeIntervalSinceReferenceDate)"
        case let id as UUID:
            return id.uuidString
        default:
            return "\(value)"
        }
    }

    private nonisolated static func ids(_ list: [UUID]) -> String {
        "[" + list.map(\.uuidString).sorted().joined(separator: ",") + "]"
    }
}
