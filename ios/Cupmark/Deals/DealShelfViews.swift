import SwiftUI

/// The bags of the deals on the app's wooden shelf (ADR 0122): the title shelf's back, each bag with its shadow, the
/// front, and "Werbung" under each bag. The height follows from the layout and the text size alone, so a picture that
/// loads or fails never moves anything. Scrolls sideways when the bags need more than the column. Identifiers:
/// `deal-shelf`, and `deal-bag` per bag.
struct DealBagShelf: View {
    let items: [DealShelfItem]
    let columnWidth: CGFloat
    let screenHeight: CGFloat
    let bagsPerBoard: Int
    /// A failed picture's placeholder shows name and brand (the Deals list; not the title screen).
    let showsNames: Bool
    let pictures: DealPictures
    /// The marble beside the board: the title screen's column; none inside a list that has its own margins.
    var sideInset: CGFloat = HomeColumn.inset
    /// A bag came on screen.
    let shown: (DealShelfItem) -> Void
    let open: (DealShelfItem) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The room "Werbung" needs under a bag, so a slot is never narrower than its label.
    @ScaledMetric(relativeTo: .caption) private var labelWidth: CGFloat = 76
    @ScaledMetric(relativeTo: .caption) private var labelHeight: CGFloat = 26

    private var layout: HomeShelfBoardLayout {
        HomeShelfBoardLayout(
            bagsPerBoard: bagsPerBoard, content: .bags(items.count), columnWidth: columnWidth, screenHeight: screenHeight,
            isAccessibilitySize: dynamicTypeSize.isAccessibilitySize
        )
    }

    var body: some View {
        let layout = layout
        let slot = max(layout.bagWidth, labelWidth, HomeShelfBoardLayout.minimumTarget)
        let count = CGFloat(items.count)
        let needed = 2 * layout.endInset + count * slot + max(0, count - 1) * layout.tileGap
        let width = max(columnWidth, needed)
        let height = layout.boardHeight + labelHeight
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: layout.tileGap) {
                ForEach(items) { item in
                    bag(item, layout: layout, slot: slot)
                }
            }
            .padding(.leading, layout.endInset)
            .frame(width: width, height: height, alignment: .topLeading)
            .background(alignment: .topLeading) {
                layer(Theme.Art.shelfBack, width: width, top: layout.backTop, height: layout.backHeight)
            }
            .overlay(alignment: .topLeading) {
                layer(Theme.Art.shelfFront, width: width, top: layout.frontTop, height: layout.frontHeight)
            }
            .padding(.horizontal, sideInset)
        }
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .frame(height: height)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(L10n.homeShelfSpoken))
        .accessibilityIdentifier("deal-shelf")
    }

    private func layer(_ name: String, width: CGFloat, top: CGFloat, height: CGFloat) -> some View {
        Image(decorative: name)
            .resizable()
            .frame(width: width, height: height)
            .offset(y: top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// "Werbung" first, then who and what (the merchant's own words).
    private func spoken(_ item: DealShelfItem) -> String {
        L10n.dealsBagSpoken(item.bag.brand, item.bag.productName)
    }

    private func bag(_ item: DealShelfItem, layout: HomeShelfBoardLayout, slot: CGFloat) -> some View {
        Button {
            open(item)
        } label: {
            VStack(spacing: 0) {
                DealBagPicture(item: item, picture: pictures.pictures[item.bag.imageId], showsNames: showsNames)
                    .frame(width: layout.bagWidth, height: layout.bagHeight, alignment: .bottom)
                    .background(alignment: .topLeading) {
                        Image(decorative: Theme.Art.bagShadow)
                            .resizable()
                            .frame(width: layout.shadowSize.width, height: layout.shadowSize.height)
                            .offset(x: layout.shadowOffsetX, y: layout.shadowTop)
                    }
                // Under the board's front edge.
                Color.clear.frame(height: max(0, layout.boardHeight - layout.bagHeight))
                WerbungLabel()
                    .lineLimit(1)
                    .fixedSize()
                    .frame(height: labelHeight)
                    .zIndex(1)
            }
            .frame(width: slot)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: spoken(item)))
        .accessibilityIdentifier("deal-bag")
        .overlay(alignment: .topLeading) {
            DealPictureMarker(picture: pictures.pictures[item.bag.imageId])
        }
        .task(id: item.bag.imageId) {
            await pictures.load(item.bag.imageId)
        }
        .onAppear {
            shown(item)
        }
    }
}

/// The shelf where the title screen's Deals row stands: "Werbung" and "Deals" above at most twelve bags. A tap on a
/// bag or the shelf opens the Deals list, never the shop. Identifiers: `home-deals-shelf`, `home-deals-head`.
struct DealTitleShelf: View {
    /// Empty while the bags are read: the board keeps its height.
    let items: [DealShelfItem]
    let columnWidth: CGFloat
    let screenHeight: CGFloat
    let pictures: DealPictures
    let shown: (DealShelfItem) -> Void
    let open: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: HomeColumn.itemGap) {
            Button(action: open) {
                head
            }
            .buttonStyle(.plain)
            .padding(.horizontal, HomeColumn.inset)
            .accessibilityLabel(Text(verbatim: L10n.dealsRowSpoken))
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("home-deals-head")
            DealBagShelf(
                items: items,
                columnWidth: columnWidth,
                screenHeight: screenHeight,
                bagsPerBoard: HomeShelfBoardLayout.communityBagsPerBoard,
                showsNames: false,
                pictures: pictures,
                shown: shown,
                open: { _ in open() }
            )
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-deals-shelf")
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 4) {
            WerbungLabel()
            Text(L10n.dealsTitle)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, HomeColumn.contentPadding)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: HomeColumn.rowMinHeight, alignment: .leading)
        .homeRowPlate()
        .homeColumnMarker("home-deals-head")
        .contentShape(Rectangle())
    }
}

/// One bag's picture: cut out it stands on the shelf; else a small white card; while it loads or when it failed, the
/// stock bag. Decoration: the control around it speaks.
struct DealBagPicture: View {
    let item: DealShelfItem
    let picture: DealPicture?
    let showsNames: Bool

    var body: some View {
        content
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var content: some View {
        switch picture {
        case .cutOut(let image):
            Image(decorative: image, scale: 1)
                .resizable()
                .scaledToFit()
        case .card(let image):
            Image(decorative: image, scale: 1)
                .resizable()
                .scaledToFit()
                .padding(3)
                .background(Theme.pictureCard, in: RoundedRectangle(cornerRadius: 6))
        case .failed:
            placeholder
                .overlay {
                    if showsNames {
                        VStack(spacing: 2) {
                            Text(verbatim: item.bag.brand)
                                .font(.caption2.weight(.semibold))
                            Text(verbatim: item.bag.productName)
                                .font(.caption2)
                        }
                        .foregroundStyle(Theme.espresso)
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.4)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 16)
                    }
                }
        case nil:
            placeholder
                .opacity(0.35)
        }
    }

    private var placeholder: some View {
        Image(decorative: Theme.Art.bagCream)
            .resizable()
            .scaledToFit()
    }
}

/// UI tests only (a Debug build's UI-test launch): an element that says how a bag's picture is drawn.
private struct DealPictureMarker: View {
    let picture: DealPicture?

    var body: some View {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument) {
            Color.clear
                .frame(width: 1, height: 1)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityIdentifier("deal-picture-\(name)")
        }
        #endif
    }

    private var name: String {
        switch picture {
        case .cutOut: "cutout"
        case .card: "card"
        case .failed: "failed"
        case nil: "loading"
        }
    }
}

/// The detail of a tapped bag: "Werbung", the merchant's product name and brand (verbatim, no markdown, no links), the
/// deal and "Open product". No price. Identifiers: `deal-product`, `deal-brand`, `deal-product-open`, `deal-bag-close`.
struct DealBagDetail: View {
    let item: DealShelfItem
    let pictures: DealPictures
    let locale: Locale
    let onOpen: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 8) {
                        DealBagPicture(item: item, picture: pictures.pictures[item.bag.imageId], showsNames: false)
                            .frame(maxWidth: .infinity)
                            .frame(height: 220)
                        Text(verbatim: item.bag.productName)
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(Theme.textPrimary)
                            .accessibilityAddTraits(.isHeader)
                            .accessibilityIdentifier("deal-product")
                        Text(verbatim: item.bag.brand)
                            .secondaryText()
                            .accessibilityIdentifier("deal-brand")
                        Text(verbatim: item.deal.title)
                            .font(.headline)
                            .foregroundStyle(Theme.textPrimary)
                            .accessibilityIdentifier("deal-bag-title")
                        DealTerms(deal: item.deal, locale: locale)
                        Button(action: onOpen) {
                            Text(L10n.dealsProductOpen)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.prominent)
                        .accessibilityHint(Text(L10n.dealsProductOpenHint))
                        .accessibilityIdentifier("deal-product-open")
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .offerCard(.dealsEntry)
                }
                .cardRow()
                Section {
                    OfferCommissionNote(identifier: "deal-bag-note")
                }
                .cardRow()
            }
            .listSectionSpacing(.compact)
            .marbleScreen()
            .navigationTitle(Text(L10n.dealsTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.dealsBagClose)
                    }
                    .accessibilityIdentifier("deal-bag-close")
                }
            }
        }
        .task(id: item.bag.imageId) {
            await pictures.load(item.bag.imageId)
        }
    }
}
