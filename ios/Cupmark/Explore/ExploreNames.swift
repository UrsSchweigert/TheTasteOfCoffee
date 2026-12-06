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
    /// The beans read from the server, by id.
    private(set) var beans: [String: ShelfBeanSummary] = [:]
    @ObservationIgnored private var attempts: [String: Int] = [:]
    @ObservationIgnored private var reading: Set<String> = []

    init(owned: [ExploreCoffee] = []) {
        setOwned(owned)
    }

    /// The shelf's coffees, which need no read.
    func setOwned(_ coffees: [ExploreCoffee]) {
        var titles: [String: String] = [:]
        for coffee in coffees {
            titles[coffee.beanID] = coffee.title
        }
        owned = titles
    }

    /// The name of `beanID` if known: the shelf's title, else the read bean's in words, else nil.
    func title(of beanID: String, vocabulary: VocabularyStore, language: VocabularyLanguage) -> String? {
        if let title = owned[beanID] {
            return title
        }
        return beans[beanID]?.title(vocabulary: vocabulary, language: language)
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
                }
            }
        }
    }
}
