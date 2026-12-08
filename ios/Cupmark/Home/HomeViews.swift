import SwiftUI
import UIKit

/// The pill buttons of the title screen and what belongs to the Cup Shot (M2-T55, M2-T59, M2-T60, M14-T3). The pills
/// are the title pill art (`TitlePillArt`), with the icon and the text next to it as one centred group: cream on the
/// calm dark pill (Cup Shot), dark espresso on the bright amber pill (Add Brew).
///
/// - "Cup Shot" (shown as "Brew Shot") exists only while a brew of the last 20 minutes exists (M14-T3, ADR 0074 b,
///   `CupShotModel.showsBrewShot`): otherwise neither the pill nor a note about it is in the layout and Add Brew takes
///   the full width. The layout follows while the screen is open: a saved brew reloads the model, and the brews are
///   read again every 30 seconds, so the pill goes when the last brew is too old. It opens the camera flow of
///   M2-T42b first; the brew the photo belongs to is asked for after the picture, and only among the brews of the
///   last 20 minutes (`CupShotModel`). While it is shown it is dimmed, with the reason as its hint, when there is no
///   camera or access was denied.
/// - "Add Brew" is the existing brew sheet (`BrewRoute`) for `brewBag`, the bag the carousel is on (the primary bag
///   while the scan tile is selected); dimmed without a bag. Its second line is that bag's name (the person's own
///   name, else the catalogue's): shown on the phone only, never sent, logged or put in a share image (ADR 0058).
///   VoiceOver reads "Add Brew, <bag>"; without a bag there is no second line.
///
/// Identifiers: `home-cup-shot`, `home-add-brew`, `home-cup-shot-saved`,
/// `home-cup-shot-error`, `home-cup-shot-settings`.
struct HomeActionsView: View {
    let cupShot: CupShotModel
    /// The bag "Add Brew" is for, with its name for the second line; nil without a bag.
    let brewBag: (id: UUID, title: String)?
    /// Bags exist but every one is finished (M2-T68): the hint of the dimmed Add Brew says so.
    var allBagsFinished = false
    let onAddBrew: (UUID) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 12) {
            pills
            status
        }
        .task {
            // The 20 minutes run out while the screen stays open: read the brews again now and then,
            // so the Brew Shot pill goes when the last brew is too old (and `start()` checks once more).
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                if !Task.isCancelled {
                    cupShot.reload()
                }
            }
        }
    }

    private var pills: some View {
        // Both pills are equally high whenever both are shown (M14-T35): Add Brew's second line must not make it
        // higher than Brew Shot.
        return EqualHeightPills(stacked: dynamicTypeSize.isAccessibilitySize, spacing: 12) {
            // Only while a brew of the last 20 minutes exists (M14-T3); otherwise Add Brew has the row to itself.
            if cupShot.hasRecentBrew {
                Button {
                    cupShot.start()
                } label: {
                    TitlePillLabel(kind: .dark, icon: Theme.Art.iconCupShot, title: L10n.homeCupShot)
                }
                .buttonStyle(.titlePill(.dark, fillsHeight: true))
                .disabled(!cupShot.canTakePhoto)
                .accessibilityHint(cupShotHint)
                .accessibilityIdentifier("home-cup-shot")
            }

            Button {
                if let brewBag {
                    onAddBrew(brewBag.id)
                }
            } label: {
                TitlePillLabel(kind: .amber, icon: Theme.Art.iconAddBrew, title: L10n.homeAddBrew, detail: HomeAddBrewLabel.secondLine(bag: brewBag?.title))
            }
            .buttonStyle(.titlePill(.amber, fillsHeight: true))
            .disabled(brewBag == nil)
            // "Add Brew, <bag>" (M14-T3); the bag's name stays on the phone (ADR 0058).
            .accessibilityLabel(addBrewLabel)
            // Voice Control: "Tap Add Brew" still works with the bag's name in the label.
            .accessibilityInputLabels([Text(L10n.homeAddBrew)])
            .accessibilityHint(addBrewHint)
            .accessibilityIdentifier("home-add-brew")
        }
    }

    private var addBrewLabel: Text {
        if let label = HomeAddBrewLabel.accessibilityLabel(bag: brewBag?.title) {
            return Text(verbatim: label)
        }
        return Text(L10n.homeAddBrew)
    }

    /// Why the shown Cup Shot is dimmed, or what it does.
    private var cupShotHint: Text {
        switch cupShot.cameraAvailability {
        case .unavailable: return Text(L10n.homeCupShotNoCamera)
        case .permissionDenied: return Text(L10n.brewPhotosPermissionDenied)
        case .available: return Text(L10n.homeCupShotHint)
        }
    }

    private var addBrewHint: Text {
        guard let brewBag else {
            return Text(allBagsFinished ? L10n.homeAddBrewAllFinished : L10n.homeAddBrewNoBag)
        }
        return Text(verbatim: L10n.homeAddBrewHint(brewBag.title))
    }

    @ViewBuilder
    private var status: some View {
        if cupShot.cameraAvailability == .permissionDenied, cupShot.hasRecentBrew {
            VStack(spacing: 8) {
                note(Text(L10n.brewPhotosPermissionDenied), identifier: "home-cup-shot-denied")
                Button {
                    guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                    openURL(url)
                } label: {
                    TitlePillLabel(kind: .dark, icon: Theme.Art.iconSettings, title: L10n.scannerOpenSettings)
                }
                .buttonStyle(.titlePill(.dark))
                .accessibilityIdentifier("home-cup-shot-settings")
            }
        }
        if cupShot.isSaving {
            note(Text(L10n.brewPhotosAdding), identifier: "home-cup-shot-adding")
        }
        switch cupShot.outcome {
        case .saved:
            note(Text(verbatim: L10n.homeCupShotSaved()), identifier: "home-cup-shot-saved")
                .task {
                    // The note goes away after a few seconds (and when the next Cup Shot starts).
                    try? await Task.sleep(for: .seconds(5))
                    if !Task.isCancelled {
                        cupShot.clearOutcome()
                    }
                }
        case .failed(let failure):
            note(Text(BrewPhotosSection.message(for: failure)), identifier: "home-cup-shot-error", isError: true)
        case nil:
            EmptyView()
        }
    }

    /// A short message on a card, so its text is `TextPrimary` (or `ErrorText`) on `Surface`.
    private func note(_ text: Text, identifier: String, isError: Bool = false) -> some View {
        text
            .font(.footnote)
            .foregroundStyle(isError ? Theme.errorText : Theme.textPrimary)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: 16)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(identifier)
    }
}

/// The texts of the Add Brew pill (M14-T3, ADR 0074 b). Pure, so they are tested without a view. The bag's name is
/// the person's own name of ADR 0058 or the catalogue's: it is shown and read on the phone and goes nowhere else.
enum HomeAddBrewLabel {
    /// The second line of the pill: the target bag's name, nil without a bag or for a name that is empty.
    static func secondLine(bag: String?) -> String? {
        guard let bag else {
            return nil
        }
        let name = bag.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : name
    }

    /// What VoiceOver reads with a bag: "Add Brew, <bag>". Nil without one: the pill's own title, "Add Brew", is read.
    static func accessibilityLabel(bag: String?, bundle: Bundle = .main) -> String? {
        secondLine(bag: bag).map { name in L10n.homeAddBrewWithBag(name, bundle: bundle) }
    }
}

/// How many tiles of the last brew photos the title screen shows (M2-T90): at most two rows. The tiles
/// are a grid whose column count is what fits the row's width at the tile's (scaled) side, so the
/// number shown follows the width and the text size and is no number tied to one device. Pure, so it
/// is tested.
enum HomeRecentPhotosLayout {
    /// The rows of the grid at normal text sizes, and the photos at accessibility sizes (one row each).
    static let rows = 2
    static let spacing: CGFloat = 6
    /// The padding around a tile's thumbnail inside its card.
    static let tilePadding: CGFloat = 4
    /// The list's margin on each side, to estimate the row's width before it is measured.
    static let listMargin: CGFloat = 16

    /// The width of one tile's card for a thumbnail `side`.
    static func tileWidth(side: CGFloat) -> CGFloat {
        side + 2 * tilePadding
    }

    /// How many tiles fit side by side in `width`; at least one.
    static func columns(width: CGFloat, side: CGFloat) -> Int {
        let step = tileWidth(side: side) + spacing
        guard step > 0, width > 0 else {
            return 1
        }
        return max(1, Int(((width + spacing) / step + 0.0001).rounded(.down)))
    }

    /// The most tiles shown: two rows of `columns`.
    static func capacity(width: CGFloat, side: CGFloat) -> Int {
        columns(width: width, side: side) * rows
    }

    /// The tiles shown at an accessibility text size: one row per photo, at most two.
    static func accessibilityCapacity() -> Int {
        rows
    }
}

/// The last brew photos (M2-T55, M2-T59, M2-T90): a grid of at most two rows of tiles, newest first,
/// nothing when there are none. It is part of the title screen's list, under the header "Your Brew
/// Shots" (`HomePhotosHeader`): nothing floats over the cards. More photos are in the gallery, which the
/// header's link opens. Each tile is a card with the thumbnail and a short caption under it, the method
/// and the day (`Tile.caption`, from the gallery's label). A tile is an ordinary `NavigationLink` to
/// the viewer's value route (`BrewPhotoRoute`, registered at the stack root like the gallery's own
/// cells). At accessibility text sizes `ShelfScreen` shows `HomeRecentPhotoRow` instead, a vertical
/// list of at most two. The VoiceOver label of a tile is the gallery's, "Espresso, Ethiopia washed
/// bag, 12 Nov 2026".
struct HomeRecentPhotosView: View {
    let tiles: [RecentPhotosModel.Tile]
    /// The screen's width, for the first pass before the row is measured.
    let fallbackWidth: CGFloat
    /// Opens a photo's viewer. A tile is a button that pushes the value route onto the root path, not a
    /// `NavigationLink`: several links in one list row make the whole row the link (the macOS run of M2-T90
    /// opened the wrong photo), which the old horizontal scroll view had hidden.
    let open: (RecentPhotosModel.Tile) -> Void
    @ScaledMetric(relativeTo: .caption) private var scaledSide: CGFloat = 70
    @State private var measuredWidth: CGFloat = 0
    /// The thumbnail's side: 70 points scaled with the text, at most 84 (the grid has as many columns as fit).
    private var side: CGFloat { min(scaledSide, 84) }

    private var width: CGFloat {
        measuredWidth > 0 ? measuredWidth : max(fallbackWidth - 2 * HomeRecentPhotosLayout.listMargin, 0)
    }

    var body: some View {
        let columnCount = HomeRecentPhotosLayout.columns(width: width, side: side)
        let shown = tiles.prefix(columnCount * HomeRecentPhotosLayout.rows)
        let columns = Array(
            repeating: GridItem(.fixed(HomeRecentPhotosLayout.tileWidth(side: side)), spacing: HomeRecentPhotosLayout.spacing, alignment: .top),
            count: columnCount
        )
        return LazyVGrid(columns: columns, alignment: .leading, spacing: HomeRecentPhotosLayout.spacing) {
            ForEach(Array(shown)) { tile in
                Button {
                    open(tile)
                } label: {
                    VStack(spacing: 4) {
                        // A plain, fixed-size label (the gallery's thumbnail, no flexible cell with a
                        // `GeometryReader` overlay), so its whole square is the link's hit area.
                        BrewPhotoGalleryThumbnail(url: tile.fileURL, side: side)
                            .frame(width: side, height: side)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .allowsHitTesting(false)
                        Text(verbatim: tile.caption)
                            .font(.caption2)
                            .foregroundStyle(Theme.textPrimary)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .minimumScaleFactor(0.7)
                            .frame(width: side)
                    }
                    .padding(HomeRecentPhotosLayout.tilePadding)
                    .background(Theme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text(verbatim: tile.accessibilityLabel))
                .accessibilityHint(Text(L10n.homePhotoHint))
                .accessibilityIdentifier("home-recent-photo")
            }
        }
        .padding(.vertical, 2)
        // A deleted photo goes and the tiles after it move up (M2-T112).
        .animatesRemovals(of: shown.map(\.id))
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .background {
            GeometryReader { proxy in
                Color.clear
                    .onAppear { measuredWidth = proxy.size.width }
                    .onChange(of: proxy.size.width) { _, newWidth in measuredWidth = newWidth }
            }
        }
    }
}

/// One photo as a row of its own, for accessibility text sizes (M2-T59): the thumbnail and the
/// caption beside it, a drill-down row like the bag cards. A list row that is itself the link.
struct HomeRecentPhotoRow: View {
    let tile: RecentPhotosModel.Tile
    @ScaledMetric(relativeTo: .body) private var scaledSide: CGFloat = 72
    private var side: CGFloat { min(scaledSide, 96) }

    var body: some View {
        NavigationLink(value: BrewPhotoRoute(photoLocalID: tile.id)) {
            HStack(spacing: 12) {
                BrewPhotoGalleryThumbnail(url: tile.fileURL, side: side)
                    .frame(width: side, height: side)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .allowsHitTesting(false)
                Text(verbatim: tile.caption)
                    .font(.body)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 44)
        }
        .accessibilityLabel(Text(verbatim: tile.accessibilityLabel))
        .accessibilityHint(Text(L10n.homePhotoHint))
        .accessibilityIdentifier("home-recent-photo")
    }
}

/// The header of the photo section: "Your Brew Shots" with the link to the gallery on the right
/// (`shelf-photo-gallery`, the way to the gallery now that the toolbar button is gone). The link is
/// a button that calls `openGallery` (`ShelfScreen` pushes the gallery's value route onto the root
/// path), so it is a button of its own in the header row and not a link that would make the row the
/// link.
struct HomePhotosHeader: View {
    let openGallery: () -> Void

    var body: some View {
        ThemeSectionHeader(title: L10n.homePhotosHeader, titleStyle: .title3, singleLine: true) {
            Button {
                openGallery()
            } label: {
                HStack(spacing: 6) {
                    Image(decorative: Theme.Art.iconCupShot)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 24, height: 24)
                        .allowsHitTesting(false)
                    Text(L10n.homePhotosGallery)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.cream)
                        .lineLimit(1)
                        .fixedSize()
                }
                .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            // The visible word is "Gallery"; VoiceOver says "Photo Gallery", which contains it.
            .accessibilityLabel(Text(L10n.galleryTitle))
            .accessibilityIdentifier("shelf-photo-gallery")
        }
    }
}
