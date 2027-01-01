import XCTest
@testable import Cupmark

/// The generated API types (Generated/API.swift, M2-T7): JSON round trips, the
/// integer dose, the single water temperature, dates, and decoding of ids the
/// bundled vocabulary does not know. Vocabulary values are taken from the
/// generated enums (`allCases.first`), never typed here.
final class APITypesTests: XCTestCase {
    /// An id that is in no vocabulary list.
    private let unknownId = "zz_not_in_any_vocabulary"

    // MARK: - Helpers

    private func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return encoder
    }

    private func first<T: VocabularyItem>(_ type: T.Type) throws -> T {
        try XCTUnwrap(T.allCases.first, "\(T.self) has no entries")
    }

    private func last<T: VocabularyItem>(_ type: T.Type) throws -> T {
        try XCTUnwrap(T.allCases.last, "\(T.self) has no entries")
    }

    /// A server-style ULID; `n` is 0 to 9.
    private func id(_ n: Int) -> API.Id {
        "01JDQ6Y8Z5W4V3T2S1R0P9N8M" + String(n)
    }

    private func timestamp(_ text: String) throws -> API.Timestamp {
        try XCTUnwrap(API.Timestamp(rfc3339: text), text)
    }

    private func day(_ text: String) throws -> API.CalendarDate {
        try XCTUnwrap(API.CalendarDate(text), text)
    }

    private func jsonObject<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try encoder().encode(value)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// `object` with the value at `path` replaced.
    private func replacing(_ path: [String], with value: Any, in object: [String: Any]) -> [String: Any] {
        guard let key = path.first else {
            return object
        }
        var copy = object
        if path.count == 1 {
            copy[key] = value
        } else {
            let child = copy[key] as? [String: Any] ?? [:]
            copy[key] = replacing(Array(path.dropFirst()), with: value, in: child)
        }
        return copy
    }

    // MARK: - Samples, every optional property set

    private func makeAttributes() throws -> API.BeanAttributes {
        try API.BeanAttributes(
            process: first(Vocabulary.Process.self),
            roastLevel: first(Vocabulary.RoastLevel.self),
            origin: last(Vocabulary.Origin.self),
            species: first(Vocabulary.Species.self),
            variety: last(Vocabulary.Variety.self)
        )
    }

    private func makeParameters() throws -> API.BrewParameters {
        var parameters = try API.BrewParameters(
            method: first(Vocabulary.Method.self),
            waterG: 300,
            waterTemperature: .celsius(94),
            brewTimeS: 180,
            grindNormalised: 5.5,
            waterType: first(Vocabulary.WaterType.self),
            milk: last(Vocabulary.MilkType.self),
            grinder: first(Vocabulary.Grinder.self),
            grindSetting: 30.5,
            machineStrength: .mild,
            machineAmount: .espresso
        )
        parameters.doseGrams = 18.5
        return parameters
    }

    private func makeShelfEntry() throws -> API.ShelfEntry {
        let values = try API.ShelfEntryInput(
            vocabularyVersion: Vocabulary.version,
            beanId: id(2),
            purchaseDate: day("2026-11-20"),
            roastDate: day("2026-11-12"),
            bagSize: first(Vocabulary.BagSize.self),
            priceBand: last(Vocabulary.PriceBand.self),
            finished: true,
            finishedDate: day("2026-12-01"),
            position: 3,
            attributeOverrides: makeAttributes()
        )
        return API.ShelfEntry(shelfEntryId: id(4), values: values)
    }

    private func makeBrew() throws -> API.Brew {
        let scores = API.Scores(aroma: 7.5, flavour: 8, aftertaste: 6.5, acidity: 7, body: 6, sweetness: 8.5, balance: 7, overall: 8)
        let intensities = try API.Intensities(
            acidity: first(Vocabulary.IntensityLevel.self),
            body: last(Vocabulary.IntensityLevel.self),
            bitterness: first(Vocabulary.IntensityLevel.self)
        )
        let notes = Array(Vocabulary.FlavourNote.allCases.prefix(Vocabulary.Constants.maxPicks))
        let rating = API.Rating(scores: scores, intensities: intensities, flavourNotes: notes, buyAgain: true)
        let values = try API.BrewInput(
            vocabularyVersion: Vocabulary.version,
            shelfEntryId: id(4),
            brewedAt: timestamp("2026-11-25T08:30:00.123Z"),
            parameters: makeParameters(),
            rating: rating
        )
        return API.Brew(brewId: id(5), values: values)
    }

    private func makeRecipe() throws -> API.Recipe {
        var parameters = try makeParameters()
        let special = try first(Vocabulary.WaterTempSpecial.self)
        parameters.waterTemperature = .special(special)
        return API.Recipe(recipeId: id(6), values: API.RecipeInput(vocabularyVersion: Vocabulary.version, parameters: parameters))
    }

    private func samples() throws -> [any APIObject] {
        let attributes = try makeAttributes()
        let product = API.OpenFoodFactsProduct(name: "Example product", brand: "Example roaster", imageId: id(1), looksLikeCoffee: .yes)
        let roaster = try API.Roaster(
            roasterId: id(7),
            name: "Example roaster",
            city: "Example city",
            website: "https://example.com/",
            countryId: id(8),
            countryCode: "de",
            coffeedbUrl: "https://coffeedb.pro/roasters/example-roaster",
            linkSource: XCTUnwrap(API.RoasterLinkSource.allCases.first)
        )
        let beanCoffee = API.BeanCatalogueCoffee(
            catalogueCoffeeId: id(9),
            name: "Example coffee",
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        )
        let bean = API.Bean(
            beanId: id(2),
            vocabularyVersion: Vocabulary.version,
            verified: true,
            barcode: "4006381333931",
            openFoodFactsMatch: true,
            openFoodFacts: product,
            pickedAttributes: attributes,
            operatorAttributes: API.BeanAttributes(),
            roaster: roaster,
            catalogueCoffee: beanCoffee
        )
        let create = API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            barcode: "4006381333931",
            openFoodFactsConfirmed: true,
            attributes: attributes
        )
        // A barcode and a catalogue coffee exclude each other, so a second request holds the coffee.
        let createFromCoffee = API.BeanCreate(
            vocabularyVersion: Vocabulary.version,
            attributes: attributes,
            catalogueCoffeeId: id(9)
        )
        let roasterCountry = API.RoasterCountry(countryId: id(8), label: "Example country", countryCode: "de")
        let roasterCountries = API.RoasterCountryList(status: .ok, items: [roasterCountry])
        let roasterSummary = API.RoasterSummary(
            roasterId: id(7),
            name: "Example roaster",
            city: "Example city",
            website: "https://roaster.example",
            coffeedbUrl: "https://coffeedb.pro/roasters/example-roaster"
        )
        let roasterPage = API.RoasterPage(items: [roasterSummary], nextCursor: "page_6")
        let tutorialStep = API.TutorialStep(
            stepId: "step_1",
            textEn: "Rinse the filter.",
            textDe: "Spüle den Filter.",
            photoId: id(7)
        )
        let tutorialMethod = try API.TutorialMethod(
            methodId: first(Vocabulary.Method.self),
            revision: 3,
            heroPhotoId: id(8),
            steps: [tutorialStep]
        )
        let tutorials = API.Tutorials(available: true, contractVersion: 1, revision: 5, methods: [tutorialMethod])
        // The AI coach (contract 0.35.0, M15-T4): ids and numbers in, the fixed answer form out.
        let coachCriterion = API.CoachCriterionReading(
            criterion: try first(Vocabulary.Criterion.self),
            direction: try XCTUnwrap(API.DialinDirection.allCases.first),
            score: 2.5
        )
        let coachIntensity = API.CoachIntensityReading(
            dimension: try first(Vocabulary.IntensityDimension.self),
            direction: try XCTUnwrap(API.DialinDirection.allCases.last)
        )
        let coachRequest = API.CoachExplanationRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            parameters: API.BrewParameters(method: try first(Vocabulary.Method.self)),
            criteria: [coachCriterion],
            intensities: [coachIntensity],
            changeIds: [try XCTUnwrap(API.DialinChange.allCases.first)],
            roastLevel: try first(Vocabulary.RoastLevel.self),
            process: try first(Vocabulary.Process.self),
            origin: try first(Vocabulary.Origin.self),
            daysSinceRoast: 12
        )
        let coachAnswer = API.CoachExplanation(
            topic: try XCTUnwrap(API.CoachTopic.allCases.first),
            changeIds: [try XCTUnwrap(API.DialinChange.allCases.first)],
            text: "A finer grind slows the water down.",
            language: .en,
            creditsLeftThisMonth: 497,
            creditsAllowanceThisMonth: 500
        )
        let coachShopCandidate = API.CoachShopCandidate(
            position: 1,
            rank: 1,
            fitPercent: 80,
            roastLevel: try first(Vocabulary.RoastLevel.self),
            process: try first(Vocabulary.Process.self),
            origin: try first(Vocabulary.Origin.self),
            species: try first(Vocabulary.Species.self),
            variety: try first(Vocabulary.Variety.self),
            flavourCategories: [.fruity]
        )
        let coachShopTaste = API.CoachShopTaste(
            ratedBrews: 12,
            wellRatedBrews: 7,
            roastLevels: [try first(Vocabulary.RoastLevel.self)],
            processes: [try first(Vocabulary.Process.self)],
            origins: [try first(Vocabulary.Origin.self)],
            flavourCategories: [.fruity]
        )
        let coachShopRequest = API.CoachShopRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            candidates: [coachShopCandidate],
            unknownBags: 1,
            taste: coachShopTaste
        )
        let coachShopAnswer = API.CoachShopExplanation(
            topic: try XCTUnwrap(API.CoachTopic.allCases.first),
            candidatePositions: [1],
            text: "The first bag matches the fruity coffees you rate well.",
            language: .en,
            creditsLeftThisMonth: 497,
            creditsAllowanceThisMonth: 500
        )
        let coachBrewRequest = API.CoachBrewStepRequest(
            vocabularyVersion: Vocabulary.version,
            language: .en,
            method: try first(Vocabulary.Method.self),
            step: "bloom",
            stepIndex: 2,
            stepTotal: 5,
            elapsedSeconds: 45,
            brewSession: id(7),
            doseDg: 180,
            waterG: 300,
            waterTempC: 94,
            grindNormalised: 0.5,
            brewTimeS: 180,
            machineStrength: try first(Vocabulary.MachineStrength.self),
            machineAmount: try first(Vocabulary.MachineAmount.self),
            question: "Is my grind too fine?",
            memory: "AQ_c2VhbGVk-bWVtb3J5"
        )
        let coachBrewAnswer = API.CoachBrewStep(
            topic: try XCTUnwrap(API.CoachTopic.allCases.first),
            text: "Let the bed bloom until the surface settles.",
            brewSession: id(7),
            stepsLeft: 3,
            language: .en,
            creditsLeftThisMonth: 149,
            creditsAllowanceThisMonth: 150,
            memory: "AQ_c2VhbGVk-bWVtb3J5"
        )
        let coachRatingRequest = API.CoachRatingRequest(
            vocabularyVersion: Vocabulary.version,
            surface: .explain,
            rating: .notHelpful,
            method: try first(Vocabulary.Method.self),
            reason: "Too long."
        )
        let coachStatus = API.CoachStatus(available: true, creditsLeftThisMonth: 150, creditsAllowanceThisMonth: 150)
        let coachError = API.CoachError(code: try XCTUnwrap(API.CoachErrorCode.allCases.first), retryAfterSeconds: 10)
        let coffeeUrl = "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000"
        let coffee = API.CatalogueCoffee(
            catalogueCoffeeId: id(9),
            name: "Example coffee",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: attributes,
            imageId: id(1),
            flavourCategories: [.fruity, .floral],
            coffeedbUrl: coffeeUrl
        )
        let coffeePage = API.CatalogueCoffeePage(items: [coffee], nextCursor: "page_7")
        let candidate = API.HighlightLookCandidate(catalogueCoffeeId: id(1), imageId: id(2))
        let dailyItem = API.CatalogueDailyItem(coffee: coffee, roaster: roasterSummary, lookUnchecked: true)
        let daily = API.CatalogueDaily(
            date: try day("2026-12-08"),
            nextChangeAt: try timestamp("2026-12-09T00:00:00.000Z"),
            coffees: [dailyItem],
            countryId: id(3),
            isDefaultList: false,
            lookCandidates: [candidate]
        )
        let coffeeDetail = API.CatalogueCoffeeDetail(
            catalogueCoffeeId: id(9),
            name: "Example coffee",
            available: false,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: attributes,
            imageId: id(1),
            flavourCategories: [.citrus],
            coffeedbUrl: coffeeUrl,
            beanId: id(2),
            roasterDescription: "A made-up description.\nIts second line."
        )
        let fields = API.LabelPhotoUploadFields(
            key: "uploads/\(id(3)).jpg",
            bucket: "cupmark-test-photos",
            contentType: "image/jpeg",
            policy: "cG9saWN5",
            xAmzAlgorithm: "AWS4-HMAC-SHA256",
            xAmzCredential: "TESTCREDENTIAL0000/20261125/eu-central-1/s3/aws4_request",
            xAmzDate: "20261125T083000Z",
            xAmzSecurityToken: "dG9rZW4=",
            xAmzSignature: String(repeating: "0", count: 64)
        )
        let form = API.LabelPhotoUploadForm(url: "https://cupmark-test-photos.s3.eu-central-1.amazonaws.com/", fields: fields)
        let upload = try API.LabelPhotoUpload(
            photoId: id(3),
            upload: form,
            expiresAt: timestamp("2026-11-25T08:40:00.000Z"),
            maxBytes: 8_388_608
        )
        let shelfEntry = try makeShelfEntry()
        let shelfPage = API.ShelfEntryPage(items: [shelfEntry], nextCursor: "page_2", syncCursor: "sync_1", deletedIds: [id(1)], fullResync: false)
        let brew = try makeBrew()
        let rating = try XCTUnwrap(brew.values.rating)
        let intensities = try XCTUnwrap(rating.intensities)
        let bareParameters = API.BrewParameters(method: brew.values.parameters.method)
        let brewPage = API.BrewPage(items: [brew, brew], nextCursor: "page_3", syncCursor: "sync_2", deletedIds: [id(2)], fullResync: false)
        let recipe = try makeRecipe()
        let recipePage = API.RecipePage(items: [recipe], nextCursor: "page_4", syncCursor: "sync_3", deletedIds: [id(3)], fullResync: false)
        let consent = API.Consent(contributeToAggregates: true, aiCoach: true, coachReview: false, sharingOptOut: false, contributeShelfStatistics: true, contributeRoasterTalks: true, offers: false, agreementsVersion: 1, aiTermsVersion: 1)
        let sharing = API.Sharing(countsInAggregates: true, optOutAvailable: true)
        let agreements = try API.Agreements(answeredAt: timestamp("2026-12-21T10:00:00.000Z"), aiTermsAt: timestamp("2026-12-21T10:05:00.000Z"), agreementsVersion: 1, aiTermsVersion: 1)
        let locale = try XCTUnwrap(VocabularyLanguage.allCases.first)
        let subscription = try API.Subscription(
            productId: XCTUnwrap(API.SubscriptionProduct.allCases.first),
            expiresAt: timestamp("2027-01-01T00:00:00.000Z"),
            source: .appleTransaction,
            environment: .sandbox
        )
        let entitlement = try API.Entitlement(
            state: .subscribed,
            trialEndsOn: day("2026-12-31"),
            expiresOn: day("2027-01-01"),
            subscription: subscription
        )
        let profile = API.Profile(locale: locale, consent: consent, entitlement: entitlement, sharing: sharing, agreements: agreements)
        let profileInput = API.ProfileInput(locale: locale, consent: consent)
        let transaction = API.SubscriptionTransactionRequest(signedTransaction: "aGVhZGVy.cGF5bG9hZA.c2ln")
        let stats = API.CriterionStats(mean: 7.5, spread: 1.5)
        let communityCriteria = API.CommunityCriteria(
            aroma: stats, flavour: stats, aftertaste: stats, acidity: stats,
            body: stats, sweetness: stats, balance: stats, overall: stats
        )
        let levelShares = API.IntensityShares(low: 0.25, medium: 0.5, high: 0.25)
        let communityIntensities = API.CommunityIntensities(acidity: levelShares, body: levelShares, bitterness: levelShares)
        let methodOverall = try API.MethodOverall(method: first(Vocabulary.Method.self), overall: 8)
        let community = API.Community(
            status: .ok,
            verified: true,
            overall: 7.5,
            raters: 12,
            criteria: communityCriteria,
            buyAgainShare: 0.75,
            intensities: communityIntensities,
            flavourNotes: Array(Vocabulary.FlavourNote.allCases.prefix(Vocabulary.Constants.maxPicks)),
            methods: [methodOverall]
        )
        let topRecipes = API.TopRecipes(
            status: .ok,
            ratio: API.RatioRange(low: 150, high: 170),
            waterTempC: API.TemperatureRange(low: 92, high: 96),
            grindNormalised: API.GrindRange(low: 8, high: 12),
            brewTimeS: API.BrewTimeRange(low: 25, high: 31),
            machineStrength: .strong,
            machineAmount: .extraLong
        )
        let rankingItem = API.RankingItem(beanId: id(7), overall: 8.5, raters: 3)
        let shelfCommunityItems = try API.ShelfCommunityStatus.allCases.map { status in
            API.ShelfCommunityItem(
                beanId: id(8),
                status: status,
                verified: status == .ok || status == .overallOnly ? true : nil,
                overall: status == .ok || status == .overallOnly ? 8.1 : nil,
                raters: status == .ok || status == .overallOnly ? 4 : nil,
                buyAgainShare: status == .ok ? 0.75 : nil,
                flavourNotes: status == .ok ? [try first(Vocabulary.FlavourNote.self)] : nil
            )
        }
        let shelfCommunity = API.ShelfCommunity(items: shelfCommunityItems)
        let rankingPage = API.RankingPage(status: .ok, items: [rankingItem], nextCursor: "page_5")
        // Offers (ADR 0081): one offer with every optional set, one without, and the status.
        let offerWithCode = API.Offer(placementId: "roaster_one", offerKind: .couponCode, discount: .pct10, source: .operatorCurated, code: "SAVE10")
        let offerPlain = API.Offer(placementId: "roaster_two", offerKind: .ownShopLink, source: .coffeedb)
        let beanOffers = API.BeanOffers(offers: [offerWithCode, offerPlain])
        // Deals (ADR 0121): one deal with every optional set, one without.
        let dealBag = API.DealBag(placementId: "awinp_1", productName: "Example coffee", brand: "Example brand", imageId: id(2), barcode: "4006381333931")
        let dealFull = API.Deal(
            placementId: "roaster_one",
            offerKind: .couponCode,
            code: "SAVE15",
            validUntil: API.CalendarDate(year: 2026, month: 12, day: 31),
            shopName: "Example shop",
            title: "Example deal",
            shortText: "Example short text.",
            bags: [dealBag]
        )
        let dealPlain = API.Deal(placementId: "roaster_two", offerKind: .partnerLink, shopName: "Other shop", title: "Other deal", shortText: "Other text.")
        let deals = API.Deals(deals: [dealFull, dealPlain])
        // The offer for one coffee (ADR 0127): one entry with a deal, one without.
        let offerCoffee = API.OfferCoffee(barcode: "4006381333931", placementId: "awino_1", shop: .roastmarket, dealId: "awin_1")
        let offerCoffeePlain = API.OfferCoffee(barcode: "4006381333948", placementId: "awino_2", shop: .roastmarket)
        let offerCoffees = API.OfferCoffees(coffees: [offerCoffee, offerCoffeePlain])
        // Editorial lists (ADR 0081): a page with a cursor and the coffees of one list.
        let editorialList = API.EditorialList(listId: id(9), title: "Example list", blurb: "Example blurb.", coffeeTotal: 12, free: true, editorial: true)
        let editorialListPage = API.EditorialListPage(items: [editorialList], nextCursor: "page_8")
        let editorialListCoffees = API.EditorialListCoffees(listId: id(9), beanIds: [id(1), id(2)])
        let offersStatus = API.OffersStatus(available: true, dealsAvailable: true)
        let feedback = try API.FeedbackRequest(
            vocabularyVersion: Vocabulary.version,
            topic: first(Vocabulary.FeedbackTopic.self),
            satisfaction: 4,
            appVersion: "1.2.3",
            message: "More grinders, please."
        )
        let placementItem = try API.PlacementEventItem(placementId: "roaster_one", event: first(Vocabulary.PlacementEvent.self))
        let placementBatch = API.PlacementEventsRequest(vocabularyVersion: Vocabulary.version, items: [placementItem])
        // Curated entries and trusted contributors (M8-T1, ADR 0069). A curated bean has no catalogue coffee.
        let curated = API.BeanCurated(name: "Example espresso", makerId: id(4), maker: "Example roaster", imageId: id(1), revision: 2)
        let curatedBean = API.Bean(
            beanId: id(3),
            vocabularyVersion: Vocabulary.version,
            verified: true,
            openFoodFactsMatch: false,
            pickedAttributes: attributes,
            operatorAttributes: attributes,
            curated: curated
        )
        let curatedMaker = API.CuratedMaker(makerId: id(4), name: "Example roaster")
        let curatedMakers = API.CuratedMakerPage(items: [curatedMaker], nextCursor: "page_8")
        let curatedCoffees = API.CuratedCoffeePage(items: [curatedBean], nextCursor: "page_9")
        let contributor = API.ContributorStatus(contributorCode: "7K3M9Q2XRT", contributor: true, publicationConsent: true)
        let contributorConsent = API.ContributorConsent(publicationConsent: false)
        let contribution = API.ContributionInput(
            vocabularyVersion: Vocabulary.version,
            barcode: "4006381333931",
            name: "Example espresso",
            maker: "Example roaster",
            attributes: attributes
        )
        // A bean and a barcode exclude each other, and a picked maker replaces a typed one, so a second request holds them.
        let contributionForBean = API.ContributionInput(
            vocabularyVersion: Vocabulary.version,
            beanId: id(2),
            makerId: id(4),
            attributes: API.BeanAttributes()
        )
        let submitted = try API.Contribution(
            contributionId: id(8),
            state: XCTUnwrap(API.ContributionState.allCases.first),
            createdAt: timestamp("2026-12-06T10:00:00.000Z"),
            beanId: id(2),
            barcode: "4006381333931",
            photoIds: [id(9)]
        )
        let submissions = API.ContributionPage(items: [submitted], nextCursor: "page_10")
        // A shelf entry whose bean has a published curated entry carries its revision (ADR 0069 point 7).
        var shelfEntryWithRevision = shelfEntry
        shelfEntryWithRevision.curatedRevision = 2

        var all: [any APIObject] = []
        all.append(attributes)
        all.append(API.BeanAttributes())
        all.append(create)
        all.append(bean)
        all.append(beanCoffee)
        all.append(roaster)
        all.append(product)
        all.append(fields)
        all.append(form)
        all.append(upload)
        all.append(shelfEntry.values)
        all.append(shelfEntry)
        all.append(shelfPage)
        all.append(brew.values.parameters)
        all.append(recipe.values.parameters)
        all.append(bareParameters)
        all.append(rating.scores)
        all.append(intensities)
        all.append(rating)
        all.append(brew.values)
        all.append(brew)
        all.append(brewPage)
        all.append(recipe.values)
        all.append(recipe)
        all.append(recipePage)
        all.append(consent)
        all.append(sharing)
        all.append(agreements)
        all.append(profile)
        all.append(profileInput)
        all.append(subscription)
        all.append(entitlement)
        all.append(transaction)
        all.append(stats)
        all.append(communityCriteria)
        all.append(levelShares)
        all.append(communityIntensities)
        all.append(methodOverall)
        all.append(community)
        all.append(rankingItem)
        all.append(rankingPage)
        all.append(beanOffers)
        all.append(offerWithCode)
        all.append(offerPlain)
        all.append(offersStatus)
        all.append(offerCoffee)
        all.append(offerCoffeePlain)
        all.append(offerCoffees)
        all.append(editorialList)
        all.append(editorialListPage)
        all.append(editorialListCoffees)
        all.append(deals)
        all.append(dealBag)
        all.append(dealFull)
        all.append(dealPlain)
        all.append(shelfCommunity)
        all.append(contentsOf: shelfCommunityItems as [any APIObject])
        all.append(topRecipes)
        all.append(topRecipes.ratio ?? API.RatioRange())
        all.append(topRecipes.waterTempC ?? API.TemperatureRange())
        all.append(topRecipes.grindNormalised ?? API.GrindRange())
        all.append(topRecipes.brewTimeS ?? API.BrewTimeRange())
        all.append(feedback)
        all.append(placementItem)
        all.append(placementBatch)
        all.append(createFromCoffee)
        all.append(roasterCountry)
        all.append(roasterCountries)
        all.append(roasterSummary)
        all.append(roasterPage)
        all.append(tutorialStep)
        all.append(tutorialMethod)
        all.append(tutorials)
        all.append(coachCriterion)
        all.append(coachIntensity)
        all.append(coachRequest)
        all.append(coachAnswer)
        all.append(coachShopCandidate)
        all.append(coachShopTaste)
        all.append(coachShopRequest)
        all.append(coachShopAnswer)
        all.append(coachBrewRequest)
        all.append(coachRatingRequest)
        all.append(coachBrewAnswer)
        all.append(coachStatus)
        all.append(coachError)
        all.append(API.ConsentError(code: .consentRequired))
        all.append(coffee)
        all.append(coffeePage)
        all.append(dailyItem)
        all.append(candidate)
        all.append(API.LookResultReport(result: .good))
        all.append(daily)
        all.append(coffeeDetail)
        all.append(curated)
        all.append(curatedBean)
        all.append(curatedMaker)
        all.append(curatedMakers)
        all.append(curatedCoffees)
        all.append(contributor)
        all.append(contributorConsent)
        all.append(contribution)
        all.append(contributionForBean)
        all.append(submitted)
        all.append(submissions)
        all.append(shelfEntryWithRevision)
        return all
    }

    // MARK: - Contract walk

    /// Fails on any property of `json` that `schema` does not have, and on any null; records the
    /// properties seen per schema in `seen`.
    private func assertContractProperties(
        _ json: Any,
        schema: String,
        path: String,
        seen: inout [String: Set<String>],
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        guard let object = json as? [String: Any] else {
            return XCTFail("\(path) is not a JSON object", file: file, line: line)
        }
        guard let allowed = API.Schemas.properties[schema] else {
            return XCTFail("\(schema) is not a generated schema", file: file, line: line)
        }
        let nested = API.Schemas.nested[schema] ?? [:]
        seen[schema, default: []].formUnion(object.keys)
        for (key, value) in object {
            XCTAssertTrue(allowed.contains(key), "\(path).\(key) is not a property of \(schema)", file: file, line: line)
            XCTAssertFalse(value is NSNull, "\(path).\(key) is encoded as null", file: file, line: line)
            guard let child = nested[key] else {
                continue
            }
            if let list = value as? [Any] {
                for (index, element) in list.enumerated() {
                    assertContractProperties(element, schema: child, path: "\(path).\(key)[\(index)]", seen: &seen, file: file, line: line)
                }
            } else {
                assertContractProperties(value, schema: child, path: "\(path).\(key)", seen: &seen, file: file, line: line)
            }
        }
    }

    private func assertRoundTrip<T: APIObject>(_ value: T, seen: inout [String: Set<String>]) throws {
        let data = try encoder().encode(value)
        let decoded = try JSONDecoder().decode(T.self, from: data)
        XCTAssertEqual(decoded, value, "\(T.schemaName) changed in a JSON round trip")
        XCTAssertEqual(try encoder().encode(decoded), data, "\(T.schemaName) encodes differently after a round trip")
        let json = try JSONSerialization.jsonObject(with: data)
        assertContractProperties(json, schema: T.schemaName, path: T.schemaName, seen: &seen)
    }

    // MARK: - Round trips and unknown properties

    func testEveryGeneratedTypeRoundTripsThroughJSON() throws {
        let all = try samples()
        var seen: [String: Set<String>] = [:]
        for sample in all {
            try assertRoundTrip(sample, seen: &seen)
        }
        let covered = Set(all.map { type(of: $0).schemaName })
        XCTAssertEqual(covered, Set(API.Schemas.properties.keys), "every generated type needs a sample")
        // Together the samples set every property of every schema, so the walk saw all of them.
        for (schema, properties) in API.Schemas.properties {
            XCTAssertEqual(seen[schema] ?? [], properties, "\(schema): properties not exercised or unknown")
        }
    }

    func testPropertyNamesMatchTheContractShape() {
        let types: [any APIObject.Type] = [
            API.BeanAttributes.self, API.BeanCreate.self, API.Bean.self, API.BeanCatalogueCoffee.self, API.Roaster.self, API.OpenFoodFactsProduct.self,
            API.LabelPhotoUpload.self, API.LabelPhotoUploadForm.self, API.LabelPhotoUploadFields.self,
            API.ShelfEntryInput.self, API.ShelfEntry.self, API.ShelfEntryPage.self,
            API.BrewParameters.self, API.Scores.self, API.Intensities.self, API.Rating.self,
            API.BrewInput.self, API.Brew.self, API.BrewPage.self,
            API.RecipeInput.self, API.Recipe.self, API.RecipePage.self,
            API.Consent.self, API.Sharing.self, API.Agreements.self, API.Profile.self, API.ProfileInput.self,
            API.Subscription.self, API.Entitlement.self, API.SubscriptionTransactionRequest.self,
            API.CriterionStats.self, API.CommunityCriteria.self, API.IntensityShares.self, API.CommunityIntensities.self,
            API.MethodOverall.self, API.Community.self, API.RankingItem.self, API.RankingPage.self,
            API.ShelfCommunityItem.self, API.ShelfCommunity.self,
            API.Offer.self, API.BeanOffers.self, API.OffersStatus.self,
            API.OfferCoffee.self, API.OfferCoffees.self,
            API.DealBag.self, API.Deal.self, API.Deals.self,
            API.EditorialList.self, API.EditorialListPage.self, API.EditorialListCoffees.self,
            API.RatioRange.self, API.TemperatureRange.self, API.GrindRange.self, API.BrewTimeRange.self, API.TopRecipes.self,
            API.FeedbackRequest.self, API.PlacementEventItem.self, API.PlacementEventsRequest.self,
            API.RoasterCountry.self, API.RoasterCountryList.self, API.RoasterSummary.self, API.RoasterPage.self,
            API.TutorialStep.self, API.TutorialMethod.self, API.Tutorials.self,
            API.CoachRatingRequest.self,
            API.CoachCriterionReading.self, API.CoachIntensityReading.self, API.CoachExplanationRequest.self,
            API.CoachExplanation.self, API.CoachShopCandidate.self, API.CoachShopTaste.self,
            API.CoachShopRequest.self, API.CoachShopExplanation.self,
            API.CoachBrewStepRequest.self, API.CoachBrewStep.self, API.CoachStatus.self, API.CoachError.self, API.ConsentError.self,
            API.CatalogueCoffee.self, API.CatalogueCoffeePage.self, API.CatalogueCoffeeDetail.self,
            API.CatalogueDailyItem.self, API.CatalogueDaily.self, API.HighlightLookCandidate.self, API.LookResultReport.self,
            API.BeanCurated.self, API.CuratedMaker.self, API.CuratedMakerPage.self, API.CuratedCoffeePage.self,
            API.ContributorStatus.self, API.ContributorConsent.self,
            API.ContributionInput.self, API.Contribution.self, API.ContributionPage.self,
        ]
        XCTAssertEqual(Set(types.map { $0.schemaName }), Set(API.Schemas.properties.keys))
        for type in types {
            XCTAssertEqual(type.propertyNames, API.Schemas.properties[type.schemaName], type.schemaName)
        }
    }

    func testNoUnknownPropertyIsEverEncoded() throws {
        // Unset optionals are left out, not sent as null.
        let bare = try jsonObject(API.BrewParameters(method: first(Vocabulary.Method.self)))
        XCTAssertEqual(Set(bare.keys), ["method"])
        XCTAssertEqual(Set(try jsonObject(API.BeanAttributes()).keys), [])

        // undecodableItems is never encoded.
        let good = try jsonObject(makeBrew())
        let bad = replacing(["values", "parameters", "method"], with: unknownId, in: good)
        let data = try JSONSerialization.data(withJSONObject: ["items": [good, bad]])
        let page = try JSONDecoder().decode(API.BrewPage.self, from: data)
        XCTAssertEqual(page.undecodableItems.count, 1)
        XCTAssertEqual(Set(try jsonObject(page).keys), ["items"])

        // Every key that is encoded is a contract property, at every depth.
        var seen: [String: Set<String>] = [:]
        for sample in try samples() {
            let json = try JSONSerialization.jsonObject(with: encoder().encode(sample))
            assertContractProperties(json, schema: type(of: sample).schemaName, path: "sample", seen: &seen)
        }
    }

    // MARK: - Dose (ADR 0004)

    func testDoseOf18Point5GramsEncodesAsDoseDg185() throws {
        var parameters = try API.BrewParameters(method: first(Vocabulary.Method.self))
        parameters.doseGrams = 18.5
        XCTAssertEqual(parameters.doseDg, 185)
        let data = try encoder().encode(parameters)
        XCTAssertTrue(String(decoding: data, as: UTF8.self).contains("\"dose_dg\":185"), String(decoding: data, as: UTF8.self))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(object["dose_dg"] as? Int, 185)
        XCTAssertEqual(try XCTUnwrap(parameters.doseGrams), 18.5, accuracy: 1e-9)
    }

    func testDoseGramsRoundsToADecigramAndNeverTraps() throws {
        var parameters = try API.BrewParameters(method: first(Vocabulary.Method.self))
        parameters.doseGrams = 18.3
        XCTAssertEqual(parameters.doseDg, 183)
        parameters.doseGrams = 18.04
        XCTAssertEqual(parameters.doseDg, 180)
        parameters.doseGrams = .nan
        XCTAssertNil(parameters.doseDg)
        parameters.doseGrams = .infinity
        XCTAssertNil(parameters.doseDg)
        parameters.doseGrams = 1e300
        XCTAssertNil(parameters.doseDg)
        parameters.doseGrams = nil
        XCTAssertNil(parameters.doseDg)
    }

    // MARK: - Water temperature

    func testWaterTemperatureIsOneValueOnTheWire() throws {
        let method = try first(Vocabulary.Method.self)
        let special = try first(Vocabulary.WaterTempSpecial.self)

        let celsius = try jsonObject(API.BrewParameters(method: method, waterTemperature: .celsius(94)))
        XCTAssertEqual(celsius["water_temp_c"] as? Int, 94)
        XCTAssertNil(celsius["water_temp_special"])

        let cold = try jsonObject(API.BrewParameters(method: method, waterTemperature: .special(special)))
        XCTAssertEqual(cold["water_temp_special"] as? String, special.rawValue)
        XCTAssertNil(cold["water_temp_c"])

        let decoded = try JSONDecoder().decode(API.BrewParameters.self, from: JSONSerialization.data(withJSONObject: cold))
        XCTAssertEqual(decoded.waterTemperature, .special(special))
    }

    func testBothWaterTemperaturesFailToDecode() throws {
        var object = try jsonObject(API.BrewParameters(method: first(Vocabulary.Method.self), waterTemperature: .celsius(94)))
        object["water_temp_special"] = try first(Vocabulary.WaterTempSpecial.self).rawValue
        let data = try JSONSerialization.data(withJSONObject: object)
        XCTAssertThrowsError(try JSONDecoder().decode(API.BrewParameters.self, from: data)) { error in
            guard case DecodingError.dataCorrupted = error else {
                return XCTFail("expected dataCorrupted, got \(error)")
            }
        }
    }

    // MARK: - Unknown vocabulary ids

    func testABrewWithAnUnknownIdFailsAloneInItsPage() throws {
        XCTAssertNil(Vocabulary.Method(rawValue: unknownId))
        XCTAssertNil(Vocabulary.FlavourNote(rawValue: unknownId))
        let brew = try makeBrew()
        let good = try jsonObject(brew)
        let badMethod = replacing(["values", "parameters", "method"], with: unknownId, in: good)
        let badNote = replacing(["values", "rating", "flavour_notes"], with: [unknownId], in: good)
        let body: [String: Any] = ["items": [good, badMethod, good, badNote], "next_cursor": "page_2"]
        let data = try JSONSerialization.data(withJSONObject: body)

        let page = try JSONDecoder().decode(API.BrewPage.self, from: data)
        XCTAssertEqual(page.items, [brew, brew])
        XCTAssertEqual(page.nextCursor, "page_2")
        XCTAssertEqual(page.undecodableItems.map(\.index), [1, 3])
        XCTAssertEqual(page.undecodableItems.map(\.property), ["items", "items"])

        // The same item on its own throws a decoding error; it never traps.
        for bad in [badMethod, badNote] {
            let single = try JSONSerialization.data(withJSONObject: bad)
            XCTAssertThrowsError(try JSONDecoder().decode(API.Brew.self, from: single)) { error in
                XCTAssertTrue(error is DecodingError, "\(error)")
            }
        }
    }

    func testShelfEntriesAndRecipesWithUnknownIdsFailAlone() throws {
        let entry = try makeShelfEntry()
        let goodEntry = try jsonObject(entry)
        let badEntry = replacing(["values", "bag_size"], with: unknownId, in: goodEntry)
        let shelf = try JSONDecoder().decode(
            API.ShelfEntryPage.self,
            from: JSONSerialization.data(withJSONObject: ["items": [badEntry, goodEntry]])
        )
        XCTAssertEqual(shelf.items, [entry])
        XCTAssertEqual(shelf.undecodableItems.map(\.index), [0])

        let recipe = try makeRecipe()
        let goodRecipe = try jsonObject(recipe)
        let badRecipe = replacing(["values", "parameters", "milk"], with: unknownId, in: goodRecipe)
        let recipes = try JSONDecoder().decode(
            API.RecipePage.self,
            from: JSONSerialization.data(withJSONObject: ["items": [goodRecipe, badRecipe]])
        )
        XCTAssertEqual(recipes.items, [recipe])
        XCTAssertEqual(recipes.undecodableItems.map(\.index), [1])
    }

    func testAPageOfOnlyUnknownItemsDecodesEmpty() throws {
        let bad = replacing(["values", "parameters", "method"], with: unknownId, in: try jsonObject(makeBrew()))
        let page = try JSONDecoder().decode(API.BrewPage.self, from: JSONSerialization.data(withJSONObject: ["items": [bad, bad]]))
        XCTAssertEqual(page.items, [])
        XCTAssertEqual(page.undecodableItems.count, 2)
    }

    func testAnUnknownLocaleFailsToDecodeTheProfile() throws {
        let profile = try API.Profile(locale: XCTUnwrap(VocabularyLanguage.allCases.first), consent: API.Consent(contributeToAggregates: false))
        let bad = replacing(["locale"], with: unknownId, in: try jsonObject(profile))
        XCTAssertThrowsError(try JSONDecoder().decode(API.Profile.self, from: JSONSerialization.data(withJSONObject: bad)))
    }

    // MARK: - Criteria and intensity subscripts

    func testScoresAndIntensitiesBySubscript() throws {
        var scores = API.Scores(aroma: 1, flavour: 1, aftertaste: 1, acidity: 1, body: 1, sweetness: 1, balance: 1, overall: 1)
        for (offset, criterion) in Vocabulary.Criterion.allCases.enumerated() {
            scores[criterion] = 1 + Double(offset) / 2
        }
        for (offset, criterion) in Vocabulary.Criterion.allCases.enumerated() {
            XCTAssertEqual(scores[criterion], 1 + Double(offset) / 2, criterion.rawValue)
        }
        var intensities = API.Intensities()
        let level = try last(Vocabulary.IntensityLevel.self)
        for dimension in Vocabulary.IntensityDimension.allCases {
            XCTAssertNil(intensities[dimension])
            intensities[dimension] = level
            XCTAssertEqual(intensities[dimension], level)
        }
    }

    // MARK: - Calendar dates

    func testCalendarDateIsADayWithoutATimeZone() throws {
        let date = try day("2026-11-25")
        XCTAssertEqual(date.description, "2026-11-25")
        XCTAssertEqual(String(decoding: try encoder().encode([date]), as: UTF8.self), "[\"2026-11-25\"]")
        XCTAssertEqual(try JSONDecoder().decode([API.CalendarDate].self, from: Data("[\"2026-11-25\"]".utf8)), [date])

        // The day a moment falls on depends only on the time zone passed in.
        let instant = try timestamp("2026-11-25T23:30:00.000Z").date
        let utc = try XCTUnwrap(TimeZone(secondsFromGMT: 0))
        let east = try XCTUnwrap(TimeZone(secondsFromGMT: 2 * 3600))
        XCTAssertEqual(API.CalendarDate(date: instant, timeZone: utc), date)
        XCTAssertEqual(API.CalendarDate(date: instant, timeZone: east), try day("2026-11-26"))
        XCTAssertLessThan(date, try day("2026-11-26"))
        XCTAssertLessThan(try day("2025-12-31"), date)
    }

    func testCalendarDateRejectsAnythingButAnExistingDay() throws {
        XCTAssertNotNil(API.CalendarDate("2024-02-29"))
        for text in ["2023-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "0000-01-01", "2026-1-05", "26-11-25", "2026-11-25T00:00:00Z", "+026-11-25", "2026/11/25", ""] {
            XCTAssertNil(API.CalendarDate(text), text)
        }
        XCTAssertThrowsError(try JSONDecoder().decode([API.CalendarDate].self, from: Data("[\"2026-02-30\"]".utf8)))
        XCTAssertNil(API.CalendarDate(year: 2026, month: 2, day: 29))
    }

    // MARK: - Timestamps

    func testTimestampsAreRFC3339WithFractionalSeconds() throws {
        let value = try timestamp("2026-11-25T09:30:00.123+01:00")
        XCTAssertEqual(value.description, "2026-11-25T08:30:00.123Z")
        XCTAssertEqual(String(decoding: try encoder().encode([value]), as: UTF8.self), "[\"2026-11-25T08:30:00.123Z\"]")
        XCTAssertEqual(try timestamp("2026-11-25T08:30:00Z").description, "2026-11-25T08:30:00.000Z")
        XCTAssertEqual(API.Timestamp(millisecondsSince1970: -1)?.description, "1969-12-31T23:59:59.999Z")
        XCTAssertNil(API.Timestamp(rfc3339: "2026-11-25"))
        XCTAssertThrowsError(try JSONDecoder().decode([API.Timestamp].self, from: Data("[\"yesterday\"]".utf8)))
    }

    func testTimestampsSurviveARoundTripExactly() throws {
        for milliseconds: Int64 in [0, 1, 999, 1_764_059_400_123, -62_135_596_800_000, 253_402_300_799_999] {
            let value = try XCTUnwrap(API.Timestamp(millisecondsSince1970: milliseconds))
            let decoded = try JSONDecoder().decode([API.Timestamp].self, from: encoder().encode([value]))
            XCTAssertEqual(decoded, [value], "\(milliseconds)")
        }
        XCTAssertNil(API.Timestamp(millisecondsSince1970: API.Timestamp.validRange.upperBound + 1))
        XCTAssertNotNil(API.Timestamp(Date()))
        XCTAssertNil(API.Timestamp(Date.distantFuture.addingTimeInterval(1e12)))
    }

    // MARK: - Paid tier (M4-T2, ADR 0046)

    func testTheProfileRequestHasNoEntitlementAndTheProtocolListsAreTheContractsOnes() {
        XCTAssertEqual(API.Schemas.properties["ProfileInput"], ["consent", "locale"])
        XCTAssertEqual(API.Schemas.properties["Profile"], ["agreements", "consent", "entitlement", "locale", "sharing"])
        XCTAssertEqual(API.Endpoint.putProfile.requestSchema, "ProfileInput")
        XCTAssertEqual(API.EntitlementState.allCases.map(\.rawValue), ["trial", "subscribed", "expired", "free"])
        XCTAssertEqual(API.SubscriptionEnvironment.allCases.map(\.rawValue), ["sandbox", "production"])
        XCTAssertEqual(API.SubscriptionSource.allCases.map(\.rawValue), ["apple_transaction"])
        XCTAssertEqual(API.Endpoint.postSubscriptionTransaction.responseSchema, "Entitlement")
        XCTAssertEqual(API.Endpoint.postSubscriptionTransaction.documentedErrorStatuses, [400, 401, 409, 429])
    }

    func testTheCoachContractIsTheOneOfTheAddendum() {
        // M15-T4 (ADR 0078): closed lists, the two routes and the optional consent flags.
        XCTAssertEqual(API.CoachTopic.allCases.map(\.rawValue), ["preparation", "process", "tasting", "not_coffee"])
        XCTAssertEqual(API.DialinDirection.allCases.map(\.rawValue), ["too_high", "too_low"])
        XCTAssertEqual(API.CoachErrorCode.allCases.count, 9)
        XCTAssertEqual(API.Endpoint.postCoachExplanation.path, "/coach/explanations")
        XCTAssertEqual(API.Endpoint.postCoachExplanation.requestSchema, "CoachExplanationRequest")
        XCTAssertEqual(API.Endpoint.postCoachExplanation.responseSchema, "CoachExplanation")
        XCTAssertEqual(API.Endpoint.postCoachShopExplanation.path, "/coach/shop_explanations")
        XCTAssertEqual(API.Endpoint.postCoachShopExplanation.requestSchema, "CoachShopRequest")
        XCTAssertEqual(API.Endpoint.postCoachShopExplanation.responseSchema, "CoachShopExplanation")
        XCTAssertEqual(API.Endpoint.postCoachBrewStep.path, "/coach/brew_steps")
        XCTAssertEqual(API.Endpoint.postCoachBrewStep.requestSchema, "CoachBrewStepRequest")
        XCTAssertEqual(API.Endpoint.postCoachBrewStep.responseSchema, "CoachBrewStep")
        XCTAssertNil(API.Schemas.properties["CoachBrewStepRequest"]?.first { ["user_id", "bean_id", "brew_id", "picture", "name", "barcode"].contains($0) })
        // The tenth free-text exception (ADR 0109, contract 0.47.0): `question` is the one typed field of the brew step request, and no other request type has it.
        XCTAssertEqual(API.Schemas.properties["CoachBrewStepRequest"]?.contains("question"), true)
        XCTAssertNil(API.Schemas.properties["CoachShopRequest"]?.first { $0 == "question" })
        XCTAssertNil(API.Schemas.properties["CoachExplanationRequest"]?.first { $0 == "question" })
        XCTAssertNil(API.Schemas.properties["CoachBrewStep"]?.first { $0 == "question" })
        XCTAssertNil(API.Schemas.properties["CoachShopRequest"]?.first { ["user_id", "bean_id", "brew_id", "picture", "name", "barcode"].contains($0) })
        XCTAssertEqual(API.Endpoint.getCoachStatus.responseSchema, "CoachStatus")
        XCTAssertEqual(API.Schemas.properties["Consent"], ["agreements_version", "ai_coach", "ai_terms_version", "coach_review", "contribute_roaster_talks", "contribute_shelf_statistics", "contribute_to_aggregates", "offers", "sharing_opt_out"])
        XCTAssertNil(API.Schemas.properties["CoachExplanationRequest"]?.first { ["user_id", "brew_id", "bean_id", "picture"].contains($0) })
    }

    func testAnOlderConsentWithoutTheCoachFlagsStillDecodesAndEncodesWithoutThem() throws {
        let consent = try JSONDecoder().decode(API.Consent.self, from: Data(#"{"contribute_to_aggregates":true}"#.utf8))
        XCTAssertNil(consent.aiCoach)
        XCTAssertNil(consent.coachReview)
        XCTAssertEqual(Set(try jsonObject(consent).keys), ["contribute_to_aggregates"])
    }

    // MARK: - The roaster on a bean (M7-T3, ADR 0053)

    func testABeanDecodesWithAndWithoutItsRoaster() throws {
        let base = #"{"bean_id":"01JDQ6Y8Z5W4V3T2S1R0P9N8M2","vocabulary_version":1,"verified":false,"open_food_facts_match":false,"#
            + #""picked_attributes":{},"operator_attributes":{}"#
        let bare = try JSONDecoder().decode(API.Bean.self, from: Data((base + "}").utf8))
        XCTAssertNil(bare.roaster, "absent means no roaster known")
        let withRoaster = base + #","roaster":{"roaster_id":"01JDQ6Y8Z5W4V3T2S1R0P9N8M7","name":"Example roaster","#
            + #""coffeedb_url":"https://coffeedb.pro/roasters/example-roaster","link_source":"catalogue"}}"#
        let bean = try JSONDecoder().decode(API.Bean.self, from: Data(withRoaster.utf8))
        let roaster = try XCTUnwrap(bean.roaster)
        XCTAssertEqual(roaster.linkSource, .catalogue)
        XCTAssertNil(roaster.city)
        XCTAssertNil(roaster.countryCode)
        XCTAssertEqual(API.RoasterLinkSource.allCases.map(\.rawValue), ["operator", "catalogue"])
        XCTAssertEqual(
            API.Schemas.properties["Roaster"],
            ["roaster_id", "name", "city", "website", "country_id", "country_code", "coffeedb_url", "link_source"]
        )
        // The roaster is response-only: the request to create a bean has no such field.
        XCTAssertEqual(API.Schemas.properties["BeanCreate"]?.contains("roaster"), false)
    }

    // MARK: - Community and rankings (M4-T3, ADR 0046)

    /// An app built on 0.27.0 has no `roasterDescription` (M7-T115). `API.CatalogueCoffee` has no such property either,
    /// and is decoded by the same synthesised code, so it stands in for the older detail type.
    func testADetailWithARoasterDescriptionDecodesIntoATypeWithoutIt() throws {
        let detail = API.CatalogueCoffeeDetail(
            catalogueCoffeeId: id(9),
            name: "Example coffee",
            available: true,
            vocabularyVersion: Vocabulary.version,
            prefillAttributes: API.BeanAttributes(),
            coffeedbUrl: "https://coffeedb.pro/coffees/00000000-0000-0000-0000-000000000000",
            roasterDescription: "A made-up description.\nIts second line."
        )
        let data = try encoder().encode(detail)
        XCTAssertTrue(String(decoding: data, as: UTF8.self).contains("\"roaster_description\""))

        let older = try JSONDecoder().decode(API.CatalogueCoffee.self, from: data)

        XCTAssertEqual(older.catalogueCoffeeId, detail.catalogueCoffeeId)
        XCTAssertEqual(older.name, detail.name)
        XCTAssertFalse(API.CatalogueCoffee.propertyNames.contains("roaster_description"))
    }

    func testTheCommunityAnswersDecodeWithOnlyTheirStatusAndTheRoutesAreGetsWithAPaid403() throws {
        let none = try JSONDecoder().decode(API.Community.self, from: Data(#"{"status":"not_enough_ratings"}"#.utf8))
        XCTAssertEqual(none.status, .notEnoughRatings)
        XCTAssertNil(none.overall)
        XCTAssertNil(none.raters)
        let overallOnly = try JSONDecoder().decode(
            API.Community.self, from: Data(#"{"status":"overall_only","verified":false,"overall":7.4,"raters":5}"#.utf8))
        XCTAssertEqual(overallOnly.status, .overallOnly)
        XCTAssertEqual(overallOnly.raters, 5)
        XCTAssertNil(overallOnly.criteria)
        XCTAssertEqual(API.CommunityStatus.allCases.map(\.rawValue), ["ok", "overall_only", "not_enough_ratings", "not_available"])
        XCTAssertEqual(API.Endpoint.getBeanCommunity.responseSchema, "Community")
        XCTAssertEqual(API.Endpoint.getBeanCommunity.documentedErrorStatuses, [400, 401, 403, 404, 429, 503])
        XCTAssertEqual(API.Endpoint.listRankings.responseSchema, "RankingPage")
        XCTAssertEqual(API.Endpoint.listRankings.documentedErrorStatuses, [400, 401, 403, 429, 503])
        XCTAssertEqual(API.Schemas.properties["RankingItem"], ["bean_id", "overall", "raters"])
    }

    // MARK: - Top recipes (M4-T5, ADR 0047)

    func testTheTopRecipesAnswersDecodeWithOptionalPartsMissing() throws {
        let partial = try JSONDecoder().decode(
            API.TopRecipes.self,
            from: Data(#"{"status":"ok","ratio":{"low":15,"high":17},"brew_time_s":{"low":150}}"#.utf8))
        XCTAssertEqual(partial.status, .ok)
        XCTAssertEqual(partial.ratio?.low, 15)
        XCTAssertEqual(partial.ratio?.high, 17)
        XCTAssertEqual(partial.brewTimeS?.low, 150)
        XCTAssertNil(partial.brewTimeS?.high)
        XCTAssertNil(partial.waterTempC)
        XCTAssertNil(partial.grindNormalised)
        let none = try JSONDecoder().decode(API.TopRecipes.self, from: Data(#"{"status":"not_enough_ratings"}"#.utf8))
        XCTAssertEqual(none.status, .notEnoughRatings)
        XCTAssertNil(none.ratio)
        XCTAssertNil(none.waterTempC)
        XCTAssertNil(none.grindNormalised)
        XCTAssertNil(none.brewTimeS)
        XCTAssertEqual(API.TopRecipesStatus.allCases.map(\.rawValue), ["ok", "not_enough_ratings", "not_available"])
        XCTAssertEqual(API.Endpoint.getBeanTopRecipes.method, .get)
        XCTAssertEqual(API.Endpoint.getBeanTopRecipes.path, "/beans/{bean_id}/recipes/top")
        XCTAssertEqual(API.Endpoint.getBeanTopRecipes.responseSchema, "TopRecipes")
        XCTAssertEqual(API.Endpoint.getBeanTopRecipes.documentedErrorStatuses, [400, 401, 403, 404, 429, 503])
    }

    // MARK: - Feedback and placement events (M4-T6, ADR 0043)

    func testTheFeedbackAndPlacementRequestsKeepToTheContract() throws {
        XCTAssertEqual(API.Schemas.properties["FeedbackRequest"], ["app_version", "message", "satisfaction", "topic", "vocabulary_version"])
        XCTAssertEqual(API.Schemas.properties["PlacementEventsRequest"], ["items", "vocabulary_version"])
        XCTAssertEqual(API.Schemas.properties["PlacementEventItem"], ["event", "placement_id"])
        // The satisfaction is optional: a request without it encodes no such key.
        let topic = try first(Vocabulary.FeedbackTopic.self)
        let withoutSatisfaction = API.FeedbackRequest(
            vocabularyVersion: Vocabulary.version,
            topic: topic,
            appVersion: "1.0",
            message: "Thanks"
        )
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: encoder().encode(withoutSatisfaction)) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["app_version", "message", "topic", "vocabulary_version"])
        XCTAssertEqual(Vocabulary.FeedbackTopic.allCases.map(\.rawValue), ["wish", "problem", "praise", "other"])
        XCTAssertEqual(Vocabulary.PlacementEvent.allCases.map(\.rawValue), ["shown", "tapped", "opened_in_store"])
        XCTAssertEqual(Vocabulary.Ranges.feedbackSatisfaction.minimum, 1)
        XCTAssertEqual(Vocabulary.Ranges.feedbackSatisfaction.maximum, 5)
        for endpoint in [API.Endpoint.postFeedback, .postPlacementEvents] {
            XCTAssertEqual(endpoint.method, .post)
            XCTAssertEqual(endpoint.successStatus, 204)
            XCTAssertNil(endpoint.responseSchema)
        }
        XCTAssertEqual(API.Endpoint.postFeedback.documentedErrorStatuses, [400, 401, 429])
        XCTAssertEqual(API.Endpoint.postPlacementEvents.documentedErrorStatuses, [400, 401, 429, 503])
        XCTAssertEqual(API.Endpoint.postFeedback.path, "/feedback")
        XCTAssertEqual(API.Endpoint.postFeedback.requestSchema, "FeedbackRequest")
        XCTAssertEqual(API.Endpoint.postPlacementEvents.path, "/placement_events")
        XCTAssertEqual(API.Endpoint.postPlacementEvents.requestSchema, "PlacementEventsRequest")
    }

    // MARK: - Endpoints

    func testEveryEndpointNamesGeneratedSchemas() {
        XCTAssertFalse(API.Endpoint.allCases.isEmpty)
        for endpoint in API.Endpoint.allCases {
            XCTAssertTrue(endpoint.path.hasPrefix("/"), endpoint.rawValue)
            XCTAssertTrue((200...299).contains(endpoint.successStatus), endpoint.rawValue)
            if let schema = endpoint.requestSchema {
                XCTAssertNotNil(API.Schemas.properties[schema], "\(endpoint.rawValue): \(schema)")
            }
            if let schema = endpoint.responseSchema {
                XCTAssertNotNil(API.Schemas.properties[schema], "\(endpoint.rawValue): \(schema)")
                XCTAssertEqual(endpoint.responseContentType, "application/json", endpoint.rawValue)
            }
        }
    }
}
