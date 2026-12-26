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
