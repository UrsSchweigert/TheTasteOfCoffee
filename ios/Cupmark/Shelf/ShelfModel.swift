import Foundation
import Observation

/// What the shelf shows for a bean: its catalogue coffee's name (CoffeeDB, M7-T16), else its published curated name and
/// maker (ADR 0069), else its Open Food Facts name and brand, or else its attributes (the operator's value
/// first, then the user's picks).
///
/// The order of precedence (ADR 0061 addendum of 2026-12-04, ADR 0069 point 2): the person's own name and maker for the
/// bag (ADR 0058), then CoffeeDB, then curated, then Open Food Facts. A bean from a catalogue coffee takes no Open Food
/// Facts text (and never has a curated entry).
///
/// Name and brand are untrusted text from CoffeeDB, a curated entry or Open Food Facts (ADR 0005, ADR 0053 point 3,
/// ADR 0069): views show them only with `Text(verbatim:)`, never as a localisation key or Markdown, and never send or
/// log them.
struct ShelfBeanSummary: Equatable, Sendable {
    let name: String?
    let brand: String?
    let attributes: [BeanAttributeRow]
    /// The bean was made from a catalogue coffee (M7-T16): it never asks for an own name, also when the device has
    /// only the coffee's id.
    private(set) var isCatalogueCoffee = false
    /// The catalogue's roaster of the bean as the server answered it in this session (M7-T16); never stored, so only a
    /// screen that read it sets it (`withCatalogueRoaster`).
    private(set) var catalogueRoaster: String?
    /// The bean has a published curated entry (ADR 0069) that gives its name or maker: its bag screen offers "Report a
    /// problem with this entry" (ADR 0069 point 9).
    private(set) var isCuratedEntry = false
    /// The person's own name for the bag (M2-T128, ADR 0058), which then is the bag's title.
    /// Only a summary of a bag has one, never a summary of a bean. Typed text of this device:
    /// `Text(verbatim:)` only, never sent or logged.
    private(set) var ownName: String?
    /// The person's own maker (roaster) for the bag, which wins over the catalogue's. The same
    /// rules as `ownName`.
    private(set) var ownMaker: String?

    init(name: String?, brand: String?, attributes: [BeanAttributeRow]) {
        self.name = ShelfBeanSummary.shown(name)
        self.brand = ShelfBeanSummary.shown(brand)
        self.attributes = attributes
    }

    /// A stored bean. An Open Food Facts hit of a pending bean that waits for the user's
    /// confirmation (M2-T25) is not its name yet (`StoredBean.showsOpenFoodFactsText`). A kept curated entry
    /// (version 19) names the bean before Open Food Facts does.
    init(_ bean: StoredBean?) {
        let isCatalogueCoffee = bean?.isFromCatalogueCoffee == true
        let shown = !isCatalogueCoffee && bean?.showsOpenFoodFactsText == true
        let curated = isCatalogueCoffee ? nil : bean?.curated
        self.init(
            name: isCatalogueCoffee
                ? bean?.catalogueCoffeeName
                : ShelfBeanSummary.shown(curated?.name) ?? (shown ? bean?.openFoodFactsName : nil),
            brand: ShelfBeanSummary.shown(curated?.maker) ?? (shown ? bean?.openFoodFactsBrand : nil),
            attributes: bean.map { bean in
                BeanAttributeRow.rows(operatorAttributes: bean.operatorAttributes, pickedAttributes: bean.pickedAttributes)
            } ?? []
        )
        self.isCatalogueCoffee = isCatalogueCoffee
        isCuratedEntry = ShelfBeanSummary.shown(curated?.name) != nil || ShelfBeanSummary.shown(curated?.maker) != nil
    }

    /// A bean the server answered: its catalogue coffee's name, else its curated name and maker, else its Open Food
    /// Facts name and brand.
    init(apiBean bean: API.Bean) {
        let coffee = bean.catalogueCoffee
        let curated = coffee == nil ? bean.curated : nil
        self.init(
            name: coffee?.name ?? ShelfBeanSummary.shown(curated?.name) ?? bean.openFoodFacts?.name,
            brand: coffee == nil ? ShelfBeanSummary.shown(curated?.maker) ?? bean.openFoodFacts?.brand : nil,
            attributes: bean.attributeRows
        )
        isCatalogueCoffee = coffee != nil
        isCuratedEntry = ShelfBeanSummary.shown(curated?.name) != nil || ShelfBeanSummary.shown(curated?.maker) != nil
    }

    /// The bag: its bean, under the person's own name and maker for it where it has them.
    init(bag entry: StoredShelfEntry?) {
        self.init(entry?.bean)
        ownName = entry?.ownName
        ownMaker = entry?.ownMaker
    }

    /// This summary under the bag's own texts.
    func named(_ ownName: String?, maker ownMaker: String? = nil) -> ShelfBeanSummary {
        var summary = self
        summary.ownName = ownName
        summary.ownMaker = ownMaker
        return summary
    }

    /// This summary with the catalogue's roaster of this session (M7-T16); nil keeps none.
    func withCatalogueRoaster(_ roaster: String?) -> ShelfBeanSummary {
        var summary = self
        summary.catalogueRoaster = ShelfBeanSummary.shown(roaster)
        return summary
    }

    /// The maker shown: the person's own, else the catalogue's roaster (CoffeeDB), else the Open Food Facts brand.
    var maker: String? {
        ownMaker ?? catalogueMaker
    }

    /// The maker the catalogue gives: CoffeeDB's roaster, else the curated maker, else the Open Food Facts brand.
    var catalogueMaker: String? {
        catalogueRoaster ?? brand
    }

    /// The text that names the bag: the own name, else the catalogue's name, else, for a bean
    /// with a brand and no name, the maker. Nil where the attributes stand in.
    var title: String? {
        ownName ?? name ?? (brand == nil ? nil : maker)
    }

    /// The maker as a line of its own under the title; nil without one, and where the maker is
    /// the title itself.
    var makerLine: String? {
        ownName == nil && name == nil && brand != nil ? nil : maker
    }

    /// The name the catalogue, a curated entry or Open Food Facts gives the bean (its name, else its brand), nil
    /// for a bean the person described.
    var catalogueName: String? {
        name ?? brand
    }

    /// Whether a bag of this bean must get the person's own name as it is added (M2-T128): the bean has no name of
    /// the catalogue, a curated entry or Open Food Facts. A bean from a catalogue coffee never does (M7-T16), and a
    /// curated name counts as a name (ADR 0069 point 2).
    var needsOwnName: Bool {
        catalogueName == nil && !isCatalogueCoffee
    }

    /// Whether the bean has a name or brand text to show (CoffeeDB, curated or Open Food Facts); otherwise its
    /// attributes are shown.
    var hasOpenFoodFactsText: Bool {
        name != nil || brand != nil
    }

    /// Text that is empty or only white space is treated as missing.
    private static func shown(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return text
    }
}

/// One row of the shelf, read from a stored entry.
struct ShelfRow: Identifiable, Equatable, Sendable {
    /// The entry's local id.
    let id: UUID
    let bean: ShelfBeanSummary
    let purchaseDate: API.CalendarDate?
    let roastDate: API.CalendarDate?
    /// From the roast date to today, in the device calendar.
    let daysSinceRoast: Int?
    /// The brews on the device that reference the entry, not those removed on the device.
    let brewCount: Int
    let issue: SyncIssue?
    /// Where the bean's look-up stands while it is a pending bean (M2-T25), nil otherwise.
    let pendingBean: PendingBeanState?
    /// The bag's and the product's mean overall score (M2-T49); `.none` without a rated brew.
    let averages: ShelfAverages
    /// The bag is finished (M2-T68, ADR 0038): not on the title screen's shelf scene, listed in the
    /// group "Finished".
    let isFinished: Bool
    /// The server's id of the bag's bean, nil while the bean is not synced yet or for a bag of this device only: the key of
    /// the community numbers under the bag.
    let beanServerID: String?

    init(_ entry: StoredShelfEntry, now: Date, calendar: Calendar, pendingBean: PendingBeanState? = nil, averages: ShelfAverages = .none) {
        id = entry.localID
        bean = ShelfBeanSummary(bag: entry)
        purchaseDate = entry.purchaseDate
        roastDate = entry.roastDate
        daysSinceRoast = entry.daysSinceRoast(on: now, calendar: calendar)
        brewCount = entry.liveBrewCount
        issue = entry.syncIssue
        self.pendingBean = pendingBean
        self.averages = averages
        isFinished = entry.finished
        beanServerID = entry.bean?.serverID
    }
}

/// The split of the shelf into the bags on the shelf now and the finished ones (M2-T68): both keep
/// the order they come in. Pure, so it is tested without a store.
enum ShelfSplit {
    static func current(_ rows: [ShelfRow]) -> [ShelfRow] {
        rows.filter { !$0.isFinished }
    }

    static func finished(_ rows: [ShelfRow]) -> [ShelfRow] {
        rows.filter(\.isFinished)
    }
}

/// The shelf list (M2-T18, docs/04 F1 step 5): every shelf entry in the local store, latest
/// purchase first, so it works offline. `reload()` reads the store again; the screen calls it
/// after every save of the store (`AccountStore.didSaveNotification`), by its own writes, the
/// sync engine or the pull.
@MainActor
@Observable
final class ShelfModel {
    /// Every bag, in the store's order (latest purchase first).
    private(set) var rows: [ShelfRow] = []
    /// Whether the last reload took a bag away (M2-T112): the list animates that and nothing else.
    private(set) var removals = RemovalTracker<UUID>()
    /// How many items have a sync issue (`AccountStore.syncIssues()`).
    private(set) var issueCount = 0
    /// How many pending beans on the shelf wait for the user's answer: an Open Food Facts hit
    /// to confirm, or a bean to describe (M2-T25).
    private(set) var questionCount = 0
    /// True when the last read of the store failed.
    private(set) var loadFailed = false
    /// Whether the device has a brew that "Repeat Last Brew" can copy onto any bag (M2-T27,
    /// `AccountStore.lastBrewToRepeat(for:)`: the bag's newest brew, else the device's).
    private(set) var canRepeatLastBrew = false
    /// False until the store was read once: the home screen does not take an unread shelf for an empty one (M14-T13).
    private(set) var hasLoaded = false
    /// The brews on the device that are not removed: those of the bags, and at least one while there is a brew to
    /// repeat. With `rows.count` it decides the first-run home screen (`HomeBlocks`).
    private(set) var brewCount = 0

    /// The bags on the shelf now (not finished), in the store's order: the title screen's scene,
    /// Add Brew's bag choice and the first group of the list (M2-T68).
    var currentRows: [ShelfRow] {
        ShelfSplit.current(rows)
    }

    /// The finished bags, in the store's order: the second, dimmed group of the list.
    var finishedRows: [ShelfRow] {
        ShelfSplit.finished(rows)
    }

    /// The bags on the shelf now in the user's order (M2-T78, ADR 0041,
    /// `AccountStore.currentShelfEntriesInOrder()`): the title screen's shelf scene. The list
    /// below it keeps the store's order (`currentRows`).
    private(set) var sceneRows: [ShelfRow] = []

    /// The default bag for Add Brew: the first bag of the scene, nil without a current bag.
    var defaultBagID: UUID? {
        sceneRows.first?.id
    }

    /// What a move of a bag did.
    enum MoveOutcome: Equatable, Sendable {
        /// Written; the store's save notification reloads the scene.
        case moved
        /// The bag is at that place already, at an end, or not a current bag: nothing written.
        case nothingToMove
        /// The write failed and left nothing (`AccountStore.writeApart`): the store and the scene keep
        /// the order they had, nothing else changes on screen.
        case failed
    }

    /// Moves a bag of the scene one place earlier (-1, "Move up") or later (+1, "Move down"),
    /// written at once through the store.
    @discardableResult
    func moveBag(_ rowID: UUID, by offset: Int) -> MoveOutcome {
        outcome { try store.moveShelfEntry(rowID, by: offset) }
    }

    /// Moves a bag of the scene to the place of `targetID` (a drop on that bag), written at once
    /// through the store.
    @discardableResult
    func moveBag(_ rowID: UUID, to targetID: UUID) -> MoveOutcome {
        guard let index = sceneRows.firstIndex(where: { $0.id == targetID }) else {
            return .nothingToMove
        }
        return outcome { try store.moveShelfEntry(rowID, to: index) }
    }

    /// Makes a bag of the scene the default (primary) for Add Brew: moves it to the first place ("Set as
    /// primary" in its tile's menu, M2-T123), written at once through the store. The first bag, a finished bag
    /// and an unknown id write nothing.
    @discardableResult
    func makeDefault(_ rowID: UUID) -> MoveOutcome {
        guard sceneRows.contains(where: { $0.id == rowID }) else {
            return .nothingToMove
        }
        return outcome { try store.moveShelfEntry(rowID, to: 0) }
    }

    private func outcome(_ move: () throws -> Bool) -> MoveOutcome {
        do {
            return try move() ? .moved : .nothingToMove
        } catch {
            // Read the store again, so the scene shows exactly what the store holds.
            reload()
            return .failed
        }
    }

    /// Marks the bag finished or puts it back (the swipe action). Writes through the store at
    /// once; the screen reads the list again on the store's save notification. False when
    /// nothing was written.
    @discardableResult
    func setFinished(_ finished: Bool, rowID: UUID) -> Bool {
        do {
            guard let entry = try store.shelfEntry(localID: rowID) else {
                return false
            }
            return try store.setFinished(finished, for: entry, now: now(), calendar: calendar)
        } catch {
            return false
        }
    }

    let store: AccountStore
    private let now: () -> Date
    private let calendar: Calendar

    init(store: AccountStore, now: @escaping () -> Date = { Date() }, calendar: Calendar = .current) {
        self.store = store
        self.now = now
        self.calendar = calendar
    }

    func reload() {
        do {
            let today = now()
            let pending = try store.pendingBeanStates()
            let entries = try store.shelfEntries()
            let averages = try store.shelfAverages(of: entries)
            rows = entries.map { entry in
                ShelfRow(
                    entry,
                    now: today,
                    calendar: calendar,
                    pendingBean: entry.bean.flatMap { bean in pending[bean.localID] },
                    averages: averages[entry.localID] ?? .none
                )
            }
            removals.update(rows.map(\.id))
            let byID = Dictionary(rows.map { row in (row.id, row) }, uniquingKeysWith: { first, _ in first })
            sceneRows = ShelfOrder.current(entries).compactMap { entry in byID[entry.localID] }
            issueCount = try store.syncIssues().count
            questionCount = try store.pendingBeanQuestions().count
            canRepeatLastBrew = try store.latestBrew() != nil
            brewCount = max(rows.reduce(0) { sum, row in sum + row.brewCount }, canRepeatLastBrew ? 1 : 0)
            loadFailed = false
        } catch {
            loadFailed = true
        }
        hasLoaded = true
    }
}

/// What a bag's row in "Your bags" offers besides opening the bag (M14-T12).
enum ShelfRowActions {
    /// Whether "Repeat" is offered for a row, as the swipe action and as the icon at the row's end: only for a
    /// current bag, and only while the device has a brew to repeat (`ShelfModel.canRepeatLastBrew`, M2-T27). A
    /// finished bag has neither.
    static func offersRepeat(isFinished: Bool, canRepeatLastBrew: Bool) -> Bool {
        !isFinished && canRepeatLastBrew
    }
}
