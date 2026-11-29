import SwiftUI

/// The shelf carousel of the title screen (M2-T55): the scan tile first, then a tile per bag, on
/// a shelf, with previous and next arrows and page dots.
///
/// - Swipe scrolls and snaps to a tile (`scrollTargetBehavior(.viewAligned)`); the arrows move
///   one tile; neither is required. For VoiceOver the page dots are one adjustable element
///   ("Shelf pages, 2 of 5": swipe up or down to change the page), and every tile is a button of
///   its own, so each can be reached without the arrows.
/// - Reduce Motion: the arrows and the adjustable action change the page without animation.
/// - The tiles grow with Dynamic Type; the bag's name wraps.
/// - Nothing here is typed. A bag's name is untrusted Open Food Facts text: `Text(verbatim:)`.
///
/// Identifiers: the scan tile keeps `shelf-scan`; a bag tile is `home-bag-tile`; the arrows are
/// `home-carousel-previous` and `home-carousel-next`; the dots `home-carousel-pages`.
struct HomeCarouselView: View {
    @Bindable var model: HomeCarouselModel
    let rows: [ShelfRow]
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let onScan: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .body) private var tileWidth: CGFloat = 136

    /// Space before the first tile and the gap between tiles.
    private static let margin: CGFloat = 12
    private static let spacing: CGFloat = 16

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 0) {
                if model.isPaged {
                    arrow(systemName: "chevron.left", label: L10n.homeCarouselPrevious, identifier: "home-carousel-previous", isEnabled: model.canGoPrevious) {
                        move { model.goPrevious() }
                    }
                }
                VStack(spacing: 0) {
                    tiles
                    shelfBoard
                }
                if model.isPaged {
                    arrow(systemName: "chevron.right", label: L10n.homeCarouselNext, identifier: "home-carousel-next", isEnabled: model.canGoNext) {
                        move { model.goNext() }
                    }
                }
            }
            if model.isPaged {
                dots
            }
        }
    }

    // MARK: - Tiles

    /// A tile's width: the scaled width, but at most 60% of the scroll view, so one tile never
    /// fills the screen at accessibility sizes.
    private func width(of length: CGFloat) -> CGFloat {
        min(tileWidth, length * 0.6)
    }

    /// Every tile can be swiped to the leading edge, the last ones too: after the last tile there
    /// is empty space as wide as the rest of the scroll view (`trailingSpace`), so the view
    /// aligned scrolling (and `scrollPosition(id:)`, which reports the leading tile) reaches
    /// each tile, and the selection, the dots and "Add Brew" agree with what is seen.
    private var tiles: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Self.spacing) {
                HStack(alignment: .bottom, spacing: Self.spacing) {
                    ForEach(model.items) { item in
                        tile(item)
                            .id(item)
                    }
                }
                .scrollTargetLayout()
                trailingSpace
            }
        }
        .contentMargins(.leading, Self.margin, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $model.selection)
        .scrollClipDisabled()
    }

    /// Empty space after the last tile: the container's length minus a tile and a gap. The
    /// `length` of `containerRelativeFrame` already excludes the scroll view's content margin
    /// (the leading 12 pt), so the margin is not subtracted again: with the last tile at the
    /// leading margin, nothing is left to scroll.
    private var trailingSpace: some View {
        Color.clear
            .frame(height: 1)
            .containerRelativeFrame(.horizontal) { length, _ in
                max(0, length - width(of: length) - Self.spacing)
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private func tile(_ item: HomeCarouselItem) -> some View {
        switch item {
        case .scan:
            Button(action: onScan) {
                scanTile
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityIdentifier("shelf-scan")
        case .bag(let id):
            let title = rows.first { $0.id == id }?.bean.title(vocabulary: vocabulary, language: language) ?? ""
            // A value link to the entry screen (registered at the stack root in `ShelfScreen`),
            // plain so it takes no tint and no chevron; inside the scroll view of the carousel it
            // does not take the list row's tap.
            NavigationLink(value: ShelfEntryRoute(localID: id)) {
                bagTile(title: title)
                    .minimumTapTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Text(verbatim: title))
            .accessibilityHint(Text(L10n.homeBagTileHint))
            .accessibilityIdentifier("home-bag-tile")
        }
    }

    private var scanTile: some View {
        ZStack {
            // Sets the least height (the tile's shape); the label can make it taller.
            Color.clear
                .aspectRatio(1 / 1.15, contentMode: .fit)
            scanLabel
        }
        .containerRelativeFrame(.horizontal) { length, _ in
            width(of: length)
        }
        .themeCard(cornerRadius: 24)
        .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private var scanLabel: some View {
        VStack(spacing: 10) {
            Image(systemName: "barcode.viewfinder")
                .font(.system(size: 44, weight: .regular))
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
            Text(L10n.rootScanBag)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
    }

    /// The bag's name wraps and grows the tile at large text sizes instead of being cut off.
    private func bagTile(title: String) -> some View {
        ZStack {
            Color.clear
                .aspectRatio(1 / 1.25, contentMode: .fit)
            Text(verbatim: title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .padding(.horizontal, 14)
                .padding(.top, 22)
                .padding(.bottom, 12)
        }
        .background {
            BagShape()
                .fill(Theme.accent)
        }
        .containerRelativeFrame(.horizontal) { length, _ in
            width(of: length)
        }
        .contentShape(Rectangle())
    }

    /// The board the tiles stand on. Decorative.
    private var shelfBoard: some View {
        RoundedRectangle(cornerRadius: 6, style: .continuous)
            .fill(Theme.accent)
            .frame(height: 10)
            .padding(.horizontal, 4)
            .accessibilityHidden(true)
    }

    // MARK: - Arrows and dots

    private func arrow(systemName: String, label: LocalizedStringKey, identifier: String, isEnabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .accessibilityHidden(true)
                .frame(width: 44, height: 44)
                .background(Theme.surface, in: Circle())
                .overlay {
                    Circle().strokeBorder(Theme.accent, lineWidth: 1)
                }
                .minimumTapTarget()
        }
        .buttonStyle(.borderless)
        .disabled(!isEnabled)
        .accessibilityLabel(Text(label))
        .accessibilityIdentifier(identifier)
    }

    /// Runs a page change without animation when Reduce Motion is on.
    private func move(_ change: () -> Void) {
        if reduceMotion {
            change()
        } else {
            withAnimation(.easeInOut(duration: 0.25)) {
                change()
            }
        }
    }

    private var dots: some View {
        HStack(spacing: 8) {
            ForEach(model.dots) { dot in
                Circle()
                    .fill(dot.isSelected ? Theme.textPrimary : Theme.textPrimary.opacity(0.35))
                    .frame(width: 8, height: 8)
            }
        }
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        // One element that VoiceOver adjusts: swipe up for the next page, down for the previous.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(L10n.homeCarouselPages))
        .accessibilityValue(Text(verbatim: L10n.homeCarouselPosition((model.selectedIndex + 1).formatted(), of: model.count.formatted())))
        .accessibilityHint(Text(L10n.homeCarouselAdjustHint))
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment:
                move { model.goNext() }
            case .decrement:
                move { model.goPrevious() }
            @unknown default:
                break
            }
        }
        .accessibilityIdentifier("home-carousel-pages")
    }
}
