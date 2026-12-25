#if DEBUG
import Foundation
import UIKit

/// The data of a UI-test launch. Every vocabulary value comes from the generated
/// enums (first, last or the first few entries of a list), never from a list typed here, so
/// the fixtures follow the vocabulary. Names and ids are made up. Every id is a valid contract
/// id (a ULID: Crockford base32 without I, L, O and U).
///
/// The store holds:
/// - a catalogue bean with an Open Food Facts name and brand, and a bean described with pick
///   lists, each on its own bag;
/// - on the first bag, rated brews of the first three methods, one unrated brew (the newest,
///   for the rating screen) and one recipe more than the bag's screen lists inline, so
///   "All Recipes" is offered;
/// - three brew photos on the first two rated brews, for the gallery;
/// - with `withProfile`, a profile without consent, so onboarding is over.
/// Everything is `synced`, so the outbox is empty and nothing is ever sent.
enum UITestFixtures {
    /// A made-up Cognito subject, never a real one.
    static let subject = "cupmark-ui-test-subject"
    /// A valid EAN-13. The stub API knows it (`UITestAPI`).
    static let barcode = "4006381333931"

    /// Launch argument: the lookup of `barcode` finds an Open Food Facts hit instead of the catalogue bean,
    /// so the confirm screen is on the screen, with the first species, process and the last roast level already
    /// picked (the pick lists are driven by the unit tests; the UI test reads the reference card they give).
    static let openFoodFactsHitArgument = "-CupmarkUITestOpenFoodFactsHit"

    /// Launch argument, used together with `openFoodFactsHitArgument`: the hit says `looks_like_coffee: no`
    /// (an orange juice), so the confirm screen shows "This does not look like coffee".
    static let notCoffeeArgument = "-CupmarkUITestNotCoffee"

    /// Launch argument: `POST /beans` creates the bean (the stub answers 201 with the catalogue bean), for
    /// the one-flow UI tests that describe a bean and for the Open Food Facts hit; without it the stub says 503.
    static let beanCreatedArgument = "-CupmarkUITestBeanCreated"

    /// Launch argument, used together with `beanCreatedArgument`: `POST /beans` answers with the described
    /// bean, which has no catalogue name, so the confirm screen asks for the bag's name.
    static let namelessBeanArgument = "-CupmarkUITestNamelessBean"

    /// Launch argument: the stub answers `POST /feedback` with the daily limit (429 and a `Retry-After`)
    /// instead of 204, so the limit message is on the screen.
    static let feedbackLimitArgument = "-CupmarkUITestFeedbackLimit"

    /// Launch argument: `-CupmarkUITestCommunity <mode>` makes the stub answer `GET /beans/<catalogueBeanID>/community`
    /// with a fixed body (`UITestCommunityMode`); without it the route answers 503, so the community values stay hidden.
    static let communityArgument = "-CupmarkUITestCommunity"

    /// Launch argument: `-CupmarkUITestShelfCommunity <mode>` makes the stub answer `GET /shelf_community` with a fixed body
    /// (`UITestShelfCommunityMode`); without it the route answers 503, so the title screen shows empty tag slots.
    static let shelfCommunityArgument = "-CupmarkUITestShelfCommunity"

    /// Launch argument: `-CupmarkUITestRankings <mode>` makes the stub answer `GET /rankings` with a fixed page
    /// (`UITestRankingsMode`) and `GET /beans/<id>` with the fixture beans, for Explore; without it both answer 503.
    static let rankingsArgument = "-CupmarkUITestRankings"
    /// A ranked bean the catalogue cannot read (its `GET /beans/<id>` answers 503): Explore shows a plain title for it.
    static let unreadBeanID = "01JD00000000000000000000B9"
    /// Three more ranked beans of the `many` ranking, so the community shelf has a second page: each answers as
    /// the described bean under its own id.
    static let moreRankedBeanIDs = ["01JD00000000000000000000BA", "01JD00000000000000000000BB", "01JD00000000000000000000BC"]

    /// The coffee of the `unowned` ranking that is not on the shelf. Its only name is its published curated entry (no
    /// Open Food Facts product, no catalogue coffee), so adding it asks for no own name.
    static let unownedBeanID = "01JD00000000000000000000BD"
    static let unownedBeanName = "Cupmark Test Newcomer"
    static let unownedBeanMaker = "Cupmark Test Roastery"

    static func unownedBean() -> API.Bean {
        API.Bean(
            beanId: unownedBeanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(),
            operatorAttributes: API.BeanAttributes(),
            curated: API.BeanCurated(name: unownedBeanName, makerId: "01JD0000000000000000MAKERT", maker: unownedBeanMaker, revision: 1)
        )
    }

    /// Launch argument: on the describe screen a made-up label photo is attached; on the `shelf`
    /// launch the first bag has its own label photo on the device and the catalogue bean has an Open Food Facts picture
    /// (`catalogueImageID`, which the stub serves), so the bag screen shows the own photo there and the catalogue picture
    /// on another bag of that bean (with `-CupmarkUITestManyBags`). Off by default: no bag has a photo.
    static let labelPhotoArgument = "-CupmarkUITestLabelPhoto"
    /// The Open Food Facts picture of the catalogue bean with `labelPhotoArgument`.
    static let catalogueImageID = "01JD00000000000000000000M1"

    static var hasPackagePhotos: Bool {
        ProcessInfo.processInfo.arguments.contains(labelPhotoArgument)
    }

    /// Launch argument: the catalogue bean (the first bag's) has a published curated entry (ADR 0069) with a name, a
    /// maker and a picture (`curatedImageID`, the made-up package, which the stub serves), so the shelf and the bag
    /// screen show those before the Open Food Facts text. Off by default: the bean has no curated entry.
    static let curatedEntryArgument = "-CupmarkUITestCuratedEntry"
    static let curatedName = "Cupmark Curated Lot"
    static let curatedMaker = "Cupmark Curated Roastery"
    static let curatedImageID = "01JD00000000000000000000C9"

    static var hasCuratedEntry: Bool {
        ProcessInfo.processInfo.arguments.contains(curatedEntryArgument)
    }

    /// Launch argument, used together with `labelPhotoArgument`: the first bag's own photo is a large
    /// made-up package, so the shelf bag gets a photo label and not only colours. With the pick flow's argument the
    /// picture of the first "New today" coffee is that package too (`GET /catalogue_pictures/<pickPictureID>`).
    static let packageLookArgument = "-CupmarkUITestPackageLook"

    /// Launch argument, with the pick flow's argument: the picture work finds no package in a picture (a
    /// plain product shot), so the look is poor and a "New today" card is the stock bag with the whole picture on it.
    static let plainProductShotArgument = "-CupmarkUITestPlainProductShot"

    /// Launch argument, followed by a number of seconds: `GET /catalogue_daily` answers that much later, so a
    /// test sees "Highlight of the day" come after the loading gate's time limit.
    static let slowDailyArgument = "-CupmarkUITestSlowDaily"

    /// Launch argument, followed by a number: the first that many `GET /catalogue_daily` requests of the launch
    /// fail with 503, the next ones are answered as the pick mode says, so a test sees the retry replace the placeholder.
    static let dailyFailFirstArgument = "-CupmarkUITestDailyFailFirst"

    private static let dailyRequests = DailyRequestCounter()

    /// Whether this `GET /catalogue_daily` request is one of the first that `dailyFailFirstArgument` fails.
    static func failsDaily(path: String) -> Bool {
        let arguments = ProcessInfo.processInfo.arguments
        guard path == "/catalogue_daily", let index = arguments.firstIndex(of: dailyFailFirstArgument), index + 1 < arguments.endIndex,
              let count = Int(arguments[index + 1]) else {
            return false
        }
        return dailyRequests.next() <= count
    }

    private final class DailyRequestCounter: @unchecked Sendable {
        private let lock = NSLock()
        private var count = 0

        func next() -> Int {
            lock.lock()
            defer { lock.unlock() }
            count += 1
            return count
        }
    }

    /// How long the stub waits before it answers `path`: the seconds of `slowDailyArgument` for the day's coffees,
    /// nothing for every other request.
    static func answerDelay(path: String) -> TimeInterval {
        let arguments = ProcessInfo.processInfo.arguments
        guard path == "/catalogue_daily", let index = arguments.firstIndex(of: slowDailyArgument), index + 1 < arguments.endIndex else {
            return 0
        }
        return TimeInterval(arguments[index + 1]) ?? 0
    }

    /// A made-up package on a white table: a blue bag with a red band. No text: the stand-in for Vision says where
    /// words would be.
    static func packageJPEG() -> Data {
        let size = CGSize(width: 600, height: 800)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            UIColor(red: 0.08, green: 0.2, blue: 0.45, alpha: 1).setFill()
            context.fill(CGRect(x: 60, y: 64, width: 480, height: 672))
            UIColor(red: 0.8, green: 0.15, blue: 0.1, alpha: 1).setFill()
            context.fill(CGRect(x: 60, y: 300, width: 480, height: 190))
        }
        return image.jpegData(compressionQuality: 0.9) ?? Data()
    }

    static let catalogueBeanID = "01JD00000000000000000000B1"
    static let describedBeanID = "01JD00000000000000000000B2"
    static let shelfEntryID = "01JD00000000000000000000S1"
    static let secondShelfEntryID = "01JD00000000000000000000S2"

    /// The brew photo folder of this launch: one per process, so a launch leaves at most one
    /// folder in the temporary directory, which the system clears.
    private static let brewPhotoFolder = FileManager.default.temporaryDirectory
        .appending(path: "CupmarkUITestBrewPhotos-\(UUID().uuidString)", directoryHint: .isDirectory)

    /// The bags' own label photos of this launch, the same way.
    private static let bagPhotoFolder = FileManager.default.temporaryDirectory
        .appending(path: "CupmarkUITestBagPhotos-\(UUID().uuidString)", directoryHint: .isDirectory)

    /// The pictures made from the bags' photos in this launch, the same way.
    private static let bagLookFolder = FileManager.default.temporaryDirectory
        .appending(path: "CupmarkUITestBagLooks-\(UUID().uuidString)", directoryHint: .isDirectory)

    /// The foreground mask of Vision may not work in a simulator, so a UI-test launch gives the picture work a known
    /// one: the middle of the photo is the package, with two lines of text on it and no flat front found.
    private static let packageVision = PackageVision(
        mask: { image in
            if ProcessInfo.processInfo.arguments.contains(plainProductShotArgument) {
                // No package found in the picture.
                return nil
            }
            var mask = PixelImage(width: image.width, height: image.height)
            let marginX: CGFloat = CGFloat(image.width) * 0.1
            let marginY: CGFloat = CGFloat(image.height) * 0.08
            let whole = CGRect(x: 0, y: 0, width: image.width, height: image.height)
            let package = whole.insetBy(dx: marginX, dy: marginY)
            for y in 0..<image.height {
                for x in 0..<image.width {
                    let white: Double = package.contains(CGPoint(x: x, y: y)) ? 1 : 0
                    mask.set(x, y, PackageRGB(r: white, g: white, b: white))
                }
            }
            return mask.cgImage
        },
        textBoxes: { _ in
            if ProcessInfo.processInfo.arguments.contains(UITestBagCamera.noLabelTextArgument) {
                return []
            }
            return [
                PackageQuad(CGRect(x: 0.3, y: 0.4, width: 0.4, height: 0.08)),
                PackageQuad(CGRect(x: 0.35, y: 0.54, width: 0.3, height: 0.05))
            ]
        },
        documentQuad: { _ in nil }
    )

    /// The brew photo backup setting of a UI-test launch: its own `UserDefaults` suite, emptied
    /// at the first use in the process, so every launch starts with the default (off) and the
    /// device's real setting is never read or written.
    static let photoBackupSetting: BrewPhotoBackupSetting = {
        let suite = "cupmark-ui-test-photo-backup"
        UserDefaults.standard.removePersistentDomain(forName: suite)
        guard let defaults = UserDefaults(suiteName: suite) else {
            preconditionFailure("The UI-test UserDefaults suite could not be made.")
        }
        return BrewPhotoBackupSetting(defaults: defaults)
    }()

    /// The statistics method choice of a UI-test launch: its own `UserDefaults` suite,
    /// emptied at the first use in the process, so every launch starts on "all methods".
    static let statisticsMethodSetting: StatisticsMethodSetting = {
        let suite = "cupmark-ui-test-statistics-method"
        UserDefaults.standard.removePersistentDomain(forName: suite)
        guard let defaults = UserDefaults(suiteName: suite) else {
            preconditionFailure("The UI-test UserDefaults suite could not be made.")
        }
        return StatisticsMethodSetting(defaults: defaults)
    }()

    /// The nearby section's choices of a UI-test launch: its own `UserDefaults` suite, emptied at
    /// every call, so a launch starts with the default radii and the device's real choices are never read or
    /// written. `shown` is false for a launch that does not ask for the section, so the other UI tests see the
    /// title screen as before.
    static func nearbySettings(shown: Bool) -> NearbySettings {
        let suite = "cupmark-ui-test-nearby"
        UserDefaults.standard.removePersistentDomain(forName: suite)
        guard let defaults = UserDefaults(suiteName: suite) else {
            preconditionFailure("The UI-test UserDefaults suite could not be made.")
        }
        let settings = NearbySettings(defaults: defaults)
        settings.isShown = shown
        return settings
    }

    static var account: AccountID {
        AccountID(subject: subject)
    }

    /// Launch argument: the newest fixture brew is two minutes old, so a brew of the last 20 minutes exists.
    static let recentBrewArgument = "-CupmarkUITestRecentBrew"
    /// Launch argument: two more fixture brews of the last 20 minutes (three with `recentBrewArgument`).
    static let threeRecentBrewsArgument = "-CupmarkUITestThreeRecentBrews"
    /// Launch argument: the second fixture bag has one rated brew that scores `overall` only, so it has a
    /// score and too few criteria for the diagram.
    static let overallOnlyBrewArgument = "-CupmarkUITestOverallOnlyBrew"
    /// Launch argument: the first fixture bag has the person's own name, `ownBagName`.
    static let ownBagNameArgument = "-CupmarkUITestOwnBagName"
    /// The own name of the first bag with `ownBagNameArgument`.
    static let ownBagName = "Morning bag"
    /// Launch argument: the first fixture bag has a long own name, `longBagName`, which must fit in two lines
    /// on the bag screen.
    static let longBagNameArgument = "-CupmarkUITestLongBagName"
    /// The own name of the first bag with `longBagNameArgument`: as long as an own name may be (`BagTextRules.maxCharacters`,
    /// 40 characters), so it needs two lines at the title size.
    static let longBagName = "Ethiopia Yirgacheffe Washed Natural Lot"

    /// Launch argument: the `shelf` launch starts with a store that holds the profile and nothing else (no
    /// bag, no brew), the home screen of a person who has just finished onboarding. Off by default.
    static let emptyShelfArgument = "-CupmarkUITestEmptyShelf"

    /// The store of the `shelf` launch: the fixture's, or with `emptyShelfArgument` one without bags and brews.
    @MainActor
    static func shelfStore(withProfile: Bool, arguments: [String] = ProcessInfo.processInfo.arguments) throws -> AccountStore {
        guard arguments.contains(emptyShelfArgument) else {
            return try seed(withProfile: withProfile).store
        }
        // The same photo folders as the fixture's store, emptied, so a bag added in the test behaves as there.
        try? FileManager.default.removeItem(at: brewPhotoFolder)
        try? FileManager.default.removeItem(at: bagPhotoFolder)
        try? FileManager.default.removeItem(at: bagLookFolder)
        let store = try AccountStore.inMemory(
            brewPhotoFiles: BrewPhotoFileStore(directory: brewPhotoFolder),
            bagLabelPhotos: BagLabelPhotoStore(directory: bagPhotoFolder),
            bagLooks: BagLookStore(directory: bagLookFolder),
            // The lawyer preview's build switch as the launch sets it (off unless `-CupmarkUITestLawyerPreview on`),
            // so the sync's local-only gate follows it like in the app.
            previewSwitch: .live
        )
        store.packageVision = packageVision
        if withProfile {
            try store.addSyncedProfile(API.Profile(locale: VocabularyLanguage.current, consent: API.Consent(contributeToAggregates: false, aiCoach: UITestCoach.seededConsent())))
            UITestLawyerPreview.seedAITerms(store)
        }
        return store
    }

    /// The store and the local ids the screens open.
    struct Seeded {
        let store: AccountStore
        /// The bag with brews of several methods and the recipes.
        let shelfEntry: UUID
        /// The bag's newest brew, without a rating.
        let unratedBrew: UUID
    }

    /// A new in-memory store with the fixture data. On the main actor, like every store the
    /// app's screens use.
    @MainActor
    static func seed(withProfile: Bool, now: Date = Date(), calendar: Calendar = .current) throws -> Seeded {
        // The brew photos of a launch go to one folder of the temporary directory, emptied here.
        try? FileManager.default.removeItem(at: brewPhotoFolder)
        try? FileManager.default.removeItem(at: bagPhotoFolder)
        try? FileManager.default.removeItem(at: bagLookFolder)
        let store = try AccountStore.inMemory(
            brewPhotoFiles: BrewPhotoFileStore(directory: brewPhotoFolder),
            bagLabelPhotos: BagLabelPhotoStore(directory: bagPhotoFolder),
            bagLooks: BagLookStore(directory: bagLookFolder),
            // The lawyer preview's build switch as the launch sets it (off unless `-CupmarkUITestLawyerPreview on`),
            // so the sync's local-only gate follows it like in the app.
            previewSwitch: .live
        )
        store.packageVision = packageVision
        if withProfile {
            try store.addSyncedProfile(API.Profile(locale: VocabularyLanguage.current, consent: API.Consent(contributeToAggregates: false, aiCoach: UITestCoach.seededConsent())))
            UITestLawyerPreview.seedAITerms(store)
        }
        // Every add is a write apart that returns the new model's local id; the model is read again
        // from the store afterwards.
        let catalogue = try model(store.bean(localID: store.addBean(syncState: .synced) { StoredBean(catalogueBean()) }))
        let described = try model(store.bean(localID: store.addBean(syncState: .synced) {
            let bean = StoredBean(describedBean())
            // With `recentCoffeeArgument` a bag was made from the pick flow's coffee, so its roaster's list
            // has a Recent entry. Off by default: other tests see the list as it is.
            if ProcessInfo.processInfo.arguments.contains(recentCoffeeArgument) {
                bean.catalogueCoffeeID = pickCoffeeID
            }
            return bean
        }))

        let entryInput = try shelfEntryInput(beanID: catalogueBeanID, roastedDaysAgo: 9, now: now, calendar: calendar)
        let entry = try model(store.shelfEntry(localID: store.addShelfEntry(bean: catalogue, syncState: .synced) {
            StoredShelfEntry(entryInput, serverID: shelfEntryID)
        }))
        // With `ownBagNameArgument` the first bag has the person's own name (ADR 0058: on the device only),
        // so the Add Brew pill names it. Off by default: other tests read the catalogue's name.
        if ProcessInfo.processInfo.arguments.contains(ownBagNameArgument) || ProcessInfo.processInfo.arguments.contains(longBagNameArgument) {
            let name = ProcessInfo.processInfo.arguments.contains(longBagNameArgument) ? longBagName : ownBagName
            try store.setOwnTexts(name: name, maker: nil, for: entry)
        }
        // The first bag's own label photo, as the add flow keeps it.
        if hasPackagePhotos {
            let large = ProcessInfo.processInfo.arguments.contains(packageLookArgument)
            try store.bagLabelPhotos?.write(labelPhoto: large ? packageJPEG() : UITestBrewPhotoPicker.fixtureJPEG(), for: entry.localID)
        }
        let secondInput = try shelfEntryInput(beanID: describedBeanID, roastedDaysAgo: 20, now: now, calendar: calendar)
        let second = try model(store.shelfEntry(localID: store.addShelfEntry(bean: described, syncState: .synced) {
            let bag = StoredShelfEntry(secondInput, serverID: secondShelfEntryID)
            // With `-CupmarkUITestFinishedBag` the second bag is finished, so the title screen shows
            // the "Finished" header. Off by default: other tests count the fixture's two current bags.
            if ProcessInfo.processInfo.arguments.contains("-CupmarkUITestFinishedBag") {
                bag.finished = true
                bag.position = nil
            }
            return bag
        }))
        // With `-CupmarkUITestManyBags` two more bags stand on the shelf (four bags, five tiles), so the
        // row is wider than the scene and a squeezed tile would show. Off by default: other tests count two bags.
        if ProcessInfo.processInfo.arguments.contains("-CupmarkUITestManyBags") {
            for (beanID, serverID, bean) in [(catalogueBeanID, "01JD00000000000000000000S3", catalogue), (describedBeanID, "01JD00000000000000000000S4", described)] {
                let input = try shelfEntryInput(beanID: beanID, roastedDaysAgo: 5, now: now, calendar: calendar)
                try store.addShelfEntry(bean: bean, syncState: .synced) {
                    StoredShelfEntry(input, serverID: serverID)
                }
            }
        }

        let methods = Array(Vocabulary.Method.allCases.prefix(3))
        var ratedBrewIDs: [UUID] = []
        for (index, method) in methods.enumerated() {
            let input = try brewInput(method: method, index: index, daysAgo: methods.count - index + 1, rated: true, now: now)
            ratedBrewIDs.append(try store.addBrew(shelfEntry: entry, syncState: .synced) {
                try StoredBrew(input, serverID: brewID(index))
            })
        }
        let ratedBrews = try ratedBrewIDs.map { id in try model(store.brew(localID: id)) }
        // The gallery's photos: two on the brew of the first method, one on the second's.
        // The unrated brew has none, so the rating screen starts with an empty photo section.
        let photo = try BrewPhotoEncoder.encode(UITestBrewPhotoPicker.fixtureJPEG())
        for (position, brew) in photoBrews(of: ratedBrews).enumerated() {
            try store.addBrewPhoto(to: brew, jpeg: photo, createdAt: now.addingTimeInterval(TimeInterval(-60 * position)))
        }
        // With `-CupmarkUITestManyPhotos` every rated brew is filled up to the limit of photos per
        // brew (`BrewPhotoLimits.maxPerBrew`, six), 18 photos for three brews, so the title screen has more
        // tiles than two rows hold. Off by default: the gallery tests count the fixture's three photos.
        if ProcessInfo.processInfo.arguments.contains("-CupmarkUITestManyPhotos") {
            for (brewIndex, brew) in ratedBrews.enumerated() {
                let existing = try store.brewPhotos(of: brew).count
                for extra in 0..<max(0, BrewPhotoLimits.maxPerBrew - existing) {
                    let minutes = 100 * (brewIndex + 1) + extra
                    try store.addBrewPhoto(to: brew, jpeg: photo, createdAt: now.addingTimeInterval(TimeInterval(-60 * minutes)))
                }
            }
        }
        // With `-CupmarkUITestSecondRatedBrew` the first method has a second rated brew,
        // so the bag's averages offer it in the method switcher. Off by default: other tests
        // count the fixture's three rated brews.
        if ProcessInfo.processInfo.arguments.contains("-CupmarkUITestSecondRatedBrew"), let firstMethod = methods.first {
            let input = try brewInput(method: firstMethod, index: methods.count + 1, daysAgo: 1, rated: true, now: now)
            try store.addBrew(shelfEntry: entry, syncState: .synced) {
                try StoredBrew(input, serverID: brewID(methods.count + 1))
            }
        }
        let newestMethod = try methods.first ?? first(Vocabulary.Method.self)
        // With `recentBrewArgument` the newest brew is two minutes old, inside the 20 minutes of the Brew
        // Shot, so the home screen shows that pill. Off by default: the brew is an hour old and the pill is not there.
        let recent = ProcessInfo.processInfo.arguments.contains(recentBrewArgument)
        let unratedInput = try brewInput(method: newestMethod, index: methods.count, daysAgo: 0, rated: false, now: now, secondsAgo: recent ? 120 : 3600)
        let unrated = try store.addBrew(shelfEntry: entry, syncState: .synced) {
            try StoredBrew(unratedInput, serverID: brewID(methods.count))
        }
        // With `threeRecentBrewsArgument` two more brews are five and nine minutes old: with
        // `recentBrewArgument` three brews are inside the Brew Shot's 20 minutes. Added before the newest in time,
        // so the newest brew (and what "Add Brew" repeats) stays the same.
        if ProcessInfo.processInfo.arguments.contains(threeRecentBrewsArgument) {
            for (offset, seconds) in [300.0, 540.0].enumerated() {
                let input = try brewInput(method: newestMethod, index: methods.count + 2 + offset, daysAgo: 0, rated: false, now: now, secondsAgo: seconds)
                try store.addBrew(shelfEntry: entry, syncState: .synced) {
                    try StoredBrew(input, serverID: brewID(methods.count + 2 + offset))
                }
            }
        }

        // With `overallOnlyBrewArgument` the second bag has one brew rated on `overall` only (a rating of
        // an older vocabulary may score fewer criteria; the store keeps what it has).
        if ProcessInfo.processInfo.arguments.contains(overallOnlyBrewArgument) {
            let input = try brewInput(method: newestMethod, index: methods.count + 4, daysAgo: 2, rated: false, now: now, shelfEntryID: secondShelfEntryID)
            try store.addBrew(shelfEntry: second, syncState: .synced) {
                let overallOnly = try StoredBrew(input, serverID: brewID(methods.count + 4))
                try overallOnly.setRating(RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: Vocabulary.Ranges.scale.middle]))
                return overallOnly
            }
        }

        // With `UITestShopScan.historyArgument` the first bag has three more brews rated at the top of the scale, so
        // "Help me choose" has enough rated brews to rank. Off by default: other tests count the fixture's brews.
        if ProcessInfo.processInfo.arguments.contains(UITestShopScan.historyArgument) {
            for index in [5, 8, 9] {
                let input = try brewInput(method: newestMethod, index: index, daysAgo: 2, rated: false, now: now)
                try store.addBrew(shelfEntry: entry, syncState: .synced) {
                    let loved = try StoredBrew(input, serverID: brewID(index))
                    try loved.setRating(RatingValues(scores: [Vocabulary.Criterion.overall.rawValue: Vocabulary.Ranges.scale.maximum]))
                    return loved
                }
            }
        }

        let recipeMethods = Vocabulary.Method.allCases.prefix(BrewStartModel.inlineRecipeLimit + 1)
        for (index, method) in recipeMethods.enumerated() {
            let input = API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: parameters(method: method, index: index))
            try store.addRecipe(syncState: .synced) {
                StoredRecipe(input, serverID: recipeID(index))
            }
        }
        return Seeded(store: store, shelfEntry: entry.localID, unratedBrew: unrated)
    }

    /// A model the fixture has just added, read again from the store.
    private static func model<Model>(_ found: Model?) throws -> Model {
        guard let found else {
            throw WriteApartError.modelNotFound
        }
        return found
    }

    /// The brews that hold a photo, one entry per photo: the first rated brew twice, the second
    /// once (fewer if the vocabulary has fewer methods).
    private static func photoBrews(of brews: [StoredBrew]) -> [StoredBrew] {
        var result: [StoredBrew] = []
        if let first = brews.first {
            result += [first, first]
        }
        if brews.count > 1 {
            result.append(brews[1])
        }
        return result
    }

    // MARK: - Catalogue

    /// The catalogue bean's Open Food Facts picture: a 120 by 160 amber picture, drawn in code, as JPEG data.
    static func catalogueImageJPEG() -> Data {
        let size = CGSize(width: 120, height: 160)
        let renderer = UIGraphicsImageRenderer(size: size)
        let image = renderer.image { context in
            UIColor(red: 0.75, green: 0.5, blue: 0.25, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
        }
        return image.jpegData(compressionQuality: 0.8) ?? Data()
    }

    /// The bean the stub API answers for `barcode`, and the first bag's bean.
    static func catalogueBean() -> API.Bean {
        API.Bean(
            beanId: catalogueBeanID,
            vocabularyVersion: Vocabulary.version,
            verified: true,
            barcode: barcode,
            openFoodFactsMatch: true,
            openFoodFacts: API.OpenFoodFactsProduct(
                name: "Cupmark Test Blend",
                brand: "Cupmark Test Roastery",
                imageId: hasPackagePhotos ? catalogueImageID : nil
            ),
            pickedAttributes: API.BeanAttributes(
                process: Vocabulary.Process.allCases.first,
                roastLevel: Vocabulary.RoastLevel.allCases.first
            ),
            operatorAttributes: API.BeanAttributes(
                origin: Vocabulary.Origin.allCases.last,
                species: Vocabulary.Species.allCases.first,
                variety: Vocabulary.Variety.allCases.first
            ),
            curated: hasCuratedEntry
                ? API.BeanCurated(name: curatedName, makerId: "01JD00000000000000000000N1", maker: curatedMaker, imageId: curatedImageID, revision: 1)
                : nil
        )
    }

    /// A bean without a barcode or Open Food Facts text, described with pick lists. With `catalogueCoffeeArgument`
    /// it is a bean from a made-up catalogue coffee instead, and `withRoaster` gives it the made-up roaster
    /// as the server joins it at read time (never kept on the device).
    static func describedBean(withRoaster: Bool = false) -> API.Bean {
        let isCatalogue = UITestCatalogueMode.ofProcess != nil
        return API.Bean(
            beanId: describedBeanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: API.BeanAttributes(
                process: Vocabulary.Process.allCases.last,
                roastLevel: Vocabulary.RoastLevel.allCases.last,
                origin: Vocabulary.Origin.allCases.first
            ),
            operatorAttributes: API.BeanAttributes(),
            roaster: isCatalogue && withRoaster ? catalogueRoaster() : nil,
            catalogueCoffee: isCatalogue ? catalogueCoffee() : nil
        )
    }

    // MARK: - A coffee picked from CoffeeDB, made up

    /// Launch argument: `-CupmarkUITestCatalogueCoffee <mode>` makes the described bean (the second bag) a bean
    /// from a made-up catalogue coffee, and the stub answers `GET /beans/<describedBeanID>` with it, with the made-up
    /// roaster (`roaster`) or without one (`no-roaster`: the lookup switched off). The bean detail launch then shows
    /// that bean too. Off by default: the second bag is the described bean, as before.
    static let catalogueCoffeeArgument = "-CupmarkUITestCatalogueCoffee"
    static let catalogueCoffeeName = "Cupmark Test Lot"
    static let catalogueRoasterName = "Cupmark Test Roasters"
    static let catalogueRoasterCity = "Testville"

    static func catalogueCoffee() -> API.BeanCatalogueCoffee {
        API.BeanCatalogueCoffee(
            catalogueCoffeeId: "01JD00000000000000000000C1",
            name: catalogueCoffeeName,
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000000c1"
        )
    }

    static func catalogueRoaster() -> API.Roaster {
        API.Roaster(
            roasterId: "01JD00000000000000000000R1",
            name: catalogueRoasterName,
            city: catalogueRoasterCity,
            website: "https://roaster.example",
            countryId: "01JD00000000000000000000K1",
            countryCode: "de",
            coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-test-roasters",
            linkSource: .catalogue
        )
    }

    /// The bean of the bean detail launch: the catalogue bean, or with `catalogueCoffeeArgument` the bean from the
    /// made-up catalogue coffee, with its roaster in the `roaster` mode.
    static func beanDetailBean() -> API.Bean {
        guard let mode = UITestCatalogueMode.ofProcess else {
            return catalogueBean()
        }
        return describedBean(withRoaster: mode == .roaster)
    }

    // MARK: - The pick flow of a bag without a barcode, made up

    /// Launch argument: `-CupmarkUITestCataloguePick <mode>` makes the stub answer the four pick-flow routes
    /// and `POST /beans` with made-up countries, roasters and coffees (`UITestCataloguePickMode`). Off by default: the
    /// routes answer 503, so the add flow offers no pick entry, as before.
    static let cataloguePickArgument = "-CupmarkUITestCataloguePick"
    static let pickCountryID = "01JD00000000000000000000K5"
    static let pickEmptyCountryID = "01JD00000000000000000000K6"
    static let pickRoasterID = "01JD00000000000000000000R5"
    static let pickSecondRoasterID = "01JD00000000000000000000R6"
    static let pickCoffeeID = "01JD00000000000000000000P1"
    /// The picture of the first offered coffee: `GET /catalogue_pictures/<id>` answers `catalogueImageJPEG()`.
    static let pickPictureID = "01JD00000000000000000000P9"
    static let pickOldCoffeeID = "01JD00000000000000000000P2"
    static let pickBeanID = "01JD00000000000000000000B7"
    static let pickRoasterName = "Cupmark Pick Roasters"
    static let pickSecondRoasterName = "Cupmark Second Roastery"
    static let pickCoffeeName = "Cupmark Pick Lot"
    static let pickOldCoffeeName = "Cupmark Old Lot"
    /// The cursor of the roaster list's second page.
    static let pickSecondPageCursor = "page-2"

    static func pickCountries(many: Bool = false) -> API.RoasterCountryList {
        var items = [
            API.RoasterCountry(countryId: pickEmptyCountryID, label: "Kenya", countryCode: "ke"),
            API.RoasterCountry(countryId: pickCountryID, label: "Germany", countryCode: "de"),
        ]
        if many {
            // Made-up ids; the system's names of these codes are shown (long lists for counting rows).
            let codes = ["at", "be", "ch", "dk", "es", "fr", "gb", "it", "nl", "no", "pl", "se", "us", "jp"]
            for (index, code) in codes.enumerated() {
                items.append(API.RoasterCountry(countryId: "01JD0000000000000000000M" + String(format: "%02d", index), label: code.uppercased(), countryCode: code))
            }
        }
        return API.RoasterCountryList(status: .ok, items: items)
    }

    /// Launch argument, used with `-CupmarkUITestCataloguePick many`: the roaster list also has an "A" and a "Z"
    /// roaster, so its rail shows three letters.
    static let letterRoastersArgument = "-CupmarkUITestLetterRoasters"
    /// Launch argument: a seeded bag was made from the pick flow's coffee (`pickCoffeeID`).
    static let recentCoffeeArgument = "-CupmarkUITestRecentCoffee"
    static let letterFirstRoasterID = manyID("R", 90)
    static let letterLastRoasterID = manyID("R", 91)

    /// Made-up id of the n-th extra roaster or coffee of the long lists: `01JD` + zeros + a letter + two digits.
    static func manyID(_ letter: String, _ index: Int) -> String {
        "01JD0000000000000000000" + letter + String(format: "%02d", index)
    }

    /// The roasters of the first country, in two pages; the other country has none.
    static func pickRoasters(country: String?, cursor: String?, many: Bool = false) -> API.RoasterPage {
        guard country == pickCountryID else {
            return API.RoasterPage(items: [])
        }
        if many {
            var items = [
                API.RoasterSummary(roasterId: pickRoasterID, name: pickRoasterName, city: catalogueRoasterCity, coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-pick-roasters"),
            ]
            for index in 1..<24 {
                items.append(API.RoasterSummary(roasterId: manyID("R", index), name: "Cupmark Roastery \(index)", city: "Testville", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-roastery-\(index)"))
            }
            if ProcessInfo.processInfo.arguments.contains(letterRoastersArgument) {
                // Two more first letters, so the rail of letters has somewhere to jump.
                items.append(API.RoasterSummary(roasterId: letterFirstRoasterID, name: "Alpha Roastery", city: "Testville", coffeedbUrl: "https://coffeedb.pro/roasters/alpha-roastery"))
                items.append(API.RoasterSummary(roasterId: letterLastRoasterID, name: "Zenith Roastery", city: "Testville", coffeedbUrl: "https://coffeedb.pro/roasters/zenith-roastery"))
            }
            return API.RoasterPage(items: items)
        }
        if cursor == pickSecondPageCursor {
            return API.RoasterPage(items: [
                API.RoasterSummary(roasterId: pickSecondRoasterID, name: pickSecondRoasterName, coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-second-roastery"),
            ])
        }
        return API.RoasterPage(
            items: [
                API.RoasterSummary(roasterId: pickRoasterID, name: pickRoasterName, city: catalogueRoasterCity, coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-pick-roasters"),
            ],
            nextCursor: pickSecondPageCursor
        )
    }

    // "More Artisans": the near-me read is the only one that asks for `limit=200`, so only it gets this list of
    // the German country; the browse and pick lists above are unchanged. The position of the launch is Berlin.
    static let nearMeLimit = "200"
    static let nearMePotsdamRoasterID = "01JD00000000000000000000R7"
    static let nearMeLeipzigRoasterID = "01JD00000000000000000000R8"
    static let nearMeUnplacedRoasterID = "01JD00000000000000000000R9"
    static let nearMeCitylessRoasterID = "01JD00000000000000000000RA"
    /// A roaster in Frankfurt (Oder), about 80 km from Berlin: shown with 100 km, not with 50 km.
    static let nearMeFrankfurtRoasterID = "01JD00000000000000000000RB"
    static let nearMeFrankfurtRoasterName = "Cupmark Frankfurt Roastery"
    static let nearMePotsdamRoasterName = "Mokiva Potsdam Roastery"
    static let nearMeUnplacedRoasterName = "Cupmark Unplaced Roastery"
    static let nearMeCitylessRoasterName = "Cupmark Cityless Roastery"

    /// Germany's roasters for the near-me read, deliberately out of order: Potsdam (about 26 km from Berlin), Leipzig
    /// (about 150 km, outside), a town the table does not know, no town, and the pick roaster in Berlin.
    static func nearMeRoasters(country: String?, many: Bool = false) -> API.RoasterPage {
        guard country == pickCountryID else {
            return API.RoasterPage(items: [])
        }
        var extra: [API.RoasterSummary] = []
        if many {
            // Towns within 50 km of Berlin (Oranienburg, Eberswalde, Berlin, Potsdam), for a long list.
            let towns = ["Oranienburg", "Eberswalde", "Berlin", "Potsdam"]
            for index in 1..<20 {
                extra.append(API.RoasterSummary(roasterId: manyID("N", index), name: "Cupmark Roastery \(index)", city: towns[index % towns.count], coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-roastery-\(index)"))
            }
        }
        return API.RoasterPage(items: extra + [
            API.RoasterSummary(roasterId: nearMeFrankfurtRoasterID, name: nearMeFrankfurtRoasterName, city: "Frankfurt (Oder)", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-frankfurt-roastery"),
            API.RoasterSummary(roasterId: nearMePotsdamRoasterID, name: nearMePotsdamRoasterName, city: "Potsdam", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-potsdam-roastery"),
            API.RoasterSummary(roasterId: nearMeLeipzigRoasterID, name: "Cupmark Leipzig Roastery", city: "Leipzig", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-leipzig-roastery"),
            API.RoasterSummary(roasterId: nearMeUnplacedRoasterID, name: nearMeUnplacedRoasterName, city: catalogueRoasterCity, coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-unplaced-roastery"),
            API.RoasterSummary(roasterId: nearMeCitylessRoasterID, name: nearMeCitylessRoasterName, coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-cityless-roastery"),
            API.RoasterSummary(roasterId: pickRoasterID, name: pickRoasterName, city: "Berlin", website: "https://pick-roasters.example/shop", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-pick-roasters"),
        ])
    }

    /// The prefilled picks of the coffee: the first origin, the last process and the first roast level.
    static func pickPrefill() -> API.BeanAttributes {
        API.BeanAttributes(process: Vocabulary.Process.allCases.last, roastLevel: Vocabulary.RoastLevel.allCases.first, origin: Vocabulary.Origin.allCases.first)
    }

    /// Launch argument, used with `-CupmarkUITestCataloguePick many`: a roaster's list holds 300 made-up
    /// coffees instead of 12, the length of the list that froze the app in build 100.
    static let longRoasterArgument = "-CupmarkUITestLongRoaster"

    /// Launch argument: a hidden marker on screen shows how many picture requests the stub got for the made-up
    /// coffees of a roaster's list (`manyPictureID`), so a UI test can see that the list asks for none.
    static let pictureRequestsArgument = "-CupmarkUITestPictureRequests"

    /// Launch argument: a hidden marker (`ui-test-stub-traffic`) shows "answered/begun" and the answers per path of the stub's requests,
    /// so a UI test that checks that something did not appear first waits until every request was answered.
    static let trafficArgument = "-CupmarkUITestStubTraffic"

    /// The picture of an extra coffee of a `many` list: a distinct id, so the stub can count its requests.
    static func manyPictureID(_ index: Int) -> String {
        manyID("Q", index)
    }

    /// The prefix every `manyPictureID` shares.
    static var manyPictureIDPrefix: String {
        String(manyPictureID(0).prefix(24))
    }

    /// The coffees of a roaster's list in a `many` launch: 12, or 300 with `longRoasterArgument` (the first is the pick's own).
    static func roasterCoffeeCount(longList: Bool) -> Int {
        longList ? 300 : 12
    }

    /// The offered coffees of the first roaster: since contract 0.24.0 a list holds offered coffees only.
    static func pickCoffees(many: Bool = false) -> API.CatalogueCoffeePage {
        var extra: [API.CatalogueCoffee] = []
        if many {
            for index in 1..<roasterCoffeeCount(longList: ProcessInfo.processInfo.arguments.contains(longRoasterArgument)) {
                extra.append(API.CatalogueCoffee(
                    catalogueCoffeeId: manyID("C", index),
                    name: "Cupmark Lot \(index)",
                    available: true,
                    vocabularyVersion: Vocabulary.version,
                    prefillAttributes: pickPrefill(),
                    imageId: manyPictureID(index),
                    coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000001\(String(format: "%02d", index))"
                ))
            }
        }
        return API.CatalogueCoffeePage(items: [
            API.CatalogueCoffee(
                catalogueCoffeeId: pickCoffeeID,
                name: pickCoffeeName,
                available: true,
                vocabularyVersion: Vocabulary.version,
                prefillAttributes: pickPrefill(),
                imageId: pickPictureID,
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000000a1"
            ),
        ] + extra)
    }

    /// The coffee the roaster no longer offers: not in any list, but its detail is still answered (`available: false`).
    static func pickOldCoffee() -> API.CatalogueCoffee {
        API.CatalogueCoffee(
            catalogueCoffeeId: pickOldCoffeeID,
            name: pickOldCoffeeName,
            available: false,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000000a2"
        )
    }

    /// The coffee's detail: no bean yet.
    static func pickCoffeeDetail(_ coffeeID: String, many: Bool = false) -> API.CatalogueCoffeeDetail? {
        guard let coffee = (pickCoffees(many: many).items + [pickOldCoffee()]).first(where: { item in item.catalogueCoffeeId == coffeeID }) else {
            return nil
        }
        return API.CatalogueCoffeeDetail(
            catalogueCoffeeId: coffee.catalogueCoffeeId,
            name: coffee.name,
            available: coffee.available,
            vocabularyVersion: coffee.vocabularyVersion,
            prefillAttributes: coffee.prefillAttributes,
            imageId: coffee.imageId,
            coffeedbUrl: coffee.coffeedbUrl,
            // Only the offered coffee has the roaster's own words.
            roasterDescription: coffee.catalogueCoffeeId == pickCoffeeID ? pickCoffeeDescription : nil
        )
    }

    static let pickCoffeeDescription = "A made-up lot, picked by a made-up farm. This text stands for the words of the roaster."

    /// The three coffees of the day (ADR 0073): the first is the pick flow's coffee (so "Add to shelf" can read
    /// its detail and `POST /beans` answers its bean), the others are made-up. The day ends in 24 hours, so the answer
    /// is current whenever the test runs.
    static let dailySecondCoffeeName = "Cupmark Daily Lot Two"
    static let dailyThirdCoffeeName = "Cupmark Daily Lot Three"

    static func catalogueDaily() -> API.CatalogueDaily? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? calendar.timeZone
        let today = calendar.dateComponents([.year, .month, .day], from: Date())
        guard let year = today.year, let month = today.month, let day = today.day,
              let date = API.CalendarDate(year: year, month: month, day: day),
              let next = API.Timestamp(Date().addingTimeInterval(24 * 60 * 60)) else {
            return nil
        }
        let first = API.CatalogueDailyItem(
            coffee: pickCoffees().items[0],
            roaster: API.RoasterSummary(roasterId: pickRoasterID, name: pickRoasterName, city: catalogueRoasterCity, coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-pick-roasters")
        )
        let second = API.CatalogueDailyItem(
            coffee: API.CatalogueCoffee(
                catalogueCoffeeId: manyID("D", 2),
                name: dailySecondCoffeeName,
                available: true,
                vocabularyVersion: Vocabulary.version,
                prefillAttributes: pickPrefill(),
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000000b2"
            ),
            roaster: API.RoasterSummary(roasterId: pickSecondRoasterID, name: pickSecondRoasterName, city: "Berlin", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-second-roastery")
        )
        let third = API.CatalogueDailyItem(
            coffee: API.CatalogueCoffee(
                catalogueCoffeeId: manyID("D", 3),
                name: dailyThirdCoffeeName,
                available: true,
                vocabularyVersion: Vocabulary.version,
                prefillAttributes: API.BeanAttributes(),
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000000b3"
            ),
            roaster: API.RoasterSummary(roasterId: manyID("R", 3), name: "Cupmark Third Roasters", city: "Hamburg", coffeedbUrl: "https://coffeedb.pro/roasters/cupmark-third-roasters")
        )
        return API.CatalogueDaily(
            date: date,
            nextChangeAt: next,
            coffees: [first, second, third]
        )
    }

    /// The bean `POST /beans` makes from the picked coffee, as the server answers it.
    static func pickBean() -> API.Bean {
        API.Bean(
            beanId: pickBeanID,
            vocabularyVersion: Vocabulary.version,
            verified: false,
            openFoodFactsMatch: false,
            pickedAttributes: pickPrefill(),
            operatorAttributes: API.BeanAttributes(),
            catalogueCoffee: API.BeanCatalogueCoffee(
                catalogueCoffeeId: pickCoffeeID,
                name: pickCoffeeName,
                coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-4000-8000-0000000000a1"
            )
        )
    }

    // MARK: - Values

    private enum FixtureError: Error {
        case invalid
    }

    private static func first<Item: VocabularyItem>(_ type: Item.Type) throws -> Item {
        guard let item = Item.allCases.first else {
            throw FixtureError.invalid
        }
        return item
    }

    private static func brewID(_ index: Int) -> String {
        "01JD000000000000000000BRW\(index)"
    }

    private static func recipeID(_ index: Int) -> String {
        "01JD000000000000000000RCP\(index)"
    }

    private static func shelfEntryInput(beanID: String, roastedDaysAgo: Int, now: Date, calendar: Calendar) throws -> API.ShelfEntryInput {
        API.ShelfEntryInput(
            vocabularyVersion: Vocabulary.version,
            beanId: beanID,
            purchaseDate: try day(daysAgo: roastedDaysAgo - 2, now: now, calendar: calendar),
            roastDate: try day(daysAgo: roastedDaysAgo, now: now, calendar: calendar),
            bagSize: Vocabulary.BagSize.allCases.first,
            priceBand: Vocabulary.PriceBand.allCases.last
        )
    }

    private static func day(daysAgo: Int, now: Date, calendar: Calendar) throws -> API.CalendarDate {
        guard let date = calendar.date(byAdding: .day, value: -daysAgo, to: now) else {
            throw FixtureError.invalid
        }
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        guard let year = parts.year, let month = parts.month, let dayOfMonth = parts.day,
              let value = API.CalendarDate(year: year, month: month, day: dayOfMonth) else {
            throw FixtureError.invalid
        }
        return value
    }

    /// Dose, water, brew time and the normalised grind: fields every method allows.
    private static func parameters(method: Vocabulary.Method, index: Int) -> API.BrewParameters {
        API.BrewParameters(
            method: method,
            doseDg: 180 + index * 10,
            waterG: 300 + index * 20,
            brewTimeS: 180 + index * 15,
            grindNormalised: 4.5
        )
    }

    private static func brewInput(
        method: Vocabulary.Method,
        index: Int,
        daysAgo: Int,
        rated: Bool,
        now: Date,
        secondsAgo: Double = 3600,
        shelfEntryID: String = UITestFixtures.shelfEntryID
    ) throws -> API.BrewInput {
        // Whole seconds an hour (`secondsAgo`) before `now`, minus whole days: a valid, past timestamp.
        let seconds = (now.timeIntervalSince1970 - secondsAgo).rounded(.down) - Double(daysAgo * 86_400)
        guard let brewedAt = API.Timestamp(millisecondsSince1970: Int64(seconds) * 1000) else {
            throw FixtureError.invalid
        }
        return API.BrewInput(
            vocabularyVersion: Vocabulary.version,
            shelfEntryId: shelfEntryID,
            brewedAt: brewedAt,
            parameters: parameters(method: method, index: index),
            rating: rated ? try rating(index) : nil
        )
    }

    /// With this launch argument every rated brew of the fixture has five flavour notes, a window of the
    /// vocabulary's first seven that moves with the brew, so the rating screen has usual notes to offer. Off by
    /// default: other tests read the two notes of the plain fixture.
    static let usualNotesArgument = "-CupmarkUITestUsualNotes"

    private static func flavourNotes(_ index: Int) -> [Vocabulary.FlavourNote] {
        let all = Vocabulary.FlavourNote.allCases
        guard ProcessInfo.processInfo.arguments.contains(usualNotesArgument) else {
            return Array(all.prefix(2))
        }
        return Array(all.dropFirst(index % 3).prefix(RatingDraft.maxFlavourNotes))
    }

    /// A score for every criterion on the scale's half steps, different per brew, two flavour
    /// notes, and buy again on every other brew.
    private static func rating(_ index: Int) throws -> API.Rating {
        let scale = Vocabulary.Ranges.scale
        var values: [String: Double] = [:]
        for (position, criterion) in Vocabulary.Criterion.allCases.enumerated() {
            let steps = Double((position + index) % 8)
            values[criterion.rawValue] = min(scale.maximum, scale.middle + steps * scale.multipleOf - 1)
        }
        let scores = try JSONDecoder().decode(API.Scores.self, from: JSONEncoder().encode(values))
        return API.Rating(
            scores: scores,
            flavourNotes: flavourNotes(index),
            buyAgain: index.isMultiple(of: 2)
        )
    }
}
#endif
