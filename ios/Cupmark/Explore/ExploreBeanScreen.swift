import SwiftUI

/// The bean page of Explore (M4-T25, docs/04 F4): the number of raters and the overall, then, for a user with paid
/// access, the mean and spread per criterion, the most-picked flavour notes, the buy-again share, the intensities and
/// the method breakdown. Each part the server left out (fewer than the minimum of contributors) is simply absent; one line says so
/// for the whole page. A free user sees the overall of a bean they rated (give-to-get) and the paywall entry, or the
/// locked state for a bean they did not rate. Every number is the server's; nothing is computed, stored or queued.
/// With a shelf to add to, the page starts with "Add to shelf" (`ExploreBeanShelfModel`).
struct ExploreBeanScreen: View {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The title the list showed, until the page has read the bean.
    let shownTitle: String?
    @State private var model: ExploreBeanModel
    /// Nil where there is no shelf to add to.
    private let shelf: ShelfAddContext?
    @State private var shelfModel: ExploreBeanShelfModel?
    /// Counts the reasons to read again (an entitlement change, Try Again): the task's id, so a running read is
    /// cancelled and replaced, never doubled.
    @State private var reloads = 0
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.locale) private var locale
    @Environment(\.sharingMode) private var sharingMode

    init(route: ExploreBeanRoute, reader: (any ExploreReading)?, names: ExploreNames, vocabulary: VocabularyStore, language: VocabularyLanguage, shelf: ShelfAddContext? = nil) {
        self.vocabulary = vocabulary
        self.language = language
        shownTitle = route.title
        _model = State(initialValue: ExploreBeanModel(beanID: route.beanID, reader: reader, names: names))
        self.shelf = shelf
        _shelfModel = State(initialValue: shelf.map { shelf in
            var read: ExploreBeanShelfModel.BeanRead?
            if let reader {
                read = { id in try await reader.getBean(id) }
            }
            return ExploreBeanShelfModel(beanID: route.beanID, store: shelf.store, read: read)
        })
    }

    var body: some View {
        List {
            if sharingMode.isLocalOnly {
                Section {
                    LocalOnlyNote(identifier: "explore-bean-local-only")
                }
                .cardRow()
                shelfSection
            } else {
                shelfSection
                content
                notesSection
            }
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(verbatim: title))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("explore-bean")
        .onAppear {
            shelfModel?.refresh(mode: sharingMode)
        }
        .onChange(of: sharingMode) { _, mode in
            shelfModel?.refresh(mode: mode)
        }
        .navigationDestination(item: shelfDestination) { destination in
            if let shelf {
                confirmBag(destination, shelf: shelf)
            }
        }
        .task(id: "\(reloads)#\(sharingMode)") {
            await reload()
        }
        // A method picked in the recipe section is read once (M4-T26), and again on Try Again after a failed read;
        // the load reads the first one itself.
        .task(id: model.recipeReadKey) {
            await model.loadRecipes()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification)) { _ in
            reloads += 1
        }
    }

    @ViewBuilder
    private var shelfSection: some View {
        if let shelfModel {
            ExploreBeanShelfSection(model: shelfModel, coffee: title)
        }
    }

    private var shelfDestination: Binding<ExploreBeanShelfDestination?> {
        Binding(
            get: { shelfModel?.destination },
            set: { destination in shelfModel?.destination = destination }
        )
    }

    /// The bag screen of the add flow, whose Save writes the bag.
    private func confirmBag(_ destination: ExploreBeanShelfDestination, shelf: ShelfAddContext) -> some View {
        let mode: ShelfEntryEditorModel.Mode
        var answered: API.Bean?
        switch destination {
        case .server(let bean):
            mode = .add(bean)
        case .stored(let localID, let bean):
            mode = .addStored(localID)
            answered = bean
        }
        return ShelfEntryEditorScreen(
            store: shelf.store,
            mode: mode,
            answered: answered,
            vocabulary: vocabulary,
            language: language,
            isEmbedded: true,
            onFinished: { localID in
                if let localID {
                    shelf.onSaved(localID)
                }
            }
        )
    }

    private var sections: ExploreBeanSections {
        ExploreBeanSections(model: model, vocabulary: vocabulary, language: language, locale: locale)
    }

    private func reload() async {
        let entitlement = await entitlementProvider?.current()
        guard !Task.isCancelled else {
            return
        }
        await model.load(entitlement: entitlement, mode: sharingMode)
    }

    /// The list's title, else the shelf's or the read bean's, else a plain word.
    private var title: String {
        shownTitle
            ?? model.names.title(of: model.beanID, vocabulary: vocabulary, language: language)
            ?? L10n.exploreCoffeeFallback
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            Section {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityLabel(Text(L10n.exploreLoading))
            }
            .cardRow()
        case .numbers(let numbers):
            overallSection(numbers)
            if numbers.isOverallOnly {
                Section {
                    UpgradeEntry(text: L10n.exploreBeanOverallOnly, access: .allowed, identifier: "explore-bean-upgrade")
                }
                .cardRow()
            } else {
                sections.criteriaSection(numbers.criteria)
                notesAndBuyAgainSection(numbers)
                sections.intensitiesSection(numbers.intensities)
                sections.methodsSection(numbers.methods)
                sections.recipesSection
            }
        case .notEnoughRatings:
            Section {
                NotEnoughRatersLine(ownRating: model.names.ownRating(of: model.beanID), identifier: "explore-bean-not-enough")
            }
            .cardRow()
        case .notAvailable:
            messageSection(L10n.exploreNotAvailable, identifier: "explore-bean-not-available")
        case .locked:
            Section {
                UpgradeEntry(text: L10n.exploreBeanLocked, access: .allowed, identifier: "explore-bean-locked")
            }
            .cardRow()
        case .localOnly:
            Section {
                LocalOnlyNote(identifier: "explore-bean-local-only")
            }
            .cardRow()
        case .failed:
            Section {
                Text(L10n.exploreFailed)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("explore-bean-failed")
                Button {
                    reloads += 1
                } label: {
                    Text(L10n.lookupRetry)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .tint(Theme.accent)
                .accessibilityIdentifier("explore-bean-retry")
            }
            .cardRow()
        }
    }

    private func messageSection(_ text: LocalizedStringKey, identifier: String) -> some View {
        Section {
            Text(text)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .accessibilityIdentifier(identifier)
        }
        .cardRow()
    }

    // MARK: - The parts

    /// "4.2 of 5" and "from 12 raters", with "Not verified" for a bean a user added.
    private func overallSection(_ numbers: BeanPageNumbers) -> some View {
        let value = CommunityValue(mean: numbers.overall, raters: numbers.raters)
        let unverified = numbers.verified == false
        return Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: AccessibilityValue.ofScale(mean(numbers.overall), maximum: Vocabulary.Ranges.scale.maximum, locale: locale))
                    .font(.title2.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: L10n.exploreRaters(numbers.raters.formatted(.number.locale(locale))))
                    .font(.footnote)
                    .secondaryText()
                if unverified {
                    CommunityUnverifiedLabel()
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: CommunityText.spoken(value, unverified: unverified, locale: locale)))
            .accessibilityIdentifier("explore-bean-overall")
        } header: {
            ThemeBeanFormHeader(title: L10n.exploreOverallHeader, icon: Theme.Icon.bean)
        }
        .cardRow()
    }


    @ViewBuilder
    private func notesAndBuyAgainSection(_ numbers: BeanPageNumbers) -> some View {
        let notes = numbers.flavourNotes ?? []
        if !notes.isEmpty || numbers.buyAgainShare != nil {
            Section {
                if !notes.isEmpty {
                    let labels = notes.map { note in VocabularyLabels.label(for: note, in: vocabulary, language: language) }
                    LabeledContent {
                        Text(verbatim: ListFormatter.localizedString(byJoining: labels))
                            .multilineTextAlignment(.trailing)
                    } label: {
                        Text(L10n.exploreNotes)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("explore-bean-notes")
                }
                if let share = numbers.buyAgainShare {
                    LabeledContent {
                        Text(verbatim: percent(share))
                            .monospacedDigit()
                    } label: {
                        Text(L10n.exploreBuyAgain)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("explore-bean-buy-again")
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exploreTasteHeader, icon: Theme.Icon.bean)
            }
            .cardRow()
        }
    }

    /// "Shown when at least 5 people rated", once for the page, and how fresh the numbers are.
    private var notesSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.exploreMinRaters)
                Text(L10n.exploreFreshness)
            }
            .font(.footnote)
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("explore-min-raters")
        }
        .cardRow()
    }

    // MARK: - Formatting

    private func mean(_ value: Double) -> String {
        value.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    private func percent(_ share: Double) -> String {
        share.formatted(.percent.precision(.fractionLength(0)).locale(locale))
    }
}
