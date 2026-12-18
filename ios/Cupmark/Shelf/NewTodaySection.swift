import SwiftUI

/// The "Highlight of the day" section of the title screen (was "New today", M7-T102, ADR 0073 point 5): a header and up
/// to three bags standing on a shelf (M14-T49, `docs/design/home-shelf-boards.md`), between the nearby strips and
/// Community. Not shown at all (no header, no board) while the model has no cards. A bag is a plain button that opens
/// the coffee page; its label carries the coffee's name, and no score, count, date, menu or swipe action, because it is
/// not a bag of the person's shelf. Identifiers: `home-new-today-header`, `home-new-today-shelf`, `home-new-today-card`.
struct NewTodaySection: View {
    let model: NewTodayModel
    let pictures: CataloguePictureLoader?
    /// The bag looks made from the coffees' pictures (M7-T108).
    let looks: NewTodayLooks
    /// The loading gate's phase of the section (M14-T48): held behind an empty place of its height until the day's
    /// coffees are in.
    var phase: HomeSectionPhase = .shown
    var screenWidth: CGFloat = 0
    var screenHeight: CGFloat = 0
    /// A free or expired person after a 403 (ADR 0093 point 6): one locked card in place of the coffees, the app's own line
    /// and stock bag art, opening the paywall. Identifier: `teaser-highlight`.
    var showsTeaser = false
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // Every card at once, like any bag; a candidate whose look settled as unusable is left out (M7-T146).
        let cards = looks.visible(model.cards)
        if showsTeaser {
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header")
                    .homeRow(above: .block)
                CoffeeDBHighlightTeaserCard()
                    .homeRow(above: .item)
            }
        } else if phase == .placeholder {
            // The board's exact height, empty (M14-T48): three bags, as the day has.
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header-held")
                    .hidden()
                    .accessibilityHidden(true)
                    .homeRow(above: .block)
                HomePlaceholder(height: layout(.bags(NewTodayModel.maximumCards)).boardHeight)
                    .homeRow(above: .item, horizontal: 0)
            }
        } else if model.state == .loading || model.state == .waiting {
            // Never silently empty (M14-T78): the board's place carries a skeleton while the day's coffees are fetched,
            // and a calm line when every try failed; the same height as the board, so the coffees replace it without a
            // jump.
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header")
                    .homeRow(above: .block)
                HighlightPlaceholderBoard(layout: layout(.bags(NewTodayModel.maximumCards)), isWaiting: model.state == .waiting)
                    .homeRow(above: .item, horizontal: 0)
            }
        } else if !cards.isEmpty {
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header")
                    .homeRow(above: .block)
                HomeShelfBoard(
                    layout: layout(.bags(cards.count)),
                    bags: cards.map(NewTodaySection.item),
                    looks: looks,
                    prefix: "home-new-today",
                    bagIdentifier: "home-new-today-card",
                    read: pictureReader
                ) { item in
                    rootPath?.wrappedValue.append(NewTodayRoute(coffeeID: item.id))
                }
                .homeRow(above: .item, horizontal: 0)
            }
        }
    }

    private func layout(_ content: HomeShelfBoardContent) -> HomeShelfBoardLayout {
        HomeShelfBoardLayout(
            bagsPerBoard: HomeShelfBoardLayout.highlightBagsPerBoard,
            content: content,
            columnWidth: screenWidth - 2 * HomeColumn.inset,
            screenHeight: screenHeight,
            isAccessibilitySize: dynamicTypeSize.isAccessibilitySize
        )
    }

    /// A card as a bag of the board: the coffee's name on the label, no score, VoiceOver's "coffee, roaster, highlight
    /// of the day" as before.
    static func item(_ card: NewTodayCard) -> HomeShelfBagItem {
        HomeShelfBagItem(
            id: card.id,
            title: card.coffeeName,
            score: nil,
            imageID: card.imageID,
            artName: card.artName,
            spokenLabel: card.spokenLabel
        )
    }

    private var pictureReader: NewTodayLooks.ReadPicture? {
        guard let pictures else {
            return nil
        }
        return { imageID in
            await pictures.data(for: imageID)
        }
    }
}

/// The Highlight's place while its coffees are fetched (a skeleton: three bag shapes) or when every try failed (a calm
/// line), as high as the board (M14-T78). Identifiers: `home-new-today-skeleton`, `home-new-today-waiting`.
struct HighlightPlaceholderBoard: View {
    let layout: HomeShelfBoardLayout
    let isWaiting: Bool

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(0..<NewTodayModel.maximumCards, id: \.self) { index in
                let frame = layout.bagFrame(index: index)
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Theme.surface.opacity(isWaiting ? 0.35 : 0.6))
                    .frame(width: frame.width, height: frame.height)
                    .offset(x: frame.minX, y: frame.minY)
            }
            if isWaiting {
                Text(L10n.homeNewTodayWaiting)
                    .font(.subheadline)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(Theme.textSecondary)
                    .frame(maxWidth: .infinity)
                    .frame(height: layout.bagHeight)
                    .padding(.horizontal, HomeColumn.inset)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .frame(height: layout.boardHeight, alignment: .top)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(isWaiting ? Text(L10n.homeNewTodayWaiting) : Text(L10n.homeNewTodayLoading))
        .accessibilityIdentifier(isWaiting ? "home-new-today-waiting" : "home-new-today-skeleton")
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
