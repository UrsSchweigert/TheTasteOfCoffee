import SwiftUI

/// The paged reads of the curated catalogue (ADR 0069 point 3).
enum CuratedReads {
    @MainActor
    static func makers(client: APIClient) -> CataloguePageList<API.CuratedMaker>.Fetch {
        { cursor in
            let page = try await client.listCuratedMakers(cursor: cursor)
            return CataloguePickPage(items: page.items, nextCursor: page.nextCursor)
        }
    }

    @MainActor
    static func coffees(client: APIClient, makerID: String) -> CataloguePageList<CuratedCoffee>.Fetch {
        { cursor in
            guard let makerID = ResourceID(makerID) else {
                throw APIError.invalidRequest
            }
            let page = try await client.listCuratedMakerCoffees(makerID, cursor: cursor)
            return CataloguePickPage(items: page.items.compactMap(CuratedCoffee.init), nextCursor: page.nextCursor)
        }
    }
}

/// "Coffees in our database": the curated makers, on the first screen of the pick flow (ADR 0069 point 3). Alone on the
/// screen a long list gets letters; above the countries it stays plain, since the rail there is the countries'.
struct CuratedMakerRows: View {
    let list: CataloguePageList<API.CuratedMaker>
    let isAlone: Bool
    let locale: Locale
    let onPick: @MainActor (API.CuratedMaker) -> Void

    var body: some View {
        Section {
            Text(L10n.curatedPickSection)
                .denseSectionLetter()
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("curated-makers-heading")
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
        }
        CataloguePagedRows(
            list: list, emptyMessage: L10n.curatedNoMakers,
            sections: isAlone ? CataloguePickSections.indexedSections(list.items, name: \.name, locale: locale) : nil
        ) { maker in
            CuratedRow(title: maker.name, identifier: "curated-maker-\(maker.makerId)") {
                onPick(maker)
            }
        }
    }
}

/// A published curated coffee as a list row.
struct CuratedCoffee: Identifiable, Hashable, Sendable {
    let bean: API.Bean
    let name: String

    var id: String { bean.beanId }

    /// Nil for a bean without a published entry, which these lists do not hold.
    init?(_ bean: API.Bean) {
        guard let name = bean.curated?.name else {
            return nil
        }
        self.bean = bean
        self.name = name
    }
}

extension API.CuratedMaker: Identifiable {
    var id: String { makerId }
}

/// One maker or coffee of a curated list: its curated name, verbatim, as the whole row.
struct CuratedRow: View {
    let title: String
    let identifier: String
    let onPick: @MainActor () -> Void

    var body: some View {
        Button {
            onPick()
        } label: {
            Text(verbatim: title)
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
        }
        .accessibilityIdentifier(identifier)
    }
}
