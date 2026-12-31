import Foundation
import Observation

/// The newest brew of a stored bag, for the "Information" group: when, and the recipe it used.
struct BagLastBrew: Equatable, Sendable {
    /// The brew's local id.
    let id: UUID
    let brewedAt: Date
    let summary: BrewSummary

    /// Nil for a bag without a brew on the device (a brew removed here does not count).
    init?(of entry: StoredShelfEntry) {
        guard let brew = entry.liveBrewsNewestFirst.first else {
            return nil
        }
        id = brew.localID
        brewedAt = brew.brewedAt
        summary = BrewSummary(BrewDraft(brew))
    }
}

/// Adding a shelf entry after a bean was found, confirmed or created (F1 step 5), and editing
/// or removing one.
///
/// - Adding a bag: the screen edits `draft`, never a stored model, and `save()` writes it through
///   `AccountStore` in one step, so the bag and its outbox operation are saved together and the
///   sync engine, which shares the context, never sends half of it (ADR 0025).
/// - A stored bag has no "Save" and nothing unsaved (ADR 0068): each setter
///   (`setPurchaseDate`, `setBagSize`, `setAttribute`, ...) writes its one value at
///   once, read onto the bag as it is in the store now, with one queued update in the same save
///   (`change(_:)`). A value equal to the stored one writes and queues nothing. `draft` then
///   mirrors the store, also after a pull (`refresh()`), so a stale value of the screen is never
///   written back. The outbox sends it when the device is online.
/// - While brews on the device reference the entry (`brewCount` > 0, brews removed on the
///   device not counted), it cannot be removed (ADR 0012): `canDelete` is false and
///   `lockReason` says why. `delete()` checks again against the store, so a brew added
///   meanwhile is respected. The screen has no control to put the bag on another coffee any more;
///   the store and the sync still carry such a change from another device or
///   an older build (`AccountStore.changeCoffee`, ADR 0064).
/// - The bag's own bean characteristics (`draft.attributeOverrides`, ADR 0052) stay
///   editable with brews or without (`canEditAttributes`): they never change the shared bean or
///   the brews, only what this bag shows. They are saved with the draft.
@MainActor
@Observable
final class ShelfEntryEditorModel {
    enum Mode: Equatable, Sendable {
        /// A new entry for a catalogue bean the API returned.
        case add(API.Bean)
        /// A new entry for a bean in the local store, by its local id: a bean described offline.
        case addStored(UUID)
        /// A new entry for a barcode the lookup could not answer: the pending bean
        /// (`AccountStore.pendingBean(barcode:)`) is saved with the entry, in one save.
        case addScanned(CanonicalBarcode)
        /// A new entry on the one confirm screen of an Open Food Facts hit: the bean does not exist
        /// yet. The screen creates it (`LookupModel.confirm()`) and then saves the entry with
        /// `save(confirmedBean:)`; `save()` alone writes nothing in this mode.
        case addConfirming
        /// The stored entry with this local id.
        case edit(UUID)
    }

    /// Why the removal is disabled.
    enum Lock: Equatable, Sendable {
        /// Brews reference the entry (D14, ADR 0012).
        case hasBrews
    }

    enum Failure: Equatable, Sendable {
        /// The entry is gone (removed here, or on another device and pulled).
        case notFound
        /// Brews reference the entry now, so the removal was refused.
        case hasBrews
        /// The local store could not save; nothing was changed.
        case saveFailed
        /// A change of a stored bag whose stored purchase date cannot be read springs back until a purchase date is
        /// picked: without one the bag's values cannot be written.
        case needsPurchaseDate
    }

    let mode: Mode
    /// While adding, what `save()` writes. On a stored bag, the stored values as last read: the setters
    /// write through the store and read it back.
    private(set) var draft: ShelfEntryDraft
    /// What is typed as the name of a bag being added that needs one; saved with the bag.
    var nameInput = ""
    /// The person's own name for the stored bag (ADR 0058); nil without one. Written at
    /// once (`saveOwnTexts`), not with the draft: it is never part of what the outbox sends.
    private(set) var ownName: String?
    /// The person's own maker (roaster) for the stored bag, written the same way.
    private(set) var ownMaker: String?
    /// The product of the one confirm screen (`addConfirming`), once it is known.
    private var confirmingProduct: ShelfBeanSummary?
    /// The shop's name, maker and picture of a bag added from a deal (ADR 0124 point 4); nil for every other add.
    private(set) var dealFill: DealBagFill?
    /// The stored bag's coffee, by local id; nil when adding (the bean is the mode's).
    private(set) var beanLocalID: UUID?
    private(set) var bean: ShelfBeanSummary
    private(set) var brewCount = 0
    /// This bag's own newest brew, never another bag's; nil while adding.
    private(set) var lastBrew: BagLastBrew?
    /// The averages of this entry's rated brews, for "My brews of this coffee".
    /// Empty while adding.
    private(set) var averages = CoffeeAverages(ratedBrews: 0, rows: [], methods: [])
    /// The server id of the entry's bean, for the community read; nil while the bean has none yet.
    private(set) var beanServerID: String?
    /// The bean's catalogue coffee and where its roaster comes from.
    private(set) var catalogue = BeanCatalogueSource()

    /// The bean whose community numbers the screen reads: the stored bag's bean, or on the confirm screen of
    /// a coffee the catalogue already has, that catalogue bean; nil for every other add mode (a coffee the catalogue
    /// does not have yet, or one described or scanned offline).
    var communityBeanID: String? {
        if case .add(let apiBean) = mode {
            return apiBean.beanId
        }
        return beanServerID
    }

    /// True on the confirm screen of a coffee the catalogue already has (`add`): the community section stands there
    /// before the bag exists.
    var isConfirmingCatalogueBean: Bool {
        if case .add = mode {
            return true
        }
        return false
    }
    /// The mean overall score over all the user's bags of this entry's bean, nil with one bag
    /// of it or no rated brew (the same rule as the shelf list).
    private(set) var productAverage: OverallAverage?
    private(set) var issue: SyncIssue?
    /// The bag is finished (ADR 0038). The switch writes through `AccountStore.setFinished`
    /// at once; the other setters never write the flag from the screen (they read the bag first).
    private(set) var isFinished = false
    private(set) var failure: Failure?
    /// True once this editor removed the entry: the screen is closing, so a read on the
    /// store's save notification must not report the entry as gone.
    private(set) var didDelete = false

    let store: AccountStore
    private let now: () -> Date
    private let calendar: Calendar
    /// Adds the new entry for the bean and saves (`AccountStore.addShelfEntry`), inside the
    /// editor's write apart. Tests replace it to make the write fail.
    private let addEntry: (AccountStore, StoredShelfEntry, StoredBean) throws -> Void

    /// - Parameter answered: with `addStored`, the server's answer for the same coffee when the stored bean waits for
    ///   its look-up (a scan the server has since named): a stored bean without a name of its own then shows
    ///   the answer's name and maker, so no own name is asked for a coffee the server names. Ignored in every other
    ///   mode and for a stored bean that has a name.
    init(
        mode: Mode,
        store: AccountStore,
        answered: API.Bean? = nil,
        now: @escaping () -> Date = { Date() },
        calendar: Calendar = .current,
        addEntry: @escaping (AccountStore, StoredShelfEntry, StoredBean) throws -> Void = { store, entry, bean in
            // A new bag joins the order of the shelf at the front (ADR 0041). The entry was
            // made in the editor's write apart, so it is inserted into that write's context.
            try store.addShelfEntry(bean: bean, inFront: true) { entry }
        }
    ) {
        self.mode = mode
        self.store = store
        self.now = now
        self.calendar = calendar
        self.addEntry = addEntry
        let draft: ShelfEntryDraft
        switch mode {
        case .add(let apiBean):
            draft = ShelfEntryDraft.new(today: now(), calendar: calendar)
            bean = ShelfBeanSummary(apiBean: apiBean)
            catalogue = BeanCatalogueSource(answered: apiBean)
        case .addScanned(let barcode):
            draft = ShelfEntryDraft.new(today: now(), calendar: calendar)
            let scanned = try? store.bean(barcode: barcode.digits)
            bean = ShelfBeanSummary(scanned)
            catalogue = BeanCatalogueSource(stored: scanned)
        case .addConfirming:
            draft = ShelfEntryDraft.new(today: now(), calendar: calendar)
            bean = ShelfBeanSummary(nil)
        case .addStored(let beanID):
            draft = ShelfEntryDraft.new(today: now(), calendar: calendar)
            if let stored = try? store.bean(localID: beanID) {
                let summary = ShelfBeanSummary(stored)
                if summary.needsOwnName, let answered, !ShelfBeanSummary(apiBean: answered).needsOwnName {
                    bean = ShelfBeanSummary(apiBean: answered)
                } else {
                    bean = summary
                }
                catalogue = BeanCatalogueSource(stored: stored)
            } else {
                bean = ShelfBeanSummary(nil)
                failure = .notFound
            }
        case .edit(let localID):
            let entry = try? store.shelfEntry(localID: localID)
            if let entry, entry.syncState != .pendingDelete {
                draft = ShelfEntryDraft(entry)
                bean = ShelfBeanSummary(entry.bean)
                catalogue = BeanCatalogueSource(stored: entry.bean)
                beanLocalID = entry.bean?.localID
                beanServerID = entry.bean?.serverID
                brewCount = entry.liveBrewCount
                lastBrew = BagLastBrew(of: entry)
                averages = ShelfEntryEditorModel.averages(of: entry)
                productAverage = ShelfEntryEditorModel.productLine(of: entry, in: store)
                issue = entry.syncIssue
                isFinished = entry.finished
                ownName = entry.ownName
                ownMaker = entry.ownMaker
            } else {
                draft = ShelfEntryDraft(purchaseDate: nil)
                bean = ShelfBeanSummary(nil)
                failure = .notFound
            }
        }
        self.draft = draft
        readShelfPlace()
    }

    /// The taste reference for this bag (ADR 0050): read from the attributes in use
    /// (`effectiveAttributes`: the bag's own value, then the operator's, then the picked one;
    /// ADR 0052), nil when nothing matches. Local and offline: the bundled file, no network, nothing
    /// stored. It follows the draft, so an edit shows before it is saved.
    var tasteReference: TasteReferenceMatch? {
        TasteReferenceSet.bundled.match(for: tasteReferenceQuery)
    }

    /// The lookup query of the bag now, also while the bag is being added: the attributes
    /// in use, the bag's own values first.
    var tasteReferenceQuery: TasteReferenceQuery {
        TasteReferenceQuery(rows: effectiveAttributes)
    }

    /// Whether a bean is chosen for the bag (no reference is shown for a bag without one).
    var hasBean: Bool {
        beanLocalID != nil || bean.hasOpenFoodFactsText || !bean.attributes.isEmpty || !draft.attributeOverrides.isEmpty
    }

    /// The species in use when it has no reference (liberica, excelsa, a blend, other, unknown): the
    /// screen then says so in one line instead of showing a card.
    var tasteReferenceUnavailableSpecies: Vocabulary.Species? {
        TasteReferenceSet.bundled.unavailableSpecies(for: tasteReferenceQuery)
    }

    // MARK: - The bag's own characteristics (ADR 0052)

    /// The attributes in use for this bag, one row per set field: the bag's own value (source
    /// `own`), then the bean's operator value, then its picked one.
    var effectiveAttributes: [BeanAttributeRow] {
        BeanAttributeRow.effective(override: draft.attributeOverrides, beanRows: bean.attributes)
    }

    /// Whether the characteristics can be edited: on the bag screen of a stored bag (brews or not,
    /// the lock of D14 does not apply) and while a bag of an existing bean is added. Not on the one
    /// confirm screen of a new bean (`addConfirming`), which edits the bean's own picks instead.
    var canEditAttributes: Bool {
        guard failure != .notFound, !didDelete else {
            return false
        }
        if case .addConfirming = mode {
            return false
        }
        return true
    }

    /// The value in use for `field`: the bag's own, else the bean's; nil when neither sets one.
    func attributeID(for field: BeanAttributeField) -> String? {
        draft.attributeOverrides.id(of: field) ?? beanAttributeID(for: field)
    }

    /// The bean's value for `field` (the operator's, else the picked one), nil when it has none.
    func beanAttributeID(for field: BeanAttributeField) -> String? {
        bean.attributes.first { row in row.field == field }?.valueID
    }

    /// Whether `field` holds the bag's own value rather than the bean's.
    func isOwnAttribute(_ field: BeanAttributeField) -> Bool {
        draft.attributeOverrides.id(of: field) != nil
    }

    /// Picks `id` for `field` on this bag. A value equal to the bean's, or none, removes the bag's
    /// own value, so the bean's is used again (the override cannot say "unset although the bean
    /// has a value", ADR 0052). While adding it goes into the draft; on a stored bag it is written
    /// at once, the other fields' own values (also ids of a newer vocabulary) as stored.
    /// "Not set" (nil) on a field whose own value is an id of a newer vocabulary changes nothing: the
    /// picker shows that value as "Not set", so the tap is no choice, and the value is kept as the bag
    /// size and price band keep theirs (only another value, or "Use the bean's value", replaces it).
    /// Ignored while the characteristics cannot be edited.
    func setAttribute(_ id: String?, for field: BeanAttributeField) {
        setOwnAttribute(id, for: field, keepingUnknown: true)
    }

    /// "Use the bean's value": removes the bag's own value of `field`, also one of a newer vocabulary.
    func useBeanValue(for field: BeanAttributeField) {
        setOwnAttribute(nil, for: field, keepingUnknown: false)
    }

    private func setOwnAttribute(_ id: String?, for field: BeanAttributeField, keepingUnknown: Bool) {
        guard canEditAttributes else {
            return
        }
        let ownID = (id == nil || id == beanAttributeID(for: field)) ? nil : id
        change { draft in
            if id == nil, keepingUnknown, draft.attributeOverrides.holdsUnknownID(of: field) {
                return
            }
            draft.attributeOverrides.setID(ownID, for: field)
        }
    }

    var isAdding: Bool {
        switch mode {
        case .add, .addStored, .addScanned, .addConfirming: return true
        case .edit: return false
        }
    }

    /// Why the removal is disabled, nil when it is not.
    var lockReason: Lock? {
        brewCount > 0 ? .hasBrews : nil
    }

    /// Whether the entry can be removed: only a stored entry without brews (ADR 0012).
    var canDelete: Bool {
        !isAdding && failure != .notFound && lockReason == nil
    }

    /// Whether `save()` would write: a new entry with a purchase date. Never on a stored bag, which
    /// writes each change as it is made.
    var canSave: Bool {
        guard isAdding, draft.isComplete, failure != .notFound else {
            return false
        }
        // A bag without a catalogue name is not added without a name of its own.
        if isAdding, needsName, BagTextRules.value(from: nameInput) == nil {
            return false
        }
        // A saved new bag cannot be saved again (a second tap would add a second bag).
        return !didSave
    }

    /// True once an add mode wrote its entry.
    private(set) var didSave = false

    // MARK: - The person's own name and maker for the bag (ADR 0058)

    /// Whether the catalogue and Open Food Facts have no name for the bag's bean (one the person
    /// described, or a barcode not answered yet). Such a bag is named when it is added, and its
    /// name can then be changed but not removed. The maker is never required.
    var needsName: Bool {
        if case .addConfirming = mode {
            // Until the screen says which product it confirms, nothing is asked.
            return confirmingProduct.map { product in product.needsOwnName } ?? false
        }
        // A bean from a catalogue coffee has CoffeeDB's name and never asks for one.
        return bean.needsOwnName
    }

    /// Tells the one confirm screen's bag which product it confirms.
    func setConfirmingProduct(name: String?, brand: String?) {
        confirmingProduct = ShelfBeanSummary(name: name, brand: brand, attributes: [])
        prefillDealName()
    }

    // MARK: - A bag added from a deal (ADR 0124 point 4)

    /// The bag being added comes from a deal: the shop's product name and brand fill what the coffee lacks, field by
    /// field. A bag that must be named starts with the shop's name in the field, which the person can change. Ignored on
    /// a stored bag and once a fill is set.
    func applyDealFill(_ fill: DealBagFill?) {
        guard isAdding, dealFill == nil, let fill else {
            return
        }
        dealFill = fill
        prefillDealName()
    }

    /// The coffee the fill is measured against: the product of the one confirm screen, else the mode's bean.
    private var fillCoffee: ShelfBeanSummary {
        if case .addConfirming = mode {
            return confirmingProduct ?? bean
        }
        return bean
    }

    /// Puts the shop's name in the empty name field of a bag that must be named.
    private func prefillDealName() {
        guard let dealFill, isAdding, needsName, BagTextRules.value(from: nameInput) == nil,
              let line = dealFill.ownName(for: fillCoffee) else {
            return
        }
        nameInput = line
    }

    /// The own name and maker a bag being added is saved with: the typed name of a bag that must be named, else the
    /// shop's where the coffee has none; the shop's maker where the coffee has none.
    private var addedOwnTexts: (name: String?, maker: String?) {
        let coffee = fillCoffee
        let name = needsName ? BagTextRules.value(from: nameInput) : dealFill?.ownName(for: coffee)
        return (name, dealFill?.ownMaker(for: coffee))
    }

    /// What the top of the bag screen shows: the bean under the bag's own name and maker, and
    /// while a bag that needs a name is added, what is typed.
    var titleSummary: ShelfBeanSummary {
        if isAdding {
            let added = addedOwnTexts
            return bean.named(added.name, maker: added.maker)
        }
        return bean.named(ownName, maker: ownMaker)
    }

    /// True while a bag that needs a name is added and has no usable one yet.
    var isAwaitingName: Bool {
        isAdding && needsName && BagTextRules.value(from: nameInput) == nil
    }

    /// Whether the own name may only be changed: there is one, and no catalogue name could take
    /// its place.
    var mustKeepOwnName: Bool {
        needsName && ownName != nil
    }

    /// Whether Save of the two fields would write: both fit, the name is not emptied where it
    /// must stay, and something differs.
    func canSaveOwnTexts(name: String, maker: String) -> Bool {
        guard !isAdding, BagTextRules.isAllowed(name), BagTextRules.isAllowed(maker) else {
            return false
        }
        let newName = BagTextRules.value(from: name)
        if mustKeepOwnName, newName == nil {
            return false
        }
        return newName != ownName || BagTextRules.value(from: maker) != ownMaker
    }

    /// Writes the stored bag's own name and maker at once; a blank one removes that value, so the
    /// catalogue's shows again. False when nothing was written (a refused text, a bag that is
    /// gone, or a failed write, which `failure` then says).
    @discardableResult
    func saveOwnTexts(name: String, maker: String) -> Bool {
        guard canSaveOwnTexts(name: name, maker: maker), case .edit(let entryID) = mode, !didDelete else {
            return false
        }
        do {
            guard let entry = try store.shelfEntry(localID: entryID), entry.syncState != .pendingDelete else {
                failure = .notFound
                return false
            }
            guard try store.setOwnTexts(name: name, maker: maker, for: entry) else {
                return false
            }
            ownName = entry.ownName
            ownMaker = entry.ownMaker
            if failure == .saveFailed {
                failure = nil
            }
            return true
        } catch {
            // The write ran apart (`AccountStore.writeApart`): nothing of it is left.
            failure = .saveFailed
            return false
        }
    }

    // MARK: - Dates for the pickers

    /// The purchase date as a picker value; today while it is not set.
    var purchaseDateValue: Date {
        draft.purchaseDate.flatMap { day in ShelfDates.date(of: day, calendar: calendar) } ?? now()
    }

    func setPurchaseDate(_ date: Date) {
        guard let day = ShelfDates.day(of: date, calendar: calendar) else {
            return
        }
        change { draft in
            draft.purchaseDate = day
        }
    }

    var hasRoastDate: Bool {
        draft.roastDate != nil
    }

    /// Turns the roast date off or on. On a stored bag the switch writes at once, so a roast date switched
    /// off is remembered while the screen is open, and switching it on again brings it back instead of the purchase date.
    func setHasRoastDate(_ hasRoastDate: Bool) {
        let today = now()
        let calendar = calendar
        // Only on a stored bag, where the switch writes at once; while adding it works as before.
        if !isAdding, !hasRoastDate, let current = draft.roastDate {
            switchedOffRoastDate = current
        }
        let remembered = isAdding ? nil : switchedOffRoastDate
        change { draft in
            if hasRoastDate, draft.roastDate == nil, let remembered {
                draft.roastDate = remembered
            } else {
                draft.setHasRoastDate(hasRoastDate, today: today, calendar: calendar)
            }
        }
    }

    /// The roast date last switched off on this screen, nil before.
    private var switchedOffRoastDate: API.CalendarDate?

    /// The roast date as a picker value; the purchase date while it is not set.
    var roastDateValue: Date {
        draft.roastDate.flatMap { day in ShelfDates.date(of: day, calendar: calendar) } ?? purchaseDateValue
    }

    func setRoastDate(_ date: Date) {
        guard let day = ShelfDates.day(of: date, calendar: calendar) else {
            return
        }
        change { draft in
            draft.roastDate = day
        }
    }

    /// The bag size; nil is "not set", which keeps a stored size of a newer vocabulary (`ShelfEntryDraft`).
    func setBagSize(_ bagSize: Vocabulary.BagSize?) {
        change { draft in
            draft.bagSize = bagSize
        }
    }

    /// The price band, like the bag size.
    func setPriceBand(_ priceBand: Vocabulary.PriceBand?) {
        change { draft in
            draft.priceBand = priceBand
        }
    }

    /// The upper bound of the date pickers: the last second of today in the calendar's time
    /// zone. Not `now()`: the pickers hold noon of the picked day, which for today is later
    /// than the current time in the morning, and today must stay pickable all day.
    var latestDate: Date {
        ShelfDates.endOfDay(of: now(), calendar: calendar)
    }

    /// Days from the draft's roast date to today, as the shelf will show it.
    var daysSinceRoast: Int? {
        BrewDerivedValues.daysSinceRoast(roastDate: draft.roastDate, brewedAt: now(), calendar: calendar)
    }

    // MARK: - Writes

    /// Saves the draft of a bag being added: a new entry for the mode's bean. Returns the entry's local id, nil when nothing was written
    /// (`failure` says why). A stored bag (`.edit`) has no save: it writes each change at once.
    @discardableResult
    func save() -> UUID? {
        commit(confirmedBean: nil)
    }

    /// Saves a new entry for the bean the one confirm screen has just created (`addConfirming`):
    /// the same one write as `save()`. Nil for any other mode.
    @discardableResult
    func save(confirmedBean: API.Bean) -> UUID? {
        guard case .addConfirming = mode else {
            return nil
        }
        return commit(confirmedBean: confirmedBean)
    }

    /// Saves a new entry for a bean the one confirm screen has just saved on the device because its `POST /beans` could
    /// not be answered (the pick flow): the same one write, on the stored bean with that local id. Nil for any
    /// other mode.
    @discardableResult
    func save(confirmedStoredBean beanID: UUID) -> UUID? {
        guard case .addConfirming = mode else {
            return nil
        }
        return commit(confirmedBean: nil, storedBean: beanID)
    }

    private func commit(confirmedBean: API.Bean?, storedBean: UUID? = nil) -> UUID? {
        guard canSave else {
            return nil
        }
        do {
            // One write apart (`AccountStore.writeApart`): the bag is made in its body, on a bean
            // of the write's own context, and only its local id comes out. When it throws, nothing
            // of it reaches the shared context, so nothing half-made stays there for the engine
            // to save.
            let written = try store.writeApart { () throws -> UUID? in
                switch mode {
                case .add(let apiBean):
                    return try add(apiBean)
                case .addScanned(let barcode):
                    return try add(try store.pendingBean(barcode: barcode))
                case .addConfirming:
                    if let storedBean {
                        guard let stored = try store.bean(localID: storedBean) else {
                            failure = .notFound
                            return nil
                        }
                        return try add(stored)
                    }
                    guard let confirmedBean else {
                        return nil
                    }
                    return try add(confirmedBean)
                case .addStored(let beanID):
                    guard let stored = try store.bean(localID: beanID) else {
                        failure = .notFound
                        return nil
                    }
                    return try add(stored)
                case .edit:
                    return nil
                }
            }
            guard let localID = written else {
                return nil
            }
            failure = nil
            didSave = true
            return localID
        } catch {
            failure = .saveFailed
            return nil
        }
    }

    /// Removes the stored entry (`AccountStore.markDeleted`). False when nothing was removed.
    @discardableResult
    func delete() -> Bool {
        guard case .edit(let entryID) = mode, canDelete else {
            return false
        }
        do {
            guard let entry = try store.shelfEntry(localID: entryID), entry.syncState != .pendingDelete else {
                failure = .notFound
                return false
            }
            brewCount = entry.liveBrewCount
            guard brewCount == 0 else {
                failure = .hasBrews
                return false
            }
            // Set before the write: its save notification already reaches `refresh()`.
            didDelete = true
            do {
                try store.markDeleted(entry)
            } catch {
                didDelete = false
                throw error
            }
            return true
        } catch LocalStoreError.shelfEntryHasBrews {
            failure = .hasBrews
            return false
        } catch {
            // `markDeleted` ran apart (`AccountStore.writeApart`): nothing of it is left.
            failure = .saveFailed
            return false
        }
    }

    /// Reads the brew count and the flag again (a pull or the engine may have changed them).
    func refresh() {
        guard case .edit(let entryID) = mode, !didDelete else {
            return
        }
        guard let entry = try? store.shelfEntry(localID: entryID), entry.syncState != .pendingDelete else {
            failure = .notFound
            return
        }
        take(entry)
    }

    /// Everything the screen shows of the stored bag, read from `entry` as it is in the store: the
    /// values, the coffee, the brews, the flag (nothing on the screen is held back from it).
    private func take(_ entry: StoredShelfEntry) {
        draft = ShelfEntryDraft(entry)
        bean = ShelfBeanSummary(entry.bean)
        catalogue = BeanCatalogueSource(stored: entry.bean)
        beanLocalID = entry.bean?.localID
        beanServerID = entry.bean?.serverID
        brewCount = entry.liveBrewCount
        lastBrew = BagLastBrew(of: entry)
        averages = ShelfEntryEditorModel.averages(of: entry)
        productAverage = ShelfEntryEditorModel.productLine(of: entry, in: store)
        issue = entry.syncIssue
        ownName = entry.ownName
        ownMaker = entry.ownMaker
        isFinished = entry.finished
        readShelfPlace()
    }

    /// One change of the bag's values (ADR 0068). While adding it changes the draft. On a stored
    /// bag it is made on the bag's values as they are in the store now, not on what the screen last
    /// showed, so a pull or another write meanwhile (the finished switch, another device) is never
    /// undone; only the field `edit` changes is new. When that leaves the values as they are, nothing
    /// is written and nothing queued. Else one write: the values on the bag and one queued update
    /// (`markUpdated`: an update or create not sent yet already carries it, so changes in a row stay
    /// one operation, sent with the last values; one on its way gets a new one behind it; a parked
    /// one stops the queueing, ADR 0025). A failed write changes nothing (it runs apart), says so
    /// (`failure`), and the screen shows the stored values.
    private func change(_ edit: (inout ShelfEntryDraft) -> Void) {
        guard case .edit(let entryID) = mode else {
            edit(&draft)
            return
        }
        guard !didDelete else {
            return
        }
        do {
            guard let entry = try store.shelfEntry(localID: entryID), entry.syncState != .pendingDelete else {
                failure = .notFound
                return
            }
            let stored = ShelfEntryDraft(entry)
            var changed = stored
            edit(&changed)
            guard changed != stored else {
                take(entry)
                return
            }
            // A bag whose stored purchase date cannot be read takes nothing else until one is picked, and says so.
            guard changed.isComplete else {
                failure = .needsPurchaseDate
                take(entry)
                return
            }
            // A write apart (`AccountStore.update`): the values go on the bag of the write's own
            // context; the screen's bag shows them once the write is saved.
            try store.update(entry) { stored in
                changed.apply(to: stored)
            }
            clearChangeFailure()
            take(entry)
        } catch {
            // The write ran apart: nothing of it is left.
            failure = .saveFailed
            refresh()
        }
    }

    /// Clears a message of an earlier change once a change is written.
    private func clearChangeFailure() {
        if failure == .saveFailed || failure == .needsPurchaseDate {
            failure = nil
        }
    }

    // MARK: - The order on the shelf (ADR 0041)

    /// The bag's place among the current bags: the bag screen's "Move up" and "Move down" use the
    /// same rule as the scene's tiles. `.none` while adding, for a finished bag, and for a bag
    /// alone on the shelf (nothing to move past). Read when the screen opens and on every save.
    private(set) var shelfPlace = ShelfOrder.Place.none

    private func readShelfPlace() {
        guard case .edit(let entryID) = mode, !didDelete,
              let ids = try? store.currentShelfEntriesInOrder().map(\.localID) else {
            shelfPlace = .none
            return
        }
        shelfPlace = ShelfOrder.place(of: entryID, in: ids)
    }

    /// Moves the bag one place earlier (-1, "Move up") or later (+1, "Move down") among the current
    /// bags, through the same path as the scene's tiles (`ShelfModel.moveBag(_:by:)`, one store
    /// write). A failed write changes nothing and says so (`failure`).
    @discardableResult
    func moveOnShelf(by offset: Int) -> ShelfModel.MoveOutcome {
        guard case .edit(let entryID) = mode, !didDelete else {
            return .nothingToMove
        }
        let outcome = ShelfModel(store: store).moveBag(entryID, by: offset)
        switch outcome {
        case .failed:
            failure = .saveFailed
        case .moved:
            if failure == .saveFailed {
                failure = nil
            }
        case .nothingToMove:
            break
        }
        readShelfPlace()
        return outcome
    }

    /// "Set as primary" in the top box: shown for a current bag that is not first and has another current
    /// bag to move past.
    var canMakePrimary: Bool {
        shelfPlace.canMoveUp
    }

    /// The small "Primary" label instead: the first of at least two current bags.
    var isPrimary: Bool {
        shelfPlace.isFirst && shelfPlace.isOffered
    }

    /// Makes the bag the first of the shelf, the one Add Brew starts with: one store write through the same path as
    /// the shelf's "Set as primary" (`AccountStore.moveShelfEntry(_:to: 0)`, the others shift, one queued update per
    /// changed position). The first bag, a finished bag and a bag that is gone write nothing; a failed write changes
    /// nothing and says so (`failure`).
    @discardableResult
    func makePrimary() -> ShelfModel.MoveOutcome {
        guard case .edit(let entryID) = mode, !didDelete else {
            return .nothingToMove
        }
        let outcome: ShelfModel.MoveOutcome
        do {
            outcome = try store.moveShelfEntry(entryID, to: 0) ? .moved : .nothingToMove
        } catch {
            outcome = .failed
        }
        switch outcome {
        case .failed:
            failure = .saveFailed
        case .moved:
            if failure == .saveFailed {
                failure = nil
            }
        case .nothingToMove:
            break
        }
        readShelfPlace()
        return outcome
    }

    /// The switch "Finished" is shown for a stored entry that still exists.
    var canSetFinished: Bool {
        !isAdding && failure != .notFound && !didDelete
    }

    /// Marks the bag finished or puts it back, written at once through `AccountStore.setFinished`
    /// (one save, one queued update), not through the draft. `isFinished` is the stored value
    /// afterwards, so a failed write leaves the switch where it was and says so.
    func setFinished(_ finished: Bool) {
        guard case .edit(let entryID) = mode, canSetFinished else {
            return
        }
        do {
            guard let entry = try store.shelfEntry(localID: entryID), entry.syncState != .pendingDelete else {
                failure = .notFound
                return
            }
            try store.setFinished(finished, for: entry, now: now(), calendar: calendar)
            take(entry)
            if failure == .saveFailed {
                failure = nil
            }
        } catch {
            // `setFinished` ran apart (`AccountStore.writeApart`): nothing of it is left.
            failure = .saveFailed
            refresh()
        }
    }

    /// The product line of `entry` (`StatisticsRules.shelfAverages`): reads only.
    private static func productLine(of entry: StoredShelfEntry, in store: AccountStore) -> OverallAverage? {
        guard let entries = try? store.shelfEntries(), let all = try? store.shelfAverages(of: entries) else {
            return nil
        }
        return all[entry.localID]?.product
    }

    /// The averages of `entry`'s own brews (`StatisticsRules.coffeeAverages`): reads only.
    private static func averages(of entry: StoredShelfEntry) -> CoffeeAverages {
        StatisticsRules.coffeeAverages(of: StatisticsBrew.values(of: entry.brews), shelfEntry: entry.localID)
    }

    private func add(_ apiBean: API.Bean) throws -> UUID {
        try add(try store.catalogueBean(apiBean))
    }

    /// A new entry for `bean`, a bean of the store, saved with its queued create.
    private func add(_ bean: StoredBean) throws -> UUID {
        guard let purchaseDate = draft.purchaseDate else {
            throw LocalStoreError.invalidDate
        }
        let entry = StoredShelfEntry(purchaseDate: purchaseDate)
        draft.apply(to: entry)
        // The name goes into the context first, so the one save of `addEntry` writes both or neither. A bag from a deal
        // takes the shop's name and maker where the coffee has none (ADR 0124 point 4).
        let added = addedOwnTexts
        if needsName {
            try store.stageOwnTexts(name: nameInput, maker: added.maker, ofShelfEntry: entry.localID)
        } else if added.name != nil || added.maker != nil {
            try store.stageOwnTexts(name: added.name, maker: added.maker, ofShelfEntry: entry.localID)
        }
        try addEntry(store, entry, bean)
        return entry.localID
    }
}
