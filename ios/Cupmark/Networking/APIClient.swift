import Foundation

/// A page of a list route (`GET /shelf`, `/brews`, `/recipes`).
protocol APIPage: Decodable, Sendable {
    associatedtype Item: Sendable
    var items: [Item] { get }
    var nextCursor: API.Cursor? { get }
    var undecodableItems: [API.UndecodableItem] { get }
    /// The change cursor (ADR 0101); nil from an older server.
    var syncCursor: API.SyncCursor? { get }
    /// The ids deleted since `updated_since`; only when it was sent.
    var deletedIds: [API.Id]? { get }
    /// True when `updated_since` is older than the server's deletion log reaches.
    var fullResync: Bool? { get }
}

extension API.ShelfEntryPage: APIPage {}
extension API.BrewPage: APIPage {}
extension API.RecipePage: APIPage {}

/// Every item of a list route, collected page by page.
struct AllPages<Item: Sendable>: Sendable {
    /// The items that decoded, in the server's order.
    var items: [Item]
    /// The items that did not decode, from every page. `index` is the position on its page.
    var undecodableItems: [API.UndecodableItem]
    /// The number of pages fetched.
    var pageCount: Int
    /// The `sync_cursor` of the last page (ADR 0101), nil when the server sent none (an older server) or one that breaks
    /// the contract's pattern.
    var syncCursor: API.SyncCursor?
    /// The `deleted_ids` of every page, in order; empty without `updated_since`.
    var deletedIDs: [API.Id] = []
    /// True when a page said `full_resync`: the cursor is too old, the list must be pulled without it. Paging stops there.
    var fullResync = false
}

/// How `POST /feedback` ended when the server answered with a status of its own contract.
enum FeedbackDelivery: Equatable, Sendable {
    /// 204: the message is stored.
    case sent
    /// 429: the per-user daily limit is used up (or the route is throttled). `retryAfterSeconds`
    /// is the optional `Retry-After` header, whole seconds from 1 to 86,400. `nil` means the
    /// answer had no usable `Retry-After`: a throttle, not the daily limit, so callers must not
    /// present it as the daily limit.
    case dailyLimit(retryAfterSeconds: Int?)
}

/// The Cupmark API (contracts/openapi.yaml), one method per operation the app calls.
///
/// - The base URL is injected (read from the stage configuration).
/// - Methods, paths and success statuses come from the generated `API.Endpoint` table. Path
///   parameters are `ResourceID` or `LookupBarcode` values only.
/// - Every request carries the bearer token of `tokenProvider`. The user is the token's
///   subject; no path, query or body names a user (invariant 3).
/// - On a 401 the client asks the provider to refresh once and retries once.
/// - Any status other than the route's success status (and 200 on the four creates, a repeat with the same
///   `Idempotency-Key`, ADR 0101) throws an `APIError`. Error bodies are
///   not read. Nothing is logged, so no body, token or Open Food Facts text reaches a log
///   (docs/05, Security).
/// - Label photo bytes go to S3 with the presigned POST of `createLabelPhotoUpload`,
///   not through this client.
final class APIClient: Sendable {
    /// `limit` of every page that `allShelfEntries()`, `allBrews()` and `allRecipes()` fetch,
    /// the contract's maximum.
    static let pageLimit = 100
    /// The contract's `limit` range.
    static let limitRange = 1...100
    /// The `limit` range of `GET /roasters` alone: pages of up to 200, one CoffeeDB source page (contract 0.24.0, ADR 0070
    /// point 3.4). Every other list keeps `limitRange`.
    static let roasterLimitRange = 1...200
    /// `allPages` gives up with `invalidResponse` after this many pages, 100,000 items at
    /// `pageLimit`, so a faulty server cannot keep it paging.
    static let maxPages = 1_000

    /// The largest `GET /tutorials` answer read (512 KB; the real one is a few KB); a larger one is an error and what is
    /// shown stays.
    static let maximumTutorialsBytes = 512 * 1024
    /// The largest tutorial picture read (4 MB), as for `TutorialPictureStore.maximumBytes`.
    static let maximumTutorialPictureBytes = 4 * 1024 * 1024

    /// The time one picture request may take, in seconds.
    static let pictureTimeout: TimeInterval = 8

    let baseURL: URL
    private let tokenProvider: any TokenProvider
    private let session: URLSession
    private let imageCache: CatalogueImageCache?

    init(
        baseURL: URL,
        tokenProvider: any TokenProvider,
        session: URLSession = APIClient.makeSession(),
        imageCache: CatalogueImageCache? = CatalogueImageCache.standard()
    ) {
        self.baseURL = baseURL
        self.tokenProvider = tokenProvider
        self.session = session
        self.imageCache = imageCache
    }

    /// A session that stores nothing on disk: no URL cache and no cookies. Responses hold the
    /// user's data; catalogue images are cached by `CatalogueImageCache` instead.
    static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }

    // MARK: - Catalogue

    /// `GET /barcodes/{barcode}`. `notFound` when the catalogue has no bean for the barcode.
    func lookupBarcode(_ barcode: LookupBarcode) async throws -> API.Bean {
        let data = try await send(.lookupBarcode, path: ["barcode": barcode])
        return try decode(API.Bean.self, from: data)
    }

    /// `GET /barcodes/{barcode}/open_food_facts`. The name and brand are Open Food Facts text:
    /// shown for confirmation only, never logged and never sent back (ADR 0005).
    func lookupOpenFoodFacts(_ barcode: LookupBarcode) async throws -> API.OpenFoodFactsProduct {
        let data = try await send(.lookupOpenFoodFacts, path: ["barcode": barcode])
        return try decode(API.OpenFoodFactsProduct.self, from: data)
    }

    /// `POST /beans`. `idempotencyKey` is the `Idempotency-Key` header (ADR 0101), the same on every repeat of one create.
    func createBean(_ bean: API.BeanCreate, idempotencyKey: API.IdempotencyKey? = nil) async throws -> API.Bean {
        let data = try await send(.createBean, body: encode(bean), headers: idempotencyHeaders(idempotencyKey))
        return try decode(API.Bean.self, from: data)
    }

    /// `GET /beans/{bean_id}`.
    func getBean(_ beanID: ResourceID) async throws -> API.Bean {
        let data = try await send(.getBean, path: ["bean_id": beanID])
        return try decode(API.Bean.self, from: data)
    }

    /// `GET /catalogue_images/{image_id}`: the JPEG bytes, loaded with the token and cached on
    /// disk by id. A cached image is returned without a request.
    func catalogueImage(_ imageID: ResourceID) async throws -> Data {
        if let cached = await imageCache?.data(for: imageID) {
            return cached
        }
        let data = try await send(.getCatalogueImage, path: ["image_id": imageID])
        guard data.starts(with: [0xFF, 0xD8, 0xFF]) else {
            throw APIError.invalidResponse
        }
        await imageCache?.store(data, for: imageID)
        return data
    }

    /// `GET /catalogue_pictures/{image_id}` (ADR 0072, option A2): the server's small copy of a CoffeeDB coffee's picture.
    /// The answer is a value, not a thrown error, for each status the picture route lists besides 200: the app shows a
    /// placeholder for all of them. Nothing is cached on disk (the picture belongs to the roaster, the copy lives a day);
    /// `CataloguePictureLoader` keeps it in memory. The request refuses a constrained network (Low Data Mode), so no
    /// picture is loaded there. Nothing is logged.
    func cataloguePicture(_ imageID: ResourceID) async throws -> CataloguePictureAnswer {
        let response = try await exchange(.getCataloguePicture, path: ["image_id": imageID])
        switch response.status {
        case 200:
            guard CataloguePictureAnswer.isImage(response.data) else {
                return .unavailable
            }
            return .image(response.data)
        case 404:
            return .notFound
        case 429:
            return .throttled(retryAfterSeconds: response.retryAfterSeconds)
        case 500...599:
            // Any 5xx is this one picture only: the server could not make it now (a write that kept racing, a
            // fetch that failed). It never pauses the other pictures.
            return .unavailable
        default:
            // Any other status is an answer too (for example 400 or 401): the loader shows the placeholder for this picture.
            throw APIError(status: response.status)
        }
    }

    // MARK: - Tutorials (ADR 0092 point 7)

    /// `GET /tutorials`. `ifNoneMatch` is the cached revision as the contract's ETag (`"12"`); the answer is `.notModified`
    /// on a 304 and the decoded body on a 200. The app sends nothing about the person beyond the token.
    func tutorials(ifNoneMatch entityTag: String?) async throws -> TutorialsAnswer {
        var headers: [String: String] = [:]
        if let entityTag {
            headers["If-None-Match"] = entityTag
        }
        let response = try await exchange(.getTutorials, headers: headers)
        switch response.status {
        case 200:
            guard response.data.count <= APIClient.maximumTutorialsBytes else {
                throw APIError.invalidResponse
            }
            return .fresh(try decode(API.Tutorials.self, from: response.data))
        case 304:
            return .notModified
        default:
            throw APIError(status: response.status)
        }
    }

    /// `GET /tutorial_pictures/{picture_id}`: the JPEG of a published tutorial photo. 404 (unknown or not published) is
    /// `notFound`; a body that is not a JPEG is `invalidResponse`. The request refuses a constrained network (Low Data
    /// Mode) and gives up after `pictureTimeout`; the caller caches the file by id.
    func tutorialPicture(_ pictureID: ResourceID) async throws -> Data {
        let data = try await send(.getTutorialPicture, path: ["picture_id": pictureID])
        guard data.starts(with: [0xFF, 0xD8, 0xFF]), data.count <= APIClient.maximumTutorialPictureBytes else {
            throw APIError.invalidResponse
        }
        return data
    }

    // MARK: - Community and Explore (paid, ADR 0046)

    /// `GET /beans/{bean_id}/community`. `notFound` when the bean is not in the catalogue;
    /// `403` when the caller has no paid access and has not rated the bean. A bean below the minimum of
    /// raters answers status `notEnoughRatings` with no number.
    func getBeanCommunity(_ beanID: ResourceID) async throws -> API.Community {
        let data = try await send(.getBeanCommunity, path: ["bean_id": beanID])
        return try decode(API.Community.self, from: data)
    }

    /// `GET /shelf_community`: the headline community numbers of the beans on the caller's own shelf. No parameters and no
    /// body; the server takes the beans from the caller's shelf. Never 403: a free caller gets `locked` for a bean they did
    /// not rate.
    func getShelfCommunity() async throws -> API.ShelfCommunity {
        let data = try await send(.getShelfCommunity)
        return try decode(API.ShelfCommunity.self, from: data)
    }

    /// `GET /beans/{bean_id}/recipes/top?method=<id>`. `notFound` when the bean is not in the
    /// catalogue; `403` when the caller has no paid access. Each part is optional (its own minimum-of-raters
    /// minimum); a bean below the minimum answers status `notEnoughRatings` with no part.
    func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes {
        let data = try await send(
            .getBeanTopRecipes,
            path: ["bean_id": beanID],
            query: [URLQueryItem(name: "method", value: method.rawValue)]
        )
        return try decode(API.TopRecipes.self, from: data)
    }

    /// The one filter of a ranking request. The server accepts at most one per request
    /// (more is 400), so the type holds one.
    enum RankingFilter: Sendable, Hashable {
        case origin(Vocabulary.Origin)
        case process(Vocabulary.Process)
        case roastLevel(Vocabulary.RoastLevel)
        case method(Vocabulary.Method)
        case priceBand(Vocabulary.PriceBand)

        /// The query item: the parameter name and the vocabulary id.
        var queryItem: URLQueryItem {
            switch self {
            case .origin(let value): return URLQueryItem(name: "origin", value: value.rawValue)
            case .process(let value): return URLQueryItem(name: "process", value: value.rawValue)
            case .roastLevel(let value): return URLQueryItem(name: "roast_level", value: value.rawValue)
            case .method(let value): return URLQueryItem(name: "method", value: value.rawValue)
            case .priceBand(let value): return URLQueryItem(name: "price_band", value: value.rawValue)
            }
        }
    }

    /// `GET /rankings`, one page, with at most one filter (none ranks all beans).
    func listRankings(
        filter: RankingFilter? = nil,
        cursor: API.Cursor? = nil,
        limit: Int? = nil
    ) async throws -> API.RankingPage {
        var query: [URLQueryItem] = []
        if let filter {
            query.append(filter.queryItem)
        }
        query.append(contentsOf: try pageQuery(cursor: cursor, limit: limit))
        let data = try await send(.listRankings, query: query)
        return try decode(API.RankingPage.self, from: data)
    }

    // MARK: - Editorial lists (ADR 0083 point j)

    /// `GET /lists`, one page, newest first. Free to read; a list's `free` flag is the server's.
    func listEditorialLists(cursor: API.Cursor? = nil, limit: Int? = nil) async throws -> API.EditorialListPage {
        let data = try await send(.listEditorialLists, query: try pageQuery(cursor: cursor, limit: limit))
        return try decode(API.EditorialListPage.self, from: data)
    }

    /// `GET /lists/{list_id}`: the list's bean ids. `403` for an older list without paid access, `notFound` when it is
    /// not published.
    func getEditorialList(_ listID: ResourceID) async throws -> API.EditorialListCoffees {
        let data = try await send(.getEditorialList, path: ["list_id": listID])
        return try decode(API.EditorialListCoffees.self, from: data)
    }

    // MARK: - Label photos (ADR 0016)

    /// `POST /beans/{bean_id}/label_photos`: a photo id and the presigned S3 POST for it.
    func createLabelPhotoUpload(beanID: ResourceID) async throws -> API.LabelPhotoUpload {
        let data = try await send(.createLabelPhotoUpload, path: ["bean_id": beanID])
        return try decode(API.LabelPhotoUpload.self, from: data)
    }

    /// `POST /label_photos/{photo_id}/complete`, after the upload to S3 succeeded.
    func completeLabelPhoto(photoID: ResourceID) async throws {
        _ = try await send(.completeLabelPhoto, path: ["photo_id": photoID])
    }

    // MARK: - Pick flow (free, ADR 0053 point 7)

    /// `GET /roaster_countries`. Status `notAvailable` when the server holds no imported roasters.
    func listRoasterCountries() async throws -> API.RoasterCountryList {
        let data = try await send(.listRoasterCountries)
        return try decode(API.RoasterCountryList.self, from: data)
    }

    /// `GET /roasters?country_id=<id>`, one page. The filter is the server's country id.
    func listRoasters(countryID: ResourceID, cursor: API.Cursor? = nil, limit: Int? = nil) async throws -> API.RoasterPage {
        var query = [URLQueryItem(name: "country_id", value: countryID.rawValue)]
        query.append(contentsOf: try pageQuery(cursor: cursor, limit: limit, range: APIClient.roasterLimitRange))
        let data = try await send(.listRoasters, query: query)
        return try decode(API.RoasterPage.self, from: data)
    }

    /// `GET /roasters/{roaster_id}/coffees`, one page. `notFound` for an unknown roaster.
    func listRoasterCoffees(_ roasterID: ResourceID, cursor: API.Cursor? = nil, limit: Int? = nil) async throws -> API.CatalogueCoffeePage {
        let query = try pageQuery(cursor: cursor, limit: limit)
        let data = try await send(.listRoasterCoffees, path: ["roaster_id": roasterID], query: query)
        return try decode(API.CatalogueCoffeePage.self, from: data)
    }

    /// `GET /catalogue_daily` (ADR 0073): up to three coffees of the day. No body.
    /// `countryID` is the optional `country_id` query (since 0.29.0); the app sends none where it has no country signal.
    func getCatalogueDaily(countryID: ResourceID? = nil) async throws -> API.CatalogueDaily {
        var query: [URLQueryItem] = []
        if let countryID {
            query.append(URLQueryItem(name: "country_id", value: countryID.rawValue))
        }
        let data = try await send(.getCatalogueDaily, query: query)
        return try decode(API.CatalogueDaily.self, from: data)
    }

    /// `PUT /catalogue_coffees/{catalogue_coffee_id}/look_result` (ADR 0095 addendum, paid): one closed fact, good or
    /// poor. Answers 204; 403, 404 and 429 throw the `APIError` of the status.
    func putCatalogueCoffeeLookResult(_ catalogueCoffeeID: ResourceID, result: API.HighlightQuality) async throws {
        _ = try await send(.putCatalogueCoffeeLookResult, path: ["catalogue_coffee_id": catalogueCoffeeID], body: encode(API.LookResultReport(result: result)))
    }

    /// `GET /catalogue_coffees/{catalogue_coffee_id}`. `beanId` is set when a bean exists.
    func getCatalogueCoffee(_ catalogueCoffeeID: ResourceID) async throws -> API.CatalogueCoffeeDetail {
        let data = try await send(.getCatalogueCoffee, path: ["catalogue_coffee_id": catalogueCoffeeID])
        return try decode(API.CatalogueCoffeeDetail.self, from: data)
    }

    // MARK: - Shelf

    /// `GET /shelf`, one page. `updatedSince` is the change cursor (ADR 0101): only what changed since.
    func listShelfEntries(cursor: API.Cursor? = nil, limit: Int? = nil, updatedSince: API.SyncCursor? = nil) async throws -> API.ShelfEntryPage {
        let data = try await send(.listShelfEntries, query: pageQuery(cursor: cursor, limit: limit, updatedSince: updatedSince))
        return try decode(API.ShelfEntryPage.self, from: data)
    }

    /// `GET /shelf`, every page; with `updatedSince`, every page of the changes since (sent with each page).
    func allShelfEntries(updatedSince: API.SyncCursor? = nil) async throws -> AllPages<API.ShelfEntry> {
        try await allPages { cursor in
            try await self.listShelfEntries(cursor: cursor, limit: APIClient.pageLimit, updatedSince: updatedSince)
        }
    }

    /// `POST /shelf`. `idempotencyKey` as in `createBean`.
    func createShelfEntry(_ entry: API.ShelfEntryInput, idempotencyKey: API.IdempotencyKey? = nil) async throws -> API.ShelfEntry {
        let data = try await send(.createShelfEntry, body: encode(entry), headers: idempotencyHeaders(idempotencyKey))
        return try decode(API.ShelfEntry.self, from: data)
    }

    /// `GET /shelf/{shelf_entry_id}`.
    func getShelfEntry(_ shelfEntryID: ResourceID) async throws -> API.ShelfEntry {
        let data = try await send(.getShelfEntry, path: ["shelf_entry_id": shelfEntryID])
        return try decode(API.ShelfEntry.self, from: data)
    }

    /// `PUT /shelf/{shelf_entry_id}`. `conflict` when the bean changes while brews reference the entry.
    func replaceShelfEntry(_ shelfEntryID: ResourceID, with entry: API.ShelfEntryInput) async throws -> API.ShelfEntry {
        let data = try await send(.replaceShelfEntry, path: ["shelf_entry_id": shelfEntryID], body: encode(entry))
        return try decode(API.ShelfEntry.self, from: data)
    }

    /// `DELETE /shelf/{shelf_entry_id}`. `conflict` while brews reference the entry.
    func deleteShelfEntry(_ shelfEntryID: ResourceID) async throws {
        _ = try await send(.deleteShelfEntry, path: ["shelf_entry_id": shelfEntryID])
    }

    // MARK: - Brews

    /// `GET /brews`, one page, newest first. `updatedSince` as in `listShelfEntries`.
    func listBrews(cursor: API.Cursor? = nil, limit: Int? = nil, updatedSince: API.SyncCursor? = nil) async throws -> API.BrewPage {
        let data = try await send(.listBrews, query: pageQuery(cursor: cursor, limit: limit, updatedSince: updatedSince))
        return try decode(API.BrewPage.self, from: data)
    }

    /// `GET /brews`, every page; `updatedSince` as in `allShelfEntries`.
    func allBrews(updatedSince: API.SyncCursor? = nil) async throws -> AllPages<API.Brew> {
        try await allPages { cursor in
            try await self.listBrews(cursor: cursor, limit: APIClient.pageLimit, updatedSince: updatedSince)
        }
    }

    /// `POST /brews`. `idempotencyKey` as in `createBean`.
    func createBrew(_ brew: API.BrewInput, idempotencyKey: API.IdempotencyKey? = nil) async throws -> API.Brew {
        let data = try await send(.createBrew, body: encode(brew), headers: idempotencyHeaders(idempotencyKey))
        return try decode(API.Brew.self, from: data)
    }

    /// `GET /brews/{brew_id}`.
    func getBrew(_ brewID: ResourceID) async throws -> API.Brew {
        let data = try await send(.getBrew, path: ["brew_id": brewID])
        return try decode(API.Brew.self, from: data)
    }

    /// `PUT /brews/{brew_id}`.
    func replaceBrew(_ brewID: ResourceID, with brew: API.BrewInput) async throws -> API.Brew {
        let data = try await send(.replaceBrew, path: ["brew_id": brewID], body: encode(brew))
        return try decode(API.Brew.self, from: data)
    }

    /// `DELETE /brews/{brew_id}`.
    func deleteBrew(_ brewID: ResourceID) async throws {
        _ = try await send(.deleteBrew, path: ["brew_id": brewID])
    }

    // MARK: - Recipes

    /// `GET /recipes`, one page. `updatedSince` as in `listShelfEntries`.
    func listRecipes(cursor: API.Cursor? = nil, limit: Int? = nil, updatedSince: API.SyncCursor? = nil) async throws -> API.RecipePage {
        let data = try await send(.listRecipes, query: pageQuery(cursor: cursor, limit: limit, updatedSince: updatedSince))
        return try decode(API.RecipePage.self, from: data)
    }

    /// `GET /recipes`, every page; `updatedSince` as in `allShelfEntries`.
    func allRecipes(updatedSince: API.SyncCursor? = nil) async throws -> AllPages<API.Recipe> {
        try await allPages { cursor in
            try await self.listRecipes(cursor: cursor, limit: APIClient.pageLimit, updatedSince: updatedSince)
        }
    }

    /// `POST /recipes`. `idempotencyKey` as in `createBean`.
    func createRecipe(_ recipe: API.RecipeInput, idempotencyKey: API.IdempotencyKey? = nil) async throws -> API.Recipe {
        let data = try await send(.createRecipe, body: encode(recipe), headers: idempotencyHeaders(idempotencyKey))
        return try decode(API.Recipe.self, from: data)
    }

    /// `GET /recipes/{recipe_id}`.
    func getRecipe(_ recipeID: ResourceID) async throws -> API.Recipe {
        let data = try await send(.getRecipe, path: ["recipe_id": recipeID])
        return try decode(API.Recipe.self, from: data)
    }

    /// `PUT /recipes/{recipe_id}`.
    func replaceRecipe(_ recipeID: ResourceID, with recipe: API.RecipeInput) async throws -> API.Recipe {
        let data = try await send(.replaceRecipe, path: ["recipe_id": recipeID], body: encode(recipe))
        return try decode(API.Recipe.self, from: data)
    }

    /// `DELETE /recipes/{recipe_id}`.
    func deleteRecipe(_ recipeID: ResourceID) async throws {
        _ = try await send(.deleteRecipe, path: ["recipe_id": recipeID])
    }

    // MARK: - Profile, export and account

    /// `GET /profile`. `notFound` while there is no profile yet (onboarding).
    func getProfile() async throws -> API.Profile {
        let data = try await send(.getProfile)
        return try decode(API.Profile.self, from: data)
    }

    /// `PUT /profile`. The body is `ProfileInput` (locale and consent): the contract's schema is
    /// strict and has no entitlement, which only the server computes (ADR 0046). The answer is the
    /// stored profile, with the entitlement when the server returns one.
    func putProfile(_ profile: API.ProfileInput) async throws -> API.Profile {
        let data = try await send(.putProfile, body: encode(profile))
        return try decode(API.Profile.self, from: data)
    }

    /// `POST /subscription/transactions`: the signed transaction StoreKit gave the app. The
    /// server verifies it and answers the entitlement (ADR 0046).
    func postSubscriptionTransaction(_ signedTransaction: API.SignedTransaction) async throws -> API.Entitlement {
        let body = API.SubscriptionTransactionRequest(signedTransaction: signedTransaction)
        let data = try await send(.postSubscriptionTransaction, body: encode(body))
        return try decode(API.Entitlement.self, from: data)
    }

    /// `POST /feedback`: one feedback message, write-only (ADR 0043). Answers 204 with no body; 429
    /// when the daily limit is reached. The feedback screen uses `sendFeedback`, which reads the
    /// `Retry-After` header of the 429.
    func postFeedback(_ request: API.FeedbackRequest) async throws {
        _ = try await send(.postFeedback, body: encode(request))
    }

    /// `POST /feedback`, with the daily limit as an answer instead of an error. 204 is
    /// `sent`; 429 is `dailyLimit` with the optional `Retry-After` seconds of the contract; every
    /// other status throws the `APIError` of `postFeedback`. The message is never logged.
    func sendFeedback(_ request: API.FeedbackRequest) async throws -> FeedbackDelivery {
        let response = try await exchange(.postFeedback, body: encode(request))
        if response.status == API.Endpoint.postFeedback.successStatus {
            return .sent
        }
        if response.status == 429 {
            return .dailyLimit(retryAfterSeconds: response.retryAfterSeconds)
        }
        throw APIError(status: response.status)
    }

    // MARK: - Deals (ADR 0121)

    /// `GET /offers/status`: whether there is anything to show.
    func getOffersStatus() async throws -> API.OffersStatus {
        let data = try await send(.getOffersStatus)
        return try decode(API.OffersStatus.self, from: data)
    }

    /// `GET /deals`: the current deals. The merchant's texts are shown as plain text only.
    func listDeals() async throws -> API.Deals {
        let data = try await send(.listDeals)
        return try decode(API.Deals.self, from: data)
    }

    /// `GET /offers/coffees`: the barcodes the listed shops sell (ADR 0127). The request says nothing about the person.
    func listOfferCoffees() async throws -> API.OfferCoffees {
        let data = try await send(.listOfferCoffees)
        return try decode(API.OfferCoffees.self, from: data)
    }

    /// `GET /deals/pictures/{image_id}`: our copy of a bag's picture, a JPEG (ADR 0122).
    func dealPicture(_ imageID: ResourceID) async throws -> Data {
        try await send(.getDealPicture, path: ["image_id": imageID])
    }

    /// `POST /placement_events`: a batch of at most 20 anonymous placement events (ADR 0043). The
    /// token is for the server's rate limit only; the counter stores no user. Answers 204.
    func postPlacementEvents(_ request: API.PlacementEventsRequest) async throws {
        _ = try await send(.postPlacementEvents, body: encode(request))
    }

    // MARK: - Trusted contributors (ADR 0060, ADR 0069 point 4)

    /// `GET /contributor`: the caller's code, role and consent. The server makes the code on the first call.
    func getContributor() async throws -> API.ContributorStatus {
        let data = try await send(.getContributor)
        return try decode(API.ContributorStatus.self, from: data)
    }

    /// `PUT /contributor/consent`: the consent to publication, given or withdrawn.
    func putContributorConsent(_ given: Bool) async throws -> API.ContributorStatus {
        let body = API.ContributorConsent(publicationConsent: given)
        let data = try await send(.putContributorConsent, body: encode(body))
        return try decode(API.ContributorStatus.self, from: data)
    }

    /// `POST /contributions`: one submission. Not idempotent, so the app never repeats it on its own.
    func createContribution(_ submission: API.ContributionInput) async throws -> API.Contribution {
        let data = try await send(.createContribution, body: encode(submission))
        return try decode(API.Contribution.self, from: data)
    }

    /// `POST /contributions/{contribution_id}/photos`: a photo id and the presigned S3 POST for it. Completed by
    /// `completeLabelPhoto`.
    func createContributionPhotoUpload(contributionID: ResourceID) async throws -> API.LabelPhotoUpload {
        let data = try await send(.createContributionPhotoUpload, path: ["contribution_id": contributionID])
        return try decode(API.LabelPhotoUpload.self, from: data)
    }

    // MARK: - Curated catalogue (ADR 0069 point 3)

    /// `GET /curated_makers`, one page, A to Z.
    func listCuratedMakers(cursor: API.Cursor? = nil) async throws -> API.CuratedMakerPage {
        let data = try await send(.listCuratedMakers, query: pageQuery(cursor: cursor, limit: nil))
        return try decode(API.CuratedMakerPage.self, from: data)
    }

    /// `GET /curated_makers/{maker_id}/coffees`, one page of the maker's published coffees, A to Z. `notFound` for a
    /// maker without one.
    func listCuratedMakerCoffees(_ makerID: ResourceID, cursor: API.Cursor? = nil) async throws -> API.CuratedCoffeePage {
        let query = try pageQuery(cursor: cursor, limit: nil)
        let data = try await send(.listCuratedMakerCoffees, path: ["maker_id": makerID], query: query)
        return try decode(API.CuratedCoffeePage.self, from: data)
    }

    // MARK: - Coach

    /// `GET /coach/status` (ADR 0078 addendum section 1). A person without paid access gets `entitlementRequired`. The
    /// credits are whole coaching credits.
    func coachStatus() async throws -> API.CoachStatus {
        let data = try await send(.getCoachStatus)
        return try decode(API.CoachStatus.self, from: data)
    }

    /// `POST /coach/explanations`: the ids and numbers of one dial-in, one answer. A refusal of the coach is an answer,
    /// not an error: the `CoachError` body (a code of a fixed list and the seconds to wait) is read for this route alone,
    /// and no text of the server reaches a log. A success body that does not decode is an unusable answer. Only a failed
    /// connection or an expired sign-in throws.
    func explainDialIn(_ request: API.CoachExplanationRequest) async throws -> CoachOutcome {
        let response = try await exchange(.postCoachExplanation, body: encode(request))
        if response.status == API.Endpoint.postCoachExplanation.successStatus {
            guard let explanation = try? JSONDecoder().decode(API.CoachExplanation.self, from: response.data) else {
                return .refused(.unusableAnswer)
            }
            return .explanation(explanation)
        }
        if response.status == 401 {
            throw APIError.unauthorized
        }
        let error = try? JSONDecoder().decode(API.CoachError.self, from: response.data)
        return .refused(CoachRefusal(status: response.status, error: error, retryAfterHeader: response.retryAfterSeconds))
    }

    /// `POST /coach/shop_explanations`: the ids and numbers of 2 to 5 ranked bags, one answer. The same rules as
    /// `explainDialIn`: a refusal is an answer, a success body that does not decode is an unusable answer.
    func explainShop(_ request: API.CoachShopRequest) async throws -> CoachShopOutcome {
        let response = try await exchange(.postCoachShopExplanation, body: encode(request))
        if response.status == API.Endpoint.postCoachShopExplanation.successStatus {
            guard let explanation = try? JSONDecoder().decode(API.CoachShopExplanation.self, from: response.data) else {
                return .refused(.unusableAnswer)
            }
            return .explanation(explanation)
        }
        if response.status == 401 {
            throw APIError.unauthorized
        }
        let error = try? JSONDecoder().decode(API.CoachError.self, from: response.data)
        return .refused(CoachRefusal(status: response.status, error: error, retryAfterHeader: response.retryAfterSeconds))
    }

    /// `POST /coach/brew_steps`: the ids and numbers of one step of a guided brew (and, only when the person asked one,
    /// the typed question of that one call), one answer. The same rules as `explainDialIn`: a refusal (also
    /// `brew_cap_reached`) is an answer, a success body that does not decode is an unusable answer, and only a failed
    /// connection or an expired sign-in throws. The request body is encoded for this call and not kept.
    func explainBrewStep(_ request: API.CoachBrewStepRequest) async throws -> CoachBrewOutcome {
        let response = try await exchange(.postCoachBrewStep, body: encode(request))
        if response.status == API.Endpoint.postCoachBrewStep.successStatus {
            guard let step = try? JSONDecoder().decode(API.CoachBrewStep.self, from: response.data) else {
                return .refused(.unusableAnswer)
            }
            return .step(step)
        }
        if response.status == 401 {
            throw APIError.unauthorized
        }
        if response.status == 400 {
            return .invalidRequest
        }
        let error = try? JSONDecoder().decode(API.CoachError.self, from: response.data)
        return .refused(CoachRefusal(status: response.status, error: error, retryAfterHeader: response.retryAfterSeconds))
    }

    /// `POST /coach/ratings` (ADR 0117): one rating, write-only, 204 with no body. A 429 with `Retry-After` is the daily
    /// limit; every other refusal is `refused`. Only a failed connection or an expired sign-in throws. The reason is in
    /// the body of this one request and nowhere else.
    func sendCoachRating(_ request: API.CoachRatingRequest) async throws -> CoachRatingDelivery {
        let response = try await exchange(.postCoachRating, body: encode(request))
        if response.status == API.Endpoint.postCoachRating.successStatus {
            return .sent
        }
        if response.status == 401 {
            throw APIError.unauthorized
        }
        return response.status == 429 && response.retryAfterSeconds != nil ? .dailyLimit : .refused
    }

    /// `GET /export`: the CSV file, as received.
    func exportData() async throws -> Data {
        try await send(.exportData)
    }

    /// `DELETE /account`. Safe to repeat until it answers 204 (ADR 0017). `tokens` replaces the
    /// client's token provider for this request; account deletion passes an
    /// `AccountTokenProvider`, so the request never carries another account's token.
    func deleteAccount(tokens: (any TokenProvider)? = nil) async throws {
        _ = try await send(.deleteAccount, tokens: tokens)
    }

    // MARK: - Paging

    /// Fetches pages with `fetch`, following `next_cursor` until a page has none. A cursor
    /// that repeats or breaks the contract's pattern, or more than `maxPages` pages, throws
    /// `invalidResponse`, so a faulty server cannot keep the loop going. The change cursor
    /// (ADR 0101) is the last page's; a page with `full_resync` ends the paging.
    func allPages<Page: APIPage>(_ fetch: (API.Cursor?) async throws -> Page) async throws -> AllPages<Page.Item> {
        var result = AllPages<Page.Item>(items: [], undecodableItems: [], pageCount: 0)
        var cursor: API.Cursor?
        var seen = Set<API.Cursor>()
        repeat {
            let page = try await fetch(cursor)
            result.items += page.items
            result.undecodableItems += page.undecodableItems
            result.pageCount += 1
            result.deletedIDs += page.deletedIds ?? []
            result.syncCursor = page.syncCursor.flatMap { value in APIClient.isValidCursor(value) ? value : nil }
            if page.fullResync == true {
                result.fullResync = true
                result.syncCursor = nil
                return result
            }
            cursor = page.nextCursor
            if let next = cursor {
                guard result.pageCount < APIClient.maxPages,
                      APIClient.isValidCursor(next),
                      seen.insert(next).inserted else {
                    throw APIError.invalidResponse
                }
            }
        } while cursor != nil
        return result
    }

    /// True if `cursor` matches the contract's `Cursor` pattern, `^[A-Za-z0-9_-]{1,512}$`.
    static func isValidCursor(_ cursor: API.Cursor) -> Bool {
        (1...512).contains(cursor.utf8.count) && cursor.utf8.allSatisfy { byte in
            switch byte {
            case UInt8(ascii: "A")...UInt8(ascii: "Z"),
                 UInt8(ascii: "a")...UInt8(ascii: "z"),
                 UInt8(ascii: "0")...UInt8(ascii: "9"),
                 UInt8(ascii: "_"),
                 UInt8(ascii: "-"):
                return true
            default:
                return false
            }
        }
    }

    // MARK: - Requests

    /// True if `key` is the contract's `IdempotencyKey`: a UUID in its 8-4-4-4-12 text form.
    static func isValidIdempotencyKey(_ key: API.IdempotencyKey) -> Bool {
        key.utf8.count == 36 && UUID(uuidString: key) != nil
    }

    /// The `Idempotency-Key` header of a create (ADR 0101), none without a key. A key that breaks the pattern is a
    /// programming error: `invalidRequest`, nothing is sent.
    private func idempotencyHeaders(_ key: API.IdempotencyKey?) throws -> [String: String] {
        guard let key else {
            return [:]
        }
        guard APIClient.isValidIdempotencyKey(key) else {
            throw APIError.invalidRequest
        }
        return ["Idempotency-Key": key]
    }

    /// Whether `status` is a success of `endpoint`: its one documented status, and for the four creates also 200, the
    /// answer to a repeat with the same `Idempotency-Key` (ADR 0101). The contract documents one 2xx per route
    /// (the generator knows one), so the second one is named here and not in the generated table.
    static func isSuccess(_ status: Int, for endpoint: API.Endpoint) -> Bool {
        if status == endpoint.successStatus {
            return true
        }
        switch endpoint {
        case .createBean, .createShelfEntry, .createBrew, .createRecipe:
            return status == 200
        default:
            return false
        }
    }

    /// The `cursor`, `limit` and `updated_since` query of a list route. All are optional.
    private func pageQuery(
        cursor: API.Cursor?,
        limit: Int?,
        range: ClosedRange<Int> = APIClient.limitRange,
        updatedSince: API.SyncCursor? = nil
    ) throws -> [URLQueryItem] {
        var query: [URLQueryItem] = []
        if let cursor {
            guard APIClient.isValidCursor(cursor) else {
                throw APIError.invalidRequest
            }
            query.append(URLQueryItem(name: "cursor", value: cursor))
        }
        if let limit {
            guard range.contains(limit) else {
                throw APIError.invalidRequest
            }
            query.append(URLQueryItem(name: "limit", value: String(limit)))
        }
        if let updatedSince {
            // `SyncCursor` has the pattern of `Cursor`.
            guard APIClient.isValidCursor(updatedSince) else {
                throw APIError.invalidRequest
            }
            query.append(URLQueryItem(name: "updated_since", value: updatedSince))
        }
        return query
    }

    /// The URL of `endpoint` with every `{name}` of its path replaced by a typed value.
    func makeURL(
        for endpoint: API.Endpoint,
        path values: [String: any APIPathValue] = [:],
        query: [URLQueryItem] = []
    ) throws -> URL {
        var path = endpoint.path
        for (name, value) in values {
            let placeholder = "{\(name)}"
            guard path.contains(placeholder) else {
                throw APIError.invalidRequest
            }
            path = path.replacingOccurrences(of: placeholder, with: value.pathSegment)
        }
        guard !path.contains("{"),
              var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIError.invalidRequest
        }
        var basePath = components.percentEncodedPath
        if basePath.hasSuffix("/") {
            basePath.removeLast()
        }
        components.percentEncodedPath = basePath + path
        components.queryItems = query.isEmpty ? nil : query
        guard let url = components.url else {
            throw APIError.invalidRequest
        }
        return url
    }

    /// Sends one request and returns the body of the route's success status (`isSuccess(_:for:)`). On a 401 it asks
    /// the token provider to refresh once and sends the request once more.
    private func send(
        _ endpoint: API.Endpoint,
        path: [String: any APIPathValue] = [:],
        query: [URLQueryItem] = [],
        body: Data? = nil,
        tokens: (any TokenProvider)? = nil,
        headers: [String: String] = [:]
    ) async throws -> Data {
        let response = try await exchange(endpoint, path: path, query: query, body: body, tokens: tokens, headers: headers)
        guard APIClient.isSuccess(response.status, for: endpoint) else {
            throw APIError(status: response.status, body: response.data)
        }
        return response.data
    }

    /// Sends one request, with the one refresh and retry on a 401, and returns whatever status
    /// came back. `send` turns a status other than the success status into an `APIError`.
    private func exchange(
        _ endpoint: API.Endpoint,
        path: [String: any APIPathValue] = [:],
        query: [URLQueryItem] = [],
        body: Data? = nil,
        tokens: (any TokenProvider)? = nil,
        headers: [String: String] = [:]
    ) async throws -> (data: Data, status: Int, retryAfterSeconds: Int?) {
        let provider = tokens ?? tokenProvider
        let url = try makeURL(for: endpoint, path: path, query: query)
        var response = try await perform(endpoint, url: url, body: body, token: accessToken(from: provider), headers: headers)
        if response.status == 401 {
            do {
                try await provider.refresh()
            } catch {
                if Task.isCancelled || error is CancellationError {
                    throw CancellationError()
                }
                throw APIClient.tokenFailure(error)
            }
            try Task.checkCancellation()
            response = try await perform(endpoint, url: url, body: body, token: accessToken(from: provider), headers: headers)
        }
        return response
    }

    /// The whole seconds of a `Retry-After` header (contract 0.16.0: 1 to 86,400), nil when the
    /// header is missing or is not a whole number of seconds in that range (an HTTP date, a
    /// negative or a huge number): the caller then says nothing about when.
    static func retryAfterSeconds(from header: String?) -> Int? {
        guard let header else {
            return nil
        }
        let trimmed = header.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, trimmed.utf8.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }), let seconds = Int(trimmed),
              (1...86_400).contains(seconds) else {
            return nil
        }
        return seconds
    }

    /// The provider's token; `unauthorized` when it has none, `transport` when it could not be
    /// refreshed for lack of a network.
    private func accessToken(from provider: any TokenProvider) async throws -> String {
        do {
            return try await provider.currentAccessToken()
        } catch {
            if Task.isCancelled || error is CancellationError {
                throw CancellationError()
            }
            throw APIClient.tokenFailure(error)
        }
    }

    /// What a failure of the token provider becomes. Only a failure that means
    /// "sign in again" is `unauthorized`; a failure of Cognito itself is retryable, so the
    /// outbox backs off instead of signing the user out:
    /// - a network failure while refreshing stays `transport`;
    /// - a Cognito 5xx, or a token response the app cannot use, is `serviceUnavailable`;
    /// - a Cognito 429 is `tooManyRequests`;
    /// - anything else (`invalid_grant` as `sessionExpired`, no saved sign-in, an account
    ///   mismatch, another 4xx, a Keychain failure) is `unauthorized`.
    static func tokenFailure(_ error: any Error) -> APIError {
        if let apiError = error as? APIError, case .transport = apiError {
            return apiError
        }
        switch error as? AuthError {
        case .server(let status) where (500...599).contains(status):
            return .serviceUnavailable
        case .server(429):
            return .tooManyRequests
        case .invalidResponse:
            return .serviceUnavailable
        default:
            return .unauthorized
        }
    }

    private func perform(
        _ endpoint: API.Endpoint,
        url: URL,
        body: Data?,
        token: String,
        headers: [String: String] = [:]
    ) async throws -> (data: Data, status: Int, retryAfterSeconds: Int?) {
        var request = URLRequest(url: url)
        request.httpMethod = endpoint.method.rawValue
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if endpoint == .getCataloguePicture || endpoint == .getTutorialPicture || endpoint == .getDealPicture {
            // Pictures are decoration: none is loaded in Low Data Mode (ADR 0072 point 2).
            request.allowsConstrainedNetworkAccess = false
            // A slow picture shows the placeholder after 8 seconds (ADR 0072 point 5).
            request.timeoutInterval = APIClient.pictureTimeout
        }
        // Bearer header set per request on purpose: the session has no auth-challenge delegate.
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let accept = endpoint.responseContentType {
            request.setValue(accept, forHTTPHeaderField: "Accept")
        }
        for (name, value) in headers {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let result: (Data, URLResponse)
        do {
            result = try await session.data(for: request)
        } catch {
            // A cancelled task makes URLSession throw URLError(.cancelled): that is cancellation,
            // never a transport failure to retry.
            if Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled {
                throw CancellationError()
            }
            throw APIError.transport((error as? URLError)?.code ?? .unknown)
        }
        guard let http = result.1 as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        return (
            data: result.0,
            status: http.statusCode,
            retryAfterSeconds: APIClient.retryAfterSeconds(from: http.value(forHTTPHeaderField: "Retry-After"))
        )
    }

    private func encode<Value: Encodable>(_ value: Value) throws -> Data {
        do {
            return try JSONEncoder().encode(value)
        } catch {
            throw APIError.invalidRequest
        }
    }

    /// Decodes a success body. The decoding error is dropped, since it can quote server data.
    private func decode<Value: Decodable>(_ type: Value.Type, from data: Data) throws -> Value {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw APIError.undecodable
        }
    }
}
