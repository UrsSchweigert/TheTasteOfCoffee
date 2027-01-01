import Foundation

/// The files an account leaves on the device, removed after `DELETE /account` answered 204
/// (M2-T31):
///
/// - the account's store, `<stem>.store` with SwiftData's `-wal` and `-shm` files
///   (`StoreLocation`), which holds its data and its outbox;
/// - the account's label photo folder, `LabelPhotos/<account id>/`, with the `Queued` photos of
///   its label photo queue (`LabelPhotoFolders`, from the M2-T24 and M2-T25 reviews);
/// - the account's brew photo folder, `BrewPhotos/<account id>/` (`BrewPhotoFolders`, M2-T42,
///   ADR 0033), which only the device ever had;
/// - the cached catalogue images and any export file, which are not the account's alone but
///   were loaded with its token;
/// - the cached entitlement (`ServerEntitlementProvider`, M4-T18), the account's paid state;
/// - that the account has seen the welcome (`WelcomeSetting`, M2-T124, M14-T10);
/// - the held placement events (`PlacementEventBatcher`, M4-T28), which name no account but were to be sent with its
///   token;
/// - which sharing notice was seen (`SharingNoticeMarker`, ADR 0102), a phone-only marker;
/// - the freshness reminders and their setting (M12-T26), local notifications about its bags.
///
/// The private notes (M4-T19, ADR 0044) are in the store, so they go with its files.
///
/// Every step is safe to repeat: a file that is already gone is not an error, so a cleanup that
/// was interrupted is simply run again.
struct AccountLocalData: Sendable {
    let storesDirectory: URL
    let labelPhotos: LabelPhotoFolders
    let brewPhotos: BrewPhotoFolders
    let catalogueImages: URL?
    /// The kept looks of CoffeeDB pictures (M14-T59), a folder in Caches, nil when the system has none.
    let catalogueBagLooks: URL?
    /// The pictures of the deals' bags (ADR 0122), a folder in Caches, nil when the system has none.
    let dealPictures: URL?
    /// The kept list of the shop's barcodes (ADR 0127), a file in Caches, nil when the system has none.
    let offerCoffees: URL?
    let exports: ExportFileStore
    /// Forgets the cached entitlement; the app's defaults in the app, a recorder in tests.
    let forgetEntitlement: @Sendable () -> Void
    /// Where "the welcome was seen" is kept (M2-T124, M14-T10).
    let welcome: WelcomeSetting
    /// Forgets the held placement events (M4-T28); the app's defaults in the app, a recorder in tests.
    let forgetPlacementEvents: @Sendable () -> Void
    /// Forgets which sharing notice was seen (ADR 0102); the app's defaults in the app, a recorder in tests.
    let forgetSharingNotice: @Sendable () -> Void
    /// Removes the freshness reminders and forgets their setting (M12-T26); the system centre in the app, a recorder in
    /// tests.
    let forgetFreshnessReminders: @Sendable () -> Void
    /// Called with the store files of an account right before they are removed: does nothing in the app; tests check
    /// there that no file of them is open (ADR 0031).
    let willRemoveStoreFiles: @Sendable ([URL]) -> Void

    init(
        storesDirectory: URL = StoreLocation.defaultDirectory,
        labelPhotos: LabelPhotoFolders = .standard,
        brewPhotos: BrewPhotoFolders = .standard,
        catalogueImages: URL? = CatalogueImageCache.standardDirectory,
        catalogueBagLooks: URL? = CatalogueBagLookCache.standardDirectory,
        dealPictures: URL? = DealPictures.cacheDirectory,
        offerCoffees: URL? = OfferCoffeesList.standardFile,
        exports: ExportFileStore = ExportFileStore(),
        forgetEntitlement: @escaping @Sendable () -> Void = { ServerEntitlementProvider.forgetCachedEntitlement() },
        welcome: WelcomeSetting = .standard,
        forgetPlacementEvents: @escaping @Sendable () -> Void = { PlacementEventBatcher.forget() },
        forgetSharingNotice: @escaping @Sendable () -> Void = { SharingNoticeMarker.forget() },
        forgetFreshnessReminders: @escaping @Sendable () -> Void = { FreshnessReminderService.forgetAll() },
        willRemoveStoreFiles: @escaping @Sendable ([URL]) -> Void = { _ in }
    ) {
        self.willRemoveStoreFiles = willRemoveStoreFiles
        self.storesDirectory = storesDirectory
        self.labelPhotos = labelPhotos
        self.brewPhotos = brewPhotos
        self.catalogueImages = catalogueImages
        self.catalogueBagLooks = catalogueBagLooks
        self.dealPictures = dealPictures
        self.offerCoffees = offerCoffees
        self.exports = exports
        self.forgetEntitlement = forgetEntitlement
        self.welcome = welcome
        self.forgetPlacementEvents = forgetPlacementEvents
        self.forgetSharingNotice = forgetSharingNotice
        self.forgetFreshnessReminders = forgetFreshnessReminders
    }

    /// The suffixes of a store's files after `<stem>.store`.
    static let storeFileSuffixes = ["", "-wal", "-shm"]

    /// The store files of `account`, whether they exist or not.
    func storeFiles(of account: AccountID) throws -> [URL] {
        let name = try StoreLocation.fileName(for: account)
        return AccountLocalData.storeFileSuffixes.map { suffix in
            storesDirectory.appending(path: name + suffix, directoryHint: .notDirectory)
        }
    }

    /// The store files of `accounts` that the app holds open now (`OpenFiles`, ADR 0031). A name that cannot be made
    /// has no file to hold.
    func openStoreFiles(of accounts: [AccountID]) -> [String] {
        let files = accounts.flatMap { account in (try? storeFiles(of: account)) ?? [] }
        return files.isEmpty ? [] : OpenFiles.open(among: files)
    }

    /// Deletes the store files, the label photo folder and the brew photo folder of `account`, and forgets its welcome
    /// choice.
    /// Every file is tried; the first failure is thrown at the end. Nothing else is touched:
    /// other accounts' stores and folders stay.
    func remove(_ account: AccountID) throws {
        var firstError: (any Error)?
        welcome.setSeen(false, for: account)
        let files = try storeFiles(of: account)
        willRemoveStoreFiles(files)
        for url in files {
            do {
                try AccountLocalData.removeIfPresent(url)
            } catch {
                firstError = firstError ?? error
            }
        }
        do {
            try AccountLocalData.removeIfPresent(labelPhotos.store(for: account).directory)
        } catch {
            firstError = firstError ?? error
        }
        do {
            try brewPhotos.removeFolder(of: account)
        } catch {
            firstError = firstError ?? error
        }
        if let firstError {
            throw firstError
        }
    }

    /// Deletes the cached catalogue images and every export file, and forgets the cached
    /// entitlement and the held placement events. Failures are ignored: the files are caches the system may also purge, and
    /// none of it holds the account's own data.
    func removeCaches() {
        if let catalogueImages {
            try? FileManager.default.removeItem(at: catalogueImages)
        }
        if let catalogueBagLooks {
            try? FileManager.default.removeItem(at: catalogueBagLooks)
        }
        DealPictures.removeCache(at: dealPictures)
        OfferCoffeesList.remove(offerCoffees)
        HighlightKeeper.standard?.remove()
        exports.removeAll()
        forgetEntitlement()
        forgetPlacementEvents()
        forgetSharingNotice()
        forgetFreshnessReminders()
    }

    /// Removes `url`; a file or folder that is not there is not an error.
    static func removeIfPresent(_ url: URL) throws {
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else {
            return
        }
        try FileManager.default.removeItem(at: url)
    }
}
