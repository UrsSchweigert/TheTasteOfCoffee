import Combine
import SwiftUI

/// Pushes the brew photo gallery (M2-T43). A value route registered at the stack root
/// (`ShelfScreen`), pushed by the link of the title screen's photo section through the root path
/// (`rootNavigationPath`). It must stay a value route: a screen pushed with
/// `navigationDestination(isPresented:)` cannot push value links of its own (the gallery's cells).
struct BrewPhotoGalleryRoute: Hashable {}

/// Pushes the viewer of one brew photo (`BrewPhotoViewerScreen`, M2-T43b). Registered at the
/// stack root with the gallery's route (`ShelfScreen`).
struct BrewPhotoRoute: Hashable {
    /// The photo record's `localID`.
    let photoLocalID: UUID
}

/// The brew photo gallery (M2-T43, ADR 0033; the look of M2-T56c), reached from the "Galerie" link
/// of the title screen's photo section: every brew photo of the account, newest first, on the marble
/// in an adaptive grid of rounded tiles with a shadow (one column at accessibility text sizes,
/// `BrewPhotoGalleryLayout`). Two pick-list filters, method and bag, narrow it; they are `Surface`
/// chips in a wrapping flow (menus), no search box and no text field (invariant 1). Photos are read
/// from the device only, so it works offline; the tiles call no network.
///
/// The menus are the system's; the checkmark on the chosen entry is drawn by the system, not in the
/// accent colour. The count and the notes are small cards, because text never sits on the bare marble.
///
/// Taps to the gallery from the shelf: the gallery button (1). To one photo: the cell (2).
/// A method filter: the menu, the method (2 more).
struct BrewPhotoGalleryScreen: View {
    @State private var model: BrewPhotoGalleryModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.scenePhase) private var scenePhase
    @ScaledMetric(relativeTo: .body) private var cellMinimum: CGFloat = BrewPhotoGalleryLayout.baseMinimum

    init(store: AccountStore, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        _model = State(initialValue: BrewPhotoGalleryModel(store: store, vocabulary: vocabulary, language: language))
    }

    /// Adaptive columns: as many as fit; the minimum grows with the text size, and at an
    /// accessibility size there is one (`BrewPhotoGalleryLayout`).
    private var columns: [GridItem] {
        // The same rule as `BrewPhotoGalleryLayout.columnCount` (one column, else adaptive), kept here
        // as written; `ThemeScreensTests` states the parity.
        if dynamicTypeSize.isAccessibilitySize {
            return [GridItem(.flexible(), spacing: BrewPhotoGalleryLayout.spacing)]
        }
        return [GridItem(.adaptive(minimum: cellMinimum), spacing: BrewPhotoGalleryLayout.spacing)]
    }

    var body: some View {
        content
            .navigationTitle(Text(L10n.galleryTitle))
            .navigationBarTitleDisplayMode(.inline)
            .onAppear {
                model.reload()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    model.reload()
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
                model.reload()
            }
    }

    /// The marble behind the grid (M2-T56c). The states without photos are a card on the marble;
    /// text never sits on the bare marble, so the count and the "nothing matches" note are cards too.
    @ViewBuilder
    private var content: some View {
        if model.loadFailed {
            ThemeMessageCard(icon: Theme.Art.iconWarning, title: L10n.shelfStoreErrorTitle) {
                EmptyView()
            }
        } else if model.hasNoPhotos {
            ThemeMessageCard(icon: Theme.Art.iconGallery, title: L10n.galleryEmptyTitle) {
                Text(L10n.galleryEmptyMessage)
            }
            .accessibilityIdentifier("gallery-empty")
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    filters
                    summary
                    if model.items.isEmpty {
                        Text(L10n.galleryEmptyFiltered)
                            .foregroundStyle(Theme.textSecondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .themeCardPanel()
                            .accessibilityIdentifier("gallery-empty-filtered")
                    } else {
                        grid
                    }
                }
                .padding(BrewPhotoGalleryLayout.screenPadding)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .marbleScreen()
        }
    }

    // MARK: - Parts

    /// The count and the active filter: shown as one line ("Photos: 3"), read as "Brew photos"
    /// with only the number and the filter as its value ("3"), so the value changes with every
    /// filter and VoiceOver does not say "photos" twice. A small card, because it sits on the marble.
    private var summary: some View {
        Text(verbatim: model.summary)
            .font(.subheadline)
            .accentText()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: 16)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(L10n.gallerySummaryLabel))
            .accessibilityValue(Text(verbatim: model.spokenValue))
            .accessibilityIdentifier("gallery-count")
    }

    /// The filters are chips on `Surface` in a wrapping flow (`ThemeChipFlow`): side by side when
    /// they fit, one under the other at accessibility text sizes. "Clear" is a chip too.
    private var filters: some View {
        ThemeChipFlow(spacing: ThemeBlockMetrics.chipSpacing) {
            methodMenu
            bagMenu
            if model.hasFilter {
                ThemeChipButton(isSelected: false) {
                    model.clearFilters()
                } label: {
                    Text(L10n.galleryFilterClear)
                }
                .accessibilityIdentifier("gallery-filter-clear")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var methodMenu: some View {
        Menu {
            choice(L10n.galleryFilterAnyMethod, isSelected: model.methodFilter == nil, identifier: "gallery-method-any") {
                model.methodFilter = nil
            }
            ForEach(model.methodOptions, id: \.self) { method in
                choice(Text(verbatim: model.label(of: method)), isSelected: model.methodFilter == method, identifier: "gallery-method-option-\(method.rawValue)") {
                    model.methodFilter = method
                }
            }
        } label: {
            filterLabel(title: L10n.galleryFilterMethod, value: model.methodFilterTitle, anyTitle: L10n.galleryFilterAnyMethod)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(L10n.galleryFilterMethod))
        .accessibilityValue(model.methodFilterTitle.map { Text(verbatim: $0) } ?? Text(L10n.galleryFilterAnyMethod))
        .accessibilityIdentifier("gallery-method-filter")
    }

    private var bagMenu: some View {
        Menu {
            choice(L10n.galleryFilterAnyBag, isSelected: model.bagFilter == nil, identifier: "gallery-bag-any") {
                model.bagFilter = nil
            }
            ForEach(model.bags) { bag in
                choice(Text(verbatim: bag.title), isSelected: model.bagFilter == bag.id, identifier: "gallery-bag-option") {
                    model.bagFilter = bag.id
                }
            }
        } label: {
            filterLabel(title: L10n.galleryFilterBag, value: model.bagFilterTitle, anyTitle: L10n.galleryFilterAnyBag)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(L10n.galleryFilterBag))
        .accessibilityValue(model.bagFilterTitle.map { Text(verbatim: $0) } ?? Text(L10n.galleryFilterAnyBag))
        .accessibilityIdentifier("gallery-bag-filter")
    }

    private func choice(_ title: LocalizedStringKey, isSelected: Bool, identifier: String, action: @escaping () -> Void) -> some View {
        choice(Text(title), isSelected: isSelected, identifier: identifier, action: action)
    }

    /// One entry of a filter menu: a checkmark on the chosen one, which VoiceOver reads as
    /// selected.
    private func choice(_ title: Text, isSelected: Bool, identifier: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            if isSelected {
                Label {
                    title
                } icon: {
                    Image(systemName: "checkmark")
                        .accessibilityHidden(true)
                }
            } else {
                title
            }
        }
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
        .accessibilityIdentifier(identifier)
    }

    /// The menu's face, a chip: the filter's name and its choice. The choice of the bag filter is user
    /// data (the bean text and the purchase date), so neither text has a line limit or shrinks: they
    /// wrap (the flow measures the chip's height at its width). At an accessibility text size the name
    /// is above the choice, so the choice has the chip's whole width; a filter that is set has the
    /// thicker chip edge.
    private func filterLabel(title: LocalizedStringKey, value: String?, anyTitle: LocalizedStringKey) -> some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 6))
        return HStack(spacing: 8) {
            layout {
                Text(title)
                    .foregroundStyle(Theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Group {
                    if let value {
                        Text(verbatim: value)
                    } else {
                        Text(anyTitle)
                    }
                }
                .fontWeight(.semibold)
                .foregroundStyle(Theme.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
            }
            Image(systemName: "chevron.up.chevron.down")
                .font(.caption2)
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
        }
        .font(.subheadline)
        .multilineTextAlignment(.leading)
        .themeChip(isSelected: value != nil)
    }

    private var grid: some View {
        LazyVGrid(columns: columns, spacing: BrewPhotoGalleryLayout.spacing) {
            ForEach(model.items) { item in
                // A value link: the viewer is made only when it opens (registered at the root).
                NavigationLink(value: BrewPhotoRoute(photoLocalID: item.id)) {
                    BrewPhotoGalleryCell(url: item.fileURL)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: item.accessibilityLabel))
                .accessibilityIdentifier("gallery-photo")
            }
        }
        // A deleted photo goes and the tiles after it move up (M2-T112).
        .animatesRemovals(of: model.items.map(\.id))
    }
}

/// One square thumbnail of the grid. Its pixel size follows the cell's width and the display's
/// scale; a plain frame shows while it loads or when the file is missing.
struct BrewPhotoGalleryCell: View {
    let url: URL?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: BrewPhotoGalleryLayout.tileCornerRadius, style: .continuous)
        return Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                GeometryReader { proxy in
                    BrewPhotoGalleryThumbnail(url: url, side: proxy.size.width)
                }
            }
            .clipShape(shape)
            // The shadow of the title screen's tiles: soft, dark, a little below (drawing only,
            // it takes no touches).
            .shadow(
                color: Theme.espresso.opacity(BrewPhotoGalleryLayout.shadowOpacity),
                radius: BrewPhotoGalleryLayout.shadowRadius,
                x: 0,
                y: BrewPhotoGalleryLayout.shadowOffset
            )
            .contentShape(shape)
    }
}

/// The thumbnail of `url`, made off the main actor (`BrewPhotoThumbnails`) at `side` points
/// times the display scale, and tried again when the app becomes active.
struct BrewPhotoGalleryThumbnail: View {
    let url: URL?
    let side: CGFloat
    @State private var loaded: BrewPhotoThumbnails.Loaded?
    @Environment(\.displayScale) private var displayScale
    @Environment(\.scenePhase) private var scenePhase

    private struct LoadKey: Hashable {
        let url: URL?
        let pixels: Int
        let isActive: Bool
    }

    var body: some View {
        ZStack {
            if let loaded, loaded.url == url {
                Image(decorative: loaded.thumbnail.image, scale: 1)
                    .resizable()
                    .scaledToFill()
                    // The overflow of a scaled-to-fill image takes touches unless it is told not to.
                    .allowsHitTesting(false)
            } else {
                Theme.formBackground
                Image(systemName: "photo")
                    .secondaryText()
                    .accessibilityHidden(true)
            }
        }
        .frame(width: side, height: side)
        .clipped()
        .task(id: LoadKey(url: url, pixels: pixels, isActive: scenePhase == .active)) {
            // Before the cell has a width nothing is read. A failed load keeps the image already
            // shown, and one that is shown is not read again when the app becomes active.
            guard pixels > 1 else {
                return
            }
            loaded = await BrewPhotoThumbnails.updated(loaded, for: url, maxPixelSize: pixels)
        }
    }

    /// Rounded up to a multiple of 16, so a small change of the width does not load again.
    private var pixels: Int {
        let exact = Int((side * displayScale).rounded(.up))
        return exact <= 0 ? 0 : (exact + 15) / 16 * 16
    }
}
