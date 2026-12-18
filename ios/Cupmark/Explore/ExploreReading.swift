import SwiftUI

/// The reads of Explore (M4-T25, docs/04 F4): rankings, a bean's community numbers, the bean itself for its name and
/// (M4-T26) the top recipes of a bean and method. A seam, so the tests and the UI-test launches give fixed answers;
/// `APIClient` is the real one. Every request carries ids only (vocabulary ids and the server's bean ids), never text.
protocol ExploreReading: CommunityReading {
    func listRankings(filter: APIClient.RankingFilter?, cursor: API.Cursor?, limit: Int?) async throws -> API.RankingPage
    func getBean(_ beanID: ResourceID) async throws -> API.Bean
    func getBeanTopRecipes(_ beanID: ResourceID, method: Vocabulary.Method) async throws -> API.TopRecipes
}

extension APIClient: ExploreReading {}

/// Pushes Explore (M4-T25): a value link, registered at the stack root.
struct ExploreRoute: Hashable {}

/// Pushes the bean page of Explore for the server's bean id (M4-T25), registered at the stack root.
struct ExploreBeanRoute: Hashable {
    let beanID: String
    /// The title the list already showed, so the page has a name before its own read; nil to read it.
    var title: String?
}

/// A coffee the user has on the shelf, offered on Explore (M4-T25): the server's bean id and the title the shelf shows.
/// Made from the local store by the shelf (`ExploreCoffee.list`), never stored by Explore.
struct ExploreCoffee: Hashable, Identifiable, Sendable {
    let beanID: String
    /// The bag's title as the shelf shows it; typed text of this device (the own name) is shown verbatim only.
    let title: String
    /// The person's own mean overall of the coffee over its rated brews, nil with none. Shown beside "Not enough raters yet".
    var ownRating: Double?

    var id: String { beanID }
}
