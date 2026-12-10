import SwiftUI

/// The "New today" section of the title screen (M7-T102, ADR 0073 point 5): a header and up to three bag cards, between
/// the nearby strips and Explore. Not shown at all (no header, no frame) while the model has no cards. A card is a plain
/// button that opens the coffee page; it has no rating, count, date, menu or swipe action, because it is not a bag.
/// Identifiers: `home-new-today-header`, `home-new-today-card`.
struct NewTodaySection: View {
    let model: NewTodayModel
    let pictures: CataloguePictureLoader?
    /// The bag looks made from the cards' pictures (M7-T108).
    let looks: NewTodayLooks
    /// The loading gate's phase of the section (M14-T48): held behind an empty place of its height until the day's
    /// coffees are in.
    var phase: HomeSectionPhase = .shown
    var screenWidth: CGFloat = 0
    var screenHeight: CGFloat = 0
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .footnote) private var heldCardsHeight: CGFloat = 150

    var body: some View {
        let cards = model.cards
        if phase == .placeholder {
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header-held")
                    .hidden()
                    .accessibilityHidden(true)
                    .homeRow(above: .block)
                HomePlaceholder(height: heldCardsHeight)
                    .homeRow(above: .item)
            }
        } else if !cards.isEmpty {
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header")
                    .homeRow(above: .block)
                cardsRow(cards)
                    .homeRow(above: .item)
            }
        }
    }

    /// Side by side at normal text sizes; stacked at accessibility sizes, where a third of the width is too narrow.
    @ViewBuilder
    private func cardsRow(_ cards: [NewTodayCard]) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(spacing: HomeColumn.tileGap) {
                ForEach(cards) { card in
                    cardButton(card)
                }
            }
        } else {
            HStack(alignment: .top, spacing: HomeColumn.tileGap) {
                ForEach(cards) { card in
                    cardButton(card)
                }
                // With fewer than three, the cards keep the width of a third each.
                ForEach(0..<(NewTodayModel.maximumCards - cards.count), id: \.self) { _ in
                    Color.clear
                        .frame(maxWidth: .infinity)
                        .accessibilityHidden(true)
                }
            }
        }
    }

    private func cardButton(_ card: NewTodayCard) -> some View {
        Button {
            rootPath?.wrappedValue.append(NewTodayRoute(coffeeID: card.id))
        } label: {
            NewTodayCardView(card: card, choice: looks.choice(for: card), photo: looks.photo(for: card))
                .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: card.spokenLabel))
        .accessibilityIdentifier("home-new-today-card")
        // The look is made when the card appears, and tried again when it appears again after a failure.
        .task(id: card.imageID) {
            await looks.load(card.imageID, read: pictureReader)
        }
        .overlay(alignment: .topLeading) {
            lookMarker(card)
        }
        .overlay(alignment: .topTrailing) {
            // UI tests only: which label the card's bag is drawn with (never an empty one).
            BagFigureMarker(choice: looks.choice(for: card), hasPhoto: looks.photo(for: card) != nil, prefix: "home-new-today")
        }
    }

    private var pictureReader: NewTodayLooks.ReadPicture? {
        guard let pictures else {
            return nil
        }
        return { imageID in
            await pictures.data(for: imageID)
        }
    }

    /// UI tests only (a Debug build's UI-test launch): an element that says a card is drawn with its look. The bag
    /// picture itself is decoration and stays hidden from VoiceOver.
    @ViewBuilder
    private func lookMarker(_ card: NewTodayCard) -> some View {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains(UITestLaunch.argument), looks.choice(for: card).look != nil {
            Color.clear
                .frame(width: 1, height: 1)
                .allowsHitTesting(false)
                .accessibilityElement()
                .accessibilityIdentifier("home-new-today-look")
        }
        #endif
    }
}

/// One card: a bag as the shelf draws it (`BagFigure`, M7-T108) above the coffee's name and the roaster. The bag looks
/// like the coffee's own package once the look is made from its picture: the package's colour with its front on it,
/// or, where no front could be cut, with the whole picture where the label is (M7-T111; never an empty cream label,
/// never a bare coloured bag). Where the look is poor it is the stock bag with the whole picture on it. It is the
/// bare stock bag only while the picture loads, when there is none and when it cannot be read. CoffeeDB text,
/// verbatim; the bag is decoration and hidden from VoiceOver.
struct NewTodayCardView: View {
    static let artHeight: CGFloat = 72
    let card: NewTodayCard
    let choice: BagGraphicChoice
    /// The coffee's whole picture, where the bag has no front to show (`NewTodayLooks.photo(for:)`).
    var photo: CGImage? = nil
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(HStackLayout(alignment: .center, spacing: 12))
            : AnyLayout(VStackLayout(alignment: .center, spacing: 6))
        layout {
            art
            texts
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .top)
        .themeCard(cornerRadius: HomeColumn.cornerRadius)
        .contentShape(RoundedRectangle(cornerRadius: HomeColumn.cornerRadius, style: .continuous))
    }

    /// The bag, `artHeight` high, with the proportions of a bag of the shelf; no name or score on it.
    private var art: some View {
        let scene = HomeSceneLayout.Scene.self
        let layout = HomeSceneLayout(bagWidth: NewTodayCardView.artHeight * CGFloat(scene.tileWidth / scene.tileHeight))
        return BagFigure(choice: choice, layout: layout, photo: photo)
            .accessibilityHidden(true)
    }

    private var texts: some View {
        let alignment: HorizontalAlignment = dynamicTypeSize.isAccessibilitySize ? .leading : .center
        return VStack(alignment: alignment, spacing: 2) {
            Text(verbatim: card.coffeeName)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 3)
                .fixedSize(horizontal: false, vertical: true)
            Text(verbatim: card.roasterName)
                .font(.caption)
                .secondaryText()
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .multilineTextAlignment(dynamicTypeSize.isAccessibilitySize ? .leading : .center)
        .frame(maxWidth: .infinity, alignment: dynamicTypeSize.isAccessibilitySize ? .leading : .center)
    }
}

/// What a card's page shows when the day's answer is no longer held (M7-T102): one line, no error.
struct NewTodayGoneScreen: View {
    var body: some View {
        List {
            Section {
                Text(L10n.homeNewTodayGone)
                    .foregroundStyle(Theme.textPrimary)
                    .accessibilityIdentifier("home-new-today-gone")
            }
            .surfaceRow()
        }
        .marbleScreen()
    }
}
