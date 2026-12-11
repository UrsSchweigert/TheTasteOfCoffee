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
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // The usable cards (M14-T58): a good look or a look still pending; a card that settled unusable is replaced by the next.
        let cards = looks.visible(model.candidates, limit: NewTodayModel.maximumCards)
        if phase == .placeholder {
            // The board's exact height, empty (M14-T48): three bags, as the day has.
            Section {
                HomeSectionHead(title: L10n.homeNewTodayHeader, identifier: "home-new-today-header-held")
                    .hidden()
                    .accessibilityHidden(true)
                    .homeRow(above: .block)
                HomePlaceholder(height: layout(.bags(NewTodayModel.maximumCards)).boardHeight)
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
