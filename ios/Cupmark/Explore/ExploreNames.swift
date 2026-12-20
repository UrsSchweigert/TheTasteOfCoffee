import Foundation
import Observation

/// The names of the beans Explore shows (M4-T25), kept in memory for the signed-in session (the title screen holds
/// one, as the app holds one `CommunityLoader` per account), never stored.
///
/// The API's throttle is shared by the whole stage and the client does not retry, so names are read sparingly:
/// - a bean the person has on the shelf takes the shelf's title (`owned`), with no request;
/// - a bean read once is not read again in this session;
/// - the rest are read at most `maximumInFlight` at a time;
/// - a name whose read failed stays "Coffee" and is tried once more, with the next page, then no more.
@MainActor
@Observable
final class ExploreNames {
    /// Reads of `GET /beans/{id}` in flight at most.
    static let maximumInFlight = 2
    /// Reads of one bean at most in a session: the first, and one retry with the next page.
    static let maximumAttempts = 2

    /// The shelf's titles by server bean id.
    private(set) var owned: [String: String] = [:]
    /// The own mean overall by server bean id, for the coffees that have rated brews.
    private(set) var ownRatings: [String: Double] = [:]
    /// The beans read from the server, by id.
    private(set) var beans: [String: ShelfBeanSummary] = [:]
    /// What a ranking card adds to the name, by id: the curated name and maker and the picture's id (the curated one, else the
    /// stored Open Food Facts one), as the bean answered them. Never a CoffeeDB picture.
    private(set) var cardParts: [String: ExploreCardParts] = [:]
    @ObservationIgnored private var attempts: [String: Int] = [:]
    @ObservationIgnored private var reading: Set<String> = []

    init(owned: [ExploreCoffee] = []) {
        setOwned(owned)
    }

    /// The shelf's coffees, which need no read.
    func setOwned(_ coffees: [ExploreCoffee]) {
        var titles: [String: String] = [:]
        var ratings: [String: Double] = [:]
        for coffee in coffees {
            titles[coffee.beanID] = coffee.title
            ratings[coffee.beanID] = coffee.ownRating
        }
        owned = titles
        ownRatings = ratings
    }

    /// The person's own mean overall of the coffee, nil when it is not on the shelf or has no rated brew.
    func ownRating(of beanID: String) -> Double? {
        ownRatings[beanID]
    }

    /// The name of `beanID` if known: the shelf's title, else the read bean's in words, else nil.
    func title(of beanID: String, vocabulary: VocabularyStore, language: VocabularyLanguage) -> String? {
        if let title = owned[beanID] {
            return title
        }
        return beans[beanID]?.title(vocabulary: vocabulary, language: language)
    }

    /// What a ranking card shows of `beanID`: its name, its maker and its picture's id. Nil until the bean was read.
    func card(of beanID: String, vocabulary: VocabularyStore, language: VocabularyLanguage) -> ExploreBeanCard? {
        guard let summary = beans[beanID], let parts = cardParts[beanID] else {
            return nil
        }
        let title = owned[beanID] ?? parts.curatedName ?? summary.title(vocabulary: vocabulary, language: language)
        let maker = parts.curatedMaker ?? summary.maker
        return ExploreBeanCard(title: title, maker: maker == title ? nil : maker, imageID: parts.imageID)
    }

    /// Whether `beanID` still needs a read: not owned, not read, not being read, and tried fewer than the maximum.
    func needsRead(_ beanID: String) -> Bool {
        owned[beanID] == nil && beans[beanID] == nil && !reading.contains(beanID)
            && attempts[beanID, default: 0] < ExploreNames.maximumAttempts
    }

    /// Reads the names of `beanIDs` that need one, at most `maximumInFlight` at a time, in the given order.
    func read(_ beanIDs: [String], with reader: any ExploreReading) async {
        var queue: [String] = []
        for beanID in beanIDs where needsRead(beanID) && !queue.contains(beanID) {
            queue.append(beanID)
        }
        guard !queue.isEmpty else {
            return
        }
        for beanID in queue {
            reading.insert(beanID)
        }
        defer {
            for beanID in queue {
                reading.remove(beanID)
            }
        }
        var index = 0
        var inFlight = 0
        await withTaskGroup(of: (String, API.Bean?).self) { group in
            while index < queue.count || !group.isEmpty {
                // Fill up to the limit, then wait for one read to end.
                while index < queue.count, inFlight < ExploreNames.maximumInFlight, !Task.isCancelled {
                    let beanID = queue[index]
                    index += 1
                    attempts[beanID, default: 0] += 1
                    inFlight += 1
                    group.addTask {
                        guard let id = ResourceID(beanID) else {
                            return (beanID, nil)
                        }
                        return (beanID, try? await reader.getBean(id))
                    }
                }
                guard let (beanID, bean) = await group.next() else {
                    break
                }
                inFlight -= 1
                if let bean {
                    beans[beanID] = ExploreBeanTitle.summary(of: bean)
                    cardParts[beanID] = ExploreCardParts(bean: bean)
                }
            }
        }
    }
}

/// The parts of a bean a ranking card needs beyond its summary.
struct ExploreCardParts: Equatable, Sendable {
    let curatedName: String?
    let curatedMaker: String?
    /// The curated picture, else the stored Open Food Facts picture; nil for the stock bag.
    let imageID: String?

    init(bean: API.Bean) {
        curatedName = bean.curated?.name
        curatedMaker = bean.curated?.maker
        imageID = bean.curated?.imageId ?? bean.openFoodFacts?.imageId
    }
}

/// What a ranking card shows of a coffee. Untrusted catalogue text: `Text(verbatim:)` only.
struct ExploreBeanCard: Equatable, Sendable {
    let title: String
    let maker: String?
    let imageID: String?
}
