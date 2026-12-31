import SwiftUI
import UIKit

/// Pushes the Deals list.
struct DealsRoute: Hashable {}

/// The one row "Deals" of the title screen: the label "Werbung", the word and no deal content. VoiceOver reads
/// "Werbung" first. Identifier: `home-deals`.
struct DealsRow: View {
    let action: () -> Void
    @ScaledMetric(relativeTo: .body) private var minHeight: CGFloat = HomeColumn.rowMinHeight

    var body: some View {
        Button(action: action) {
            HStack(alignment: .center, spacing: 12) {
                ThemeIcon(.system("tag"), family: .row)
                VStack(alignment: .leading, spacing: 4) {
                    WerbungLabel()
                    Text(L10n.dealsTitle)
                        .font(.headline)
                        .foregroundStyle(Theme.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "chevron.right")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, HomeColumn.contentPadding)
            .padding(.vertical, 10)
            .frame(minHeight: minHeight)
            .homeRowPlate()
            .homeColumnMarker("home-deals")
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: L10n.dealsRowSpoken))
        .accessibilityIdentifier("home-deals")
    }
}

/// The Deals list: the commission note, then one card per deal. Identifiers: `deals-note`, `deals-empty`,
/// `deals-failed`, and per card `deal-shop`, `deal-title`, `deal-text`, `deal-code`, `deal-copy`, `deal-valid`,
/// `deal-open`.
struct DealsScreen: View {
    let store: AccountStore
    let reader: (any DealsReading)?
    let baseURL: URL?
    private let pictures: DealPictures
    /// "Add to Shelf" of a bag's detail (ADR 0124); nil without our API.
    private let addContext: DealAddContext?
    /// What the caller does once the bag's sheet has closed after "Add to Shelf" or "On your shelf".
    private let onBagResult: @MainActor (DealBagAddResult) -> Void
    @State private var model: DealsListModel
    @State private var openBag: DealShelfItem?
    @State private var bagResult: DealBagAddResult?
    @Environment(\.openURL) private var openURL
    @Environment(\.locale) private var locale

    init(
        store: AccountStore,
        client: APIClient?,
        home: DealsHomeModel,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        onBagResult: @escaping @MainActor (DealBagAddResult) -> Void = { _ in }
    ) {
        self.store = store
        self.reader = client
        self.baseURL = client?.baseURL
        self.addContext = client.map { client in
            DealAddContext(store: store, client: client, vocabulary: vocabulary, language: language)
        }
        self.onBagResult = onBagResult
        let pictures = home.pictures(reader: client, vision: store.packageVision)
        self.pictures = pictures
        _model = State(initialValue: DealsListModel(batcher: client.map { client in home.batcher(client: client) }, pictures: pictures))
    }

    var body: some View {
        GeometryReader { proxy in
            list(
                columnWidth: proxy.size.width - 2 * HomeColumn.inset,
                screenHeight: proxy.size.height + proxy.safeAreaInsets.top + proxy.safeAreaInsets.bottom
            )
        }
    }

    private func list(columnWidth: CGFloat, screenHeight: CGFloat) -> some View {
        List {
            Section {
                OfferCommissionNote(identifier: "deals-note")
            }
            .cardRow()
            content(columnWidth: columnWidth, screenHeight: screenHeight)
        }
        .listSectionSpacing(.compact)
        // The column of the title screen, so the shelf's width is known.
        .contentMargins(.horizontal, HomeColumn.inset, for: .scrollContent)
        .marbleScreen()
        .navigationTitle(Text(L10n.dealsTitle))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await model.load(reader: reader)
        }
        .sheet(item: $openBag, onDismiss: {
            if let result = bagResult {
                bagResult = nil
                onBagResult(result)
            }
        }) { item in
            DealBagDetail(
                item: item,
                pictures: pictures,
                locale: locale,
                add: addContext.map { context in
                    DealBagAdd(context: context) { result in
                        bagResult = result
                        openBag = nil
                    }
                }
            ) {
                if let url = model.tappedProduct(item, baseURL: baseURL) {
                    openURL(url)
                }
            }
        }
    }

    @ViewBuilder
    private func content(columnWidth: CGFloat, screenHeight: CGFloat) -> some View {
        switch model.state {
        case .idle, .loading:
            Section {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .accessibilityLabel(Text(L10n.dealsLoading))
            }
            .cardRow()
        case .empty:
            message(L10n.dealsEmpty, identifier: "deals-empty")
        case .failed:
            message(L10n.dealsFailed, identifier: "deals-failed")
        case .loaded(let deals):
            ForEach(deals, id: \.placementId) { deal in
                Section {
                    DealCard(deal: deal, locale: locale) {
                        if let url = model.tapped(deal, baseURL: baseURL) {
                            openURL(url)
                        }
                    }
                    .onAppear {
                        model.shown(deal)
                    }
                }
                .cardRow()
                let bags = DealShelf.bags(of: deal)
                if !bags.isEmpty {
                    // A section of its own, so the card above keeps its rounded corners.
                    Section {
                        DealBagShelf(
                            items: bags,
                            columnWidth: columnWidth,
                            screenHeight: screenHeight,
                            bagsPerBoard: HomeShelfBoardLayout.highlightBagsPerBoard,
                            pictures: pictures,
                            sideInset: 0,
                            shown: { _ in model.shown(deal) },
                            open: { openBag = $0 }
                        )
                        .marbleRow(horizontal: 0, top: 0, bottom: 0)
                    }
                }
            }
        }
    }

    private func message(_ text: LocalizedStringKey, identifier: String) -> some View {
        Section {
            Text(text)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .accessibilityIdentifier(identifier)
        }
        .cardRow()
    }
}

/// One deal, labelled "Werbung". The shop name, title, short text and code are the merchant's own words and are shown
/// verbatim: no markdown and no link detection. No picture and no price.
struct DealCard: View {
    let deal: API.Deal
    let locale: Locale
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: deal.shopName)
                .font(.subheadline.weight(.semibold))
                .secondaryText()
                .accessibilityIdentifier("deal-shop")
            Text(verbatim: deal.title)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("deal-title")
            if let shortText = deal.addedShortText {
                Text(verbatim: shortText)
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityIdentifier("deal-text")
            }
            DealTerms(deal: deal, locale: locale)
            Button(action: onOpen) {
                Text(L10n.dealsOpenShop)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.prominent)
            .accessibilityHint(Text(L10n.dealsOpenShopHint))
            .accessibilityIdentifier("deal-open")
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .offerCard(.dealsEntry)
    }
}

/// The code with "Copy code", if any, and "Valid until", if any: the same on a deal's card and in a bag's detail.
struct DealTerms: View {
    let deal: API.Deal
    let locale: Locale
    @State private var isCopied = false

    var body: some View {
        if let code = deal.code {
            codeRows(code)
        }
        if let validUntil = deal.validUntil {
            Text(verbatim: L10n.dealsValidUntil(validUntil.formatted(locale: locale)))
                .font(.footnote)
                .secondaryText()
                .accessibilityIdentifier("deal-valid")
        }
    }

    @ViewBuilder
    private func codeRows(_ code: String) -> some View {
        Text(L10n.dealsCode)
            .font(.footnote)
            .secondaryText()
        Text(verbatim: code)
            .font(.title3.monospaced().weight(.semibold))
            .foregroundStyle(Theme.textPrimary)
            .textSelection(.enabled)
            .accessibilityIdentifier("deal-code")
        Button {
            UIPasteboard.general.string = code
            isCopied = true
            AccessibilityNotification.Announcement(L10n.dealsCodeCopiedSpoken).post()
        } label: {
            Text(isCopied ? L10n.dealsCodeCopied : L10n.dealsCopyCode)
        }
        .buttonStyle(.compactAction)
        .accessibilityIdentifier("deal-copy")
    }
}
