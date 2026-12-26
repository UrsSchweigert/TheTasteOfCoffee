import SwiftUI

/// Scan the barcode of the coffee to send in: a known coffee is entered under its bean, an unknown code as a new one.
struct ContributionScanScreen: View {
    let context: ContributionContext

    private enum Step: Equatable {
        case scanning
        case lookingUp(CanonicalBarcode)
        case found(ContributionTarget)
        /// The coffee of this code comes from coffeeDB and takes no entry.
        case fromCoffeeDB
        case failed(CanonicalBarcode)
    }

    @State private var step: Step = .scanning

    var body: some View {
        switch step {
        case .scanning:
            ScannerScreen(
                onScanned: { barcode in
                    Task {
                        await lookUp(barcode)
                    }
                },
                onPickListEntry: {},
                offersEntries: false
            )
        case .lookingUp:
            ProgressView {
                Text(L10n.lookupLookingUp)
            }
            .themeCardPanel()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .marbleScreen()
        case .found(let target):
            ContributionEntryDestination(context: context, target: target)
        case .fromCoffeeDB:
            ThemeMessageCard(icon: Theme.Icon.warning, title: L10n.contributorEntryTitle) {
                Text(L10n.contributorSendConflict)
            }
        case .failed(let barcode):
            ThemeMessageCard(icon: Theme.Icon.cloudSlash, title: L10n.contributorEntryTitle) {
                Text(L10n.contributorProblemFailed)
            } actions: {
                Button {
                    Task {
                        await lookUp(barcode)
                    }
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.lookupRetry)
                }
                .buttonStyle(.titlePill(.amber))
            }
        }
    }

    private func lookUp(_ barcode: CanonicalBarcode) async {
        step = .lookingUp(barcode)
        guard let path = barcode.lookupBarcode else {
            step = .failed(barcode)
            return
        }
        do {
            let bean = try await context.client.lookupBarcode(path)
            if bean.catalogueCoffee != nil {
                step = .fromCoffeeDB
            } else if let id = ResourceID(bean.beanId) {
                let title = ShelfBeanSummary(apiBean: bean).title
                step = .found(.bean(id, title: title ?? barcode.digits))
            } else {
                step = .failed(barcode)
            }
        } catch APIError.notFound {
            step = .found(.barcode(barcode))
        } catch {
            step = .failed(barcode)
        }
    }
}

/// The bags on the shelf whose coffee can be sent in: the server knows its bean and it is not from coffeeDB.
struct ContributionBagScreen: View {
    let context: ContributionContext
    @State private var bags: [ShelfRow] = []

    static func choices(_ rows: [ShelfRow]) -> [ShelfRow] {
        rows.filter { $0.beanServerID.flatMap(ResourceID.init) != nil && !$0.bean.isCatalogueCoffee }
    }

    var body: some View {
        List {
            if bags.isEmpty {
                Text(L10n.contributorNoBags)
                    .surfaceRow()
            }
            ForEach(bags) { row in
                if let id = row.beanServerID.flatMap(ResourceID.init) {
                    let title = row.bean.title(vocabulary: context.vocabulary, language: context.language)
                    NavigationLink {
                        ContributionEntryDestination(context: context, target: .bean(id, title: title))
                    } label: {
                        // The name may be Open Food Facts or the person's own text: verbatim.
                        Text(verbatim: title)
                            .foregroundStyle(Theme.textPrimary)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("contributor-bag")
                    .surfaceRow()
                }
            }
        }
        .marbleScreen()
        .navigationTitle(Text(L10n.contributorStartBag))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            let shelf = ShelfModel(store: context.store)
            shelf.reload()
            bags = ContributionBagScreen.choices(shelf.currentRows)
        }
    }
}

/// The curated makers, to pick one instead of typing it (A to Z as the server sorts them, further pages on scrolling).
struct ContributionMakerScreen: View {
    let onPick: @MainActor (API.CuratedMaker) -> Void
    @State private var list: CataloguePageList<API.CuratedMaker>
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale

    init(client: APIClient, onPick: @escaping @MainActor (API.CuratedMaker) -> Void) {
        self.onPick = onPick
        _list = State(initialValue: CataloguePageList(fetch: CuratedReads.makers(client: client)))
    }

    var body: some View {
        let sections = CataloguePickSections.indexedSections(list.items, name: \.name, locale: locale)
        ScrollViewReader { proxy in
            List {
                CataloguePagedRows(list: list, emptyMessage: L10n.curatedNoMakers, sections: sections) { maker in
                    CuratedRow(title: maker.name, identifier: "contributor-maker-\(maker.makerId)") {
                        onPick(maker)
                        dismiss()
                    }
                }
            }
            .denseList()
            .marbleScreen()
            .cataloguePickRail(sections: sections, itemCount: list.items.count, proxy: proxy)
        }
        .navigationTitle(Text(L10n.contributorFieldMaker))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
    }
}
