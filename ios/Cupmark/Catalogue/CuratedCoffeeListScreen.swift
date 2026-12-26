import SwiftUI

/// The published coffees of one curated maker (ADR 0069 point 3), A to Z. A tap leads to the one confirm screen of the
/// add flow: the bag's screen for the picked bean, whose Save puts it on the shelf. Nothing is typed (invariant 1).
struct CuratedCoffeeListScreen: View {
    let flow: CataloguePickFlow
    let maker: API.CuratedMaker
    @State private var list: CataloguePageList<CuratedCoffee>
    @State private var picked: CuratedCoffee?
    @State private var describing: BeanEntryModel?

    init(flow: CataloguePickFlow, maker: API.CuratedMaker) {
        self.flow = flow
        self.maker = maker
        _list = State(initialValue: CataloguePageList(fetch: CuratedReads.coffees(client: flow.client, makerID: maker.makerId)))
    }

    var body: some View {
        let sections = CataloguePickSections.indexedSections(list.items, name: \.name, locale: flow.locale)
        ScrollViewReader { proxy in
            List {
                CataloguePagedRows(list: list, emptyMessage: L10n.curatedPickNoCoffees, sections: sections) { coffee in
                    CuratedRow(title: coffee.name, identifier: "curated-coffee-\(coffee.id)") {
                        picked = coffee
                    }
                }
                CataloguePickDescribeSection {
                    describing = flow.makeEntry(API.BeanAttributes())
                }
            }
            .denseList()
            .marbleScreen()
            .cataloguePickRail(sections: sections, itemCount: list.items.count, proxy: proxy)
        }
        .navigationTitle(screenTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await list.loadFirst()
        }
        .navigationDestination(item: $picked) { coffee in
            ShelfEntryEditorScreen(
                store: flow.store,
                mode: .add(coffee.bean),
                vocabulary: flow.vocabulary,
                language: flow.language,
                isEmbedded: true,
                onFinished: { localID in
                    if let localID {
                        flow.shelf.onSaved(localID)
                    }
                }
            )
        }
        .cataloguePickDescribe(flow: flow, entry: $describing)
    }

    /// The maker's curated name, verbatim.
    private var screenTitle: Text {
        Text(verbatim: maker.name)
    }
}
