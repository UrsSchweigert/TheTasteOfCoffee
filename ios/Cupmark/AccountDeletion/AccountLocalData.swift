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
/// - the account's "Do not show again" of the welcome (`WelcomeSetting`, M2-T124);
/// - the held placement events (`PlacementEventBatcher`, M4-T28), which name no account but were to be sent with its
///   token.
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
    let exports: ExportFileStore
    /// Forgets the cached entitlement; the app's defaults in the app, a recorder in tests.
    let forgetEntitlement: @Sendable () -> Void
    /// Where the welcome's "Do not show again" is kept (M2-T124).
    let welcome: WelcomeSetting
    /// Forgets the held placement events (M4-T28); the app's defaults in the app, a recorder in tests.
    let forgetPlacementEvents: @Sendable () -> Void

    init(
        storesDirectory: URL = StoreLocation.defaultDirectory,
        labelPhotos: LabelPhotoFolders = .standard,
        brewPhotos: BrewPhotoFolders = .standard,
        catalogueImages: URL? = CatalogueImageCache.standardDirectory,
        exports: ExportFileStore = ExportFileStore(),
        forgetEntitlement: @escaping @Sendable () -> Void = { ServerEntitlementProvider.forgetCachedEntitlement() },
        welcome: WelcomeSetting = .standard,
        forgetPlacementEvents: @escaping @Sendable () -> Void = { PlacementEventBatcher.forget() }
    ) {
        self.storesDirectory = storesDirectory
        self.labelPhotos = labelPhotos
        self.brewPhotos = brewPhotos
        self.catalogueImages = catalogueImages
        self.exports = exports
        self.forgetEntitlement = forgetEntitlement
        self.welcome = welcome
        self.forgetPlacementEvents = forgetPlacementEvents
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

    /// Deletes the store files, the label photo folder and the brew photo folder of `account`, and forgets its welcome
    /// choice.
    /// Every file is tried; the first failure is thrown at the end. Nothing else is touched:
    /// other accounts' stores and folders stay.
    func remove(_ account: AccountID) throws {
        var firstError: (any Error)?
        welcome.setHidden(false, for: account)
        for url in try storeFiles(of: account) {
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
        exports.removeAll()
        forgetEntitlement()
        forgetPlacementEvents()
    }

    /// Removes `url`; a file or folder that is not there is not an error.
    private static func removeIfPresent(_ url: URL) throws {
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else {
            return
        }
        try FileManager.default.removeItem(at: url)
    }
}
