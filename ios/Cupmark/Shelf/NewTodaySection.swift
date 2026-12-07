import SwiftUI

/// The "New today" section of the title screen (M7-T102, ADR 0073 point 5): a header and up to three bag cards, between
/// the nearby strips and Explore. Not shown at all (no header, no frame) while the model has no cards. A card is a plain
/// button that opens the coffee page; it has no rating, count, date, menu or swipe action, because it is not a bag.
/// Identifiers: `home-new-today-header`, `home-new-today-card`.
struct NewTodaySection: View {
    let model: NewTodayModel
    let pictures: CataloguePictureLoader?
    @Environment(\.rootNavigationPath) private var rootPath
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let cards = model.cards
        if !cards.isEmpty {
            Section {
                ThemeSectionHeader(title: L10n.homeNewTodayHeader, titleStyle: .title3, singleLine: true)
                    .accessibilityIdentifier("home-new-today-header")
                    .marbleRow(horizontal: 0)
                cardsRow(cards)
                    .marbleRow(horizontal: 16)
            }
        }
    }

    /// Side by side at normal text sizes; stacked at accessibility sizes, where a third of the width is too narrow.
    @ViewBuilder
    private func cardsRow(_ cards: [NewTodayCard]) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(spacing: 10) {
                ForEach(cards) { card in
                    cardButton(card)
                }
            }
        } else {
            HStack(alignment: .top, spacing: 10) {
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
            NewTodayCardView(card: card, pictures: pictures)
                .minimumTapTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: card.spokenLabel))
        .accessibilityIdentifier("home-new-today-card")
    }
}

/// One card: the shelf's bag picture (the coffee's own picture when it has one, a neutral tile while it loads) above the
/// coffee's name and the roaster. CoffeeDB text, verbatim; the pictures are decoration and hidden from VoiceOver.
struct NewTodayCardView: View {
    static let artHeight: CGFloat = 72
    let card: NewTodayCard
    let pictures: CataloguePictureLoader?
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
        .themeCard(cornerRadius: 14)
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    @ViewBuilder
    private var art: some View {
        if card.imageID != nil {
            CataloguePictureView(imageID: card.imageID, loader: pictures, style: .tile)
                .frame(height: NewTodayCardView.artHeight)
        } else {
            Image(decorative: card.artName)
                .resizable()
                .scaledToFit()
                .frame(height: NewTodayCardView.artHeight)
                .accessibilityHidden(true)
        }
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
