import SwiftUI

/// The "Highlight of the day" section of the title screen (was "New today", M7-T102, ADR 0073 point 5): a header and up
/// to three bags standing on a shelf (M14-T49, `docs/design/home-shelf-boards.md`), between the nearby strips and
/// Community. Not shown at all (no header, no board, no space) while there is no coffee to show: during the first load
/// with nothing kept, after an empty answer and after failed tries (`drawing`). A bag is a plain button that opens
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

    /// What the section draws.
    enum Drawing: Equatable {
        /// Nothing at all.
        case nothing
        /// The locked card of a person without paid access.
        case teaser
        /// The board's empty place while the loading gate holds a section that has coffees.
        case held
        /// The header and the bags.
        case cards
    }

    static func drawing(cardCount: Int, phase: HomeSectionPhase, showsTeaser: Bool) -> Drawing {
        if showsTeaser {
            return .teaser
        }
        if cardCount == 0 {
            return .nothing
        }
        return phase == .placeholder ? .held : .cards
    }

    var body: some View {
        // Every card at once, like any bag; a candidate whose look settled as unusable is left out (M7-T146).
        let cards = looks.visible(model.cards)
        let drawing = NewTodaySection.drawing(cardCount: cards.count, phase: phase, showsTeaser: showsTeaser)
        if drawing == .teaser {
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header")
                    .homeRow(above: .block)
                CoffeeDBHighlightTeaserCard()
                    .homeRow(above: .item)
            }
        } else if drawing == .held {
            // The board's exact height, empty (M14-T48): three bags, as the day has.
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header-held")
                    .hidden()
                    .accessibilityHidden(true)
                    .homeRow(above: .block)
                HomePlaceholder(height: layout(.bags(NewTodayModel.maximumCards)).boardHeight)
                    .homeRow(above: .item, horizontal: 0)
            }
        } else if drawing == .cards {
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
