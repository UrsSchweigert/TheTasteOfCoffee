import SwiftUI

/// The bags of the deals on the app's wooden shelf (ADR 0122): the title shelf's back, each bag with its shadow, the
/// front, and the label under each bag: "Werbung" in the Deals list; on the title screen the product name, the saving
/// on the bag and "Affiliate link". The height follows from the layout and the text size alone, so a picture that loads
/// or fails never moves anything. Scrolls sideways when the bags need more than the column. Identifiers: `deal-shelf`,
/// and `deal-bag` per bag.
struct DealBagShelf: View {
    let items: [DealShelfItem]
    let columnWidth: CGFloat
    let screenHeight: CGFloat
    let bagsPerBoard: Int
    /// The title screen's shelf. A failed picture's placeholder shows name and brand only in the Deals list.
    var isTitle = false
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
    /// The same for "Affiliate link" on the title screen.
    @ScaledMetric(relativeTo: .caption2) private var affiliateWidth: CGFloat = 90
    @Environment(\.locale) private var locale

    private var layout: HomeShelfBoardLayout {
        HomeShelfBoardLayout(
            bagsPerBoard: bagsPerBoard, content: .bags(items.count), columnWidth: columnWidth, screenHeight: screenHeight,
            isAccessibilitySize: dynamicTypeSize.isAccessibilitySize
        )
    }

    var body: some View {
        let layout = layout
        let room = columnWidth - 2 * layout.endInset
        let label = isTitle ? min(affiliateWidth, room) : labelWidth
        let slot = max(layout.bagWidth, label, HomeShelfBoardLayout.minimumTarget)
        let count = CGFloat(items.count)
        let needed = 2 * layout.endInset + count * slot + max(0, count - 1) * layout.tileGap
        let width = max(columnWidth, needed)
        // Sizes the shelf before any bag is there.
        VStack(spacing: 0) {
            Color.clear.frame(height: layout.boardHeight)
            if isTitle {
                titleFooter(productName: " ", slot: slot)
                    .hidden()
                    .accessibilityHidden(true)
            } else {
                Color.clear.frame(height: labelHeight)
            }
        }
        .frame(maxWidth: .infinity)
        .overlay(alignment: .topLeading) {
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: layout.tileGap) {
                    ForEach(items) { item in
                        bag(item, layout: layout, slot: slot)
                    }
                }
                .padding(.leading, layout.endInset)
                .frame(width: width, alignment: .topLeading)
                .frame(maxHeight: .infinity, alignment: .top)
                .background(alignment: .topLeading) {
                    layer(Theme.Art.shelfBack, width: width, top: layout.backTop, height: layout.backHeight)
                }
                .overlay(alignment: .topLeading) {
                    layer(Theme.Art.shelfFront, width: width, top: layout.frontTop, height: layout.frontHeight)
                }
                .padding(.horizontal, sideInset)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(L10n.homeShelfSpoken))
        .accessibilityIdentifier("deal-shelf")
    }

    private func titleFooter(productName: String, slot: CGFloat) -> some View {
        VStack(spacing: 2) {
            // The merchant's own words.
            Text(verbatim: productName)
                .font(.caption2)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .lineLimit(2, reservesSpace: true)
                .truncationMode(.tail)
            AffiliateLabel()
        }
        .padding(.top, 2)
        .frame(width: slot)
    }

    private func layer(_ name: String, width: CGFloat, top: CGFloat, height: CGFloat) -> some View {
        Image(decorative: name)
            .resizable()
            .frame(width: width, height: height)
            .offset(y: top)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// The label first ("Werbung", on the title screen "Affiliate link"), then who and what (the merchant's own words)
    /// and there the saving.
    private func spoken(_ item: DealShelfItem) -> String {
        guard isTitle else {
            return L10n.dealsBagSpoken(item.bag.brand, item.bag.productName)
        }
        var parts = [L10n.dealsAffiliateSpoken, item.bag.brand, item.bag.productName]
        if let saving = item.saving {
            parts.append(L10n.dealsBagSavingSpoken(percent(saving)))
        }
        return parts.joined(separator: ", ")
    }

    private func percent(_ saving: Double) -> String {
        saving.formatted(.number.precision(.fractionLength(0...2)).locale(locale))
    }

    private func bag(_ item: DealShelfItem, layout: HomeShelfBoardLayout, slot: CGFloat) -> some View {
        Button {
            open(item)
        } label: {
            VStack(spacing: 0) {
                DealBagPicture(item: item, picture: pictures.pictures[item.bag.imageId], showsNames: !isTitle)
                    .frame(width: layout.bagWidth, height: layout.bagHeight, alignment: .bottom)
                    .background(alignment: .topLeading) {
                        Image(decorative: Theme.Art.bagShadow)
                            .resizable()
                            .frame(width: layout.shadowSize.width, height: layout.shadowSize.height)
                            .offset(x: layout.shadowOffsetX, y: layout.shadowTop)
                    }
                    .overlay(alignment: .topTrailing) {
                        if isTitle, let saving = item.saving {
                            SavingMarker(text: L10n.dealsBagSaving(percent(saving)))
                                .frame(maxWidth: layout.bagWidth, alignment: .trailing)
                        }
                    }
                // Under the board's front edge.
                Color.clear.frame(height: max(0, layout.boardHeight - layout.bagHeight))
                if isTitle {
                    titleFooter(productName: item.bag.productName, slot: slot)
                } else {
                    WerbungLabel()
                        .lineLimit(1)
                        .fixedSize()
                        .frame(height: labelHeight)
                        .zIndex(1)
                }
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

/// One shelf where the title screen's Deals row stands: at most three bags under a head, "Deals" or "Roaster of the
/// month". A tap on a bag opens its detail, a tap elsewhere on the shelf the Deals list;
/// neither opens the shop. Identifiers: `home-deals-shelf` with `home-deals-head`, or `home-roaster-shelf` with `home-roaster-head`.
struct DealTitleShelf: View {
    enum Kind {
        case deals
        case roaster
    }

    let kind: Kind
    /// Empty while the bags are read: the board and the head keep their height.
    let items: [DealShelfItem]
    let columnWidth: CGFloat
    let screenHeight: CGFloat
    let pictures: DealPictures
    let shown: (DealShelfItem) -> Void
    let openBag: (DealShelfItem) -> Void
    let openDeals: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: HomeColumn.itemGap) {
            head
            DealBagShelf(
                items: items,
                columnWidth: columnWidth,
                screenHeight: screenHeight,
                bagsPerBoard: HomeShelfBoardLayout.highlightBagsPerBoard,
                isTitle: true,
                pictures: pictures,
                shown: shown,
                open: openBag
            )
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: openDeals)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(title))
        .accessibilityIdentifier(kind == .roaster ? "home-roaster-shelf" : "home-deals-shelf")
    }

    private var title: LocalizedStringKey {
        kind == .roaster ? L10n.dealsRoasterHead : L10n.dealsTitle
    }

    private var head: some View {
        Text(title)
            .font(.headline)
            .foregroundStyle(Theme.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, HomeColumn.inset + HomeColumn.contentPadding)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(kind == .roaster ? "home-roaster-head" : "home-deals-head")
    }
}

/// The label "Affiliate link" under a bag of the title screen's shelf; wraps rather than being cut.
private struct AffiliateLabel: View {
    var body: some View {
        Text(L10n.dealsAffiliateLabel)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(Theme.textPrimary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Theme.formBackground, in: Capsule())
    }
}

/// "−10%" on a bag. Decoration: the bag speaks the saving.
private struct SavingMarker: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .font(.caption.weight(.bold))
            .foregroundStyle(Theme.onAccent)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Theme.accent, in: Capsule())
            .accessibilityHidden(true)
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

/// What "Add to Shelf" on a bag's detail ends with (ADR 0124 point 2). The caller closes the sheet, then shows the bag.
enum DealBagAddResult: Equatable, Sendable {
    /// The bag was saved: the title screen shows it with the effect of a new bag.
    case added(UUID)
    /// "On your shelf": the person's current bag of the same barcode is opened.
    case opened(UUID)
}

/// "Add to Shelf" on a bag's detail: where the bag goes and what the caller does once it is there.
struct DealBagAdd {
    let context: DealAddContext
    let finish: @MainActor (DealBagAddResult) -> Void
}

/// The detail of a tapped bag: "Werbung", the merchant's product name and brand (verbatim, no markdown, no links), the
/// deal, "Open product" and "Add to Shelf" (ADR 0124), which reads "On your shelf" while a current bag of the same barcode
/// is on the shelf. No price. Identifiers: `deal-product`, `deal-brand`, `deal-product-open`, `deal-bag-add`,
/// `deal-bag-on-shelf`, `deal-bag-close`.
struct DealBagDetail: View {
    let item: DealShelfItem
    let pictures: DealPictures
    let locale: Locale
    /// "More deals", only on the sheet the title screen opens.
    var onMore: (() -> Void)?
    /// "Add to Shelf"; nil hides it (no account's store or no API).
    var add: DealBagAdd?
    let onOpen: () -> Void
    @Environment(\.dismiss) private var dismiss
    /// The current bag of the same barcode, for "On your shelf".
    @State private var shelfBag: UUID?
    /// The add flow is pushed.
    @State private var isAdding = false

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
                        if let add {
                            shelfButton(add)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .offerCard(.dealsEntry)
                }
                .cardRow()
                if let onMore {
                    Section {
                        Button(action: onMore) {
                            Text(L10n.dealsBagMore)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.compactAction)
                        .accessibilityIdentifier("deal-more")
                    }
                    .cardRow()
                }
                Section {
                    OfferCommissionNote(identifier: "deal-bag-note")
                }
                .cardRow()
            }
            .listSectionSpacing(.compact)
            .marbleScreen()
            .navigationTitle(Text(L10n.dealsTitle))
            .navigationBarTitleDisplayMode(.inline)
            // Not inside the list: a destination in a lazy container is not always found.
            .navigationDestination(isPresented: $isAdding) {
                addFlow
            }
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
        .onAppear {
            readShelfBag()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: add?.context.store)) { _ in
            readShelfBag()
        }
    }

    @ViewBuilder
    private func shelfButton(_ add: DealBagAdd) -> some View {
        if let shelfBag {
            Button {
                add.finish(.opened(shelfBag))
            } label: {
                Label {
                    Text(L10n.dealsBagOnShelf)
                } icon: {
                    Image(systemName: "checkmark.circle")
                        .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.compactAction)
            .accessibilityHint(Text(L10n.dealsBagOnShelfHint))
            .accessibilityIdentifier("deal-bag-on-shelf")
        } else {
            Button {
                isAdding = true
            } label: {
                Text(L10n.dealsBagAdd)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.compactAction)
            .accessibilityHint(Text(L10n.dealsBagAddHint))
            .accessibilityIdentifier("deal-bag-add")
        }
    }

    @ViewBuilder
    private var addFlow: some View {
        if let add {
            DealAddFlowView(
                fill: DealBagFill(bag: item.bag),
                barcode: item.bag.barcode.flatMap(CanonicalBarcode.init),
                context: add.context,
                pictures: pictures,
                onSaved: { localID in add.finish(.added(localID)) }
            )
        }
    }

    private func readShelfBag() {
        shelfBag = add?.context.store.currentBag(barcode: item.bag.barcode)
    }
}
