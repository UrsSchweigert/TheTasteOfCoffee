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
    let onOpenBag: (UUID) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .body) private var tileWidth: CGFloat = 136

    var body: some View {
        VStack(spacing: 10) {
            ZStack {
                VStack(spacing: 0) {
                    tiles
                    shelfBoard
                }
                if model.isPaged {
                    arrows
                }
            }
            if model.isPaged {
                dots
            }
        }
    }

    // MARK: - Tiles

    private var tiles: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .bottom, spacing: 16) {
                ForEach(model.items) { item in
                    tile(item)
                        .id(item)
                }
            }
            .scrollTargetLayout()
            .padding(.horizontal, 28)
        }
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $model.selection)
        .scrollClipDisabled()
        .frame(height: tileWidth * 1.3)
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
            Button {
                onOpenBag(id)
            } label: {
                bagTile(title: title)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(Text(verbatim: title))
            .accessibilityHint(Text(L10n.homeBagTileHint))
            .accessibilityIdentifier("home-bag-tile")
        }
    }

    private var scanTile: some View {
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
        .frame(width: tileWidth, height: tileWidth * 1.15)
        .themeCard(cornerRadius: 24)
        .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
    }

    private func bagTile(title: String) -> some View {
        ZStack {
            BagShape()
                .fill(Theme.accent)
            Text(verbatim: title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
                .lineLimit(4)
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(Theme.surface, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .padding(.horizontal, 14)
                .padding(.top, 18)
        }
        .frame(width: tileWidth, height: tileWidth * 1.25)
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

    private var arrows: some View {
        HStack {
            arrow(systemName: "chevron.left", label: L10n.homeCarouselPrevious, identifier: "home-carousel-previous", isEnabled: model.canGoPrevious) {
                move { model.goPrevious() }
            }
            Spacer(minLength: 0)
            arrow(systemName: "chevron.right", label: L10n.homeCarouselNext, identifier: "home-carousel-next", isEnabled: model.canGoNext) {
                move { model.goNext() }
            }
        }
        .padding(.horizontal, 2)
    }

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
