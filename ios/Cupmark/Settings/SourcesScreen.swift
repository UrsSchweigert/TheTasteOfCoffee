import SwiftUI

/// The licence texts the Sources page links to. A tap opens the browser; the app itself loads nothing from them. There
/// is no link to Open Food Facts itself: the app names none of its hosts (ADR 0011).
enum SourceLicence: CaseIterable {
    /// The Open Food Facts database.
    case openDatabase
    /// The Open Food Facts pictures.
    case attributionShareAlike

    var url: URL? {
        switch self {
        case .openDatabase: URL(string: "https://opendatacommons.org/licenses/odbl/1-0/")
        case .attributionShareAlike: URL(string: "https://creativecommons.org/licenses/by-sa/3.0/")
        }
    }

    var title: LocalizedStringKey {
        switch self {
        case .openDatabase: L10n.sourcesLinkOpenDatabase
        case .attributionShareAlike: L10n.sourcesLinkAttributionShareAlike
        }
    }

    var identifier: String {
        switch self {
        case .openDatabase: "sources-link-odbl"
        case .attributionShareAlike: "sources-link-cc-by-sa"
        }
    }
}

/// "Sources" in Settings (M2-T146, ADR 0011): where the catalogue's data and pictures come from, with their licences.
/// It is the one place that credits them; no credit line stands under a photo. Read-only.
struct SourcesScreen: View {
    var body: some View {
        List {
            Section {
                Text(L10n.sourcesOpenFoodFactsName)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("sources-open-food-facts")
                paragraph(L10n.sourcesOpenFoodFactsData, licence: .openDatabase, identifier: "sources-data")
                paragraph(L10n.sourcesOpenFoodFactsPictures, licence: .attributionShareAlike, identifier: "sources-pictures")
            }
            .cardRow()
        }
        .marbleScreen()
        .navigationTitle(Text(L10n.sourcesTitle))
        .navigationBarTitleDisplayMode(.inline)
    }

    /// What is taken and under which licence, with the link to the licence's text under it.
    @ViewBuilder
    private func paragraph(_ text: LocalizedStringKey, licence: SourceLicence, identifier: String) -> some View {
        Text(text)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(identifier)
        if let url = licence.url {
            Link(destination: url) {
                Text(licence.title)
                    .accentText()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .accessibilityIdentifier(licence.identifier)
        }
    }
}
