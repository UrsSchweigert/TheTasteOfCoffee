import SwiftUI
import UIKit

/// The two pill buttons of the title screen and what belongs to the Cup Shot (M2-T55, M2-T59): the
/// brew it is for, and how the last one ended. The pills are the title pill art (`TitlePillArt`),
/// with the icon and the text next to it as one centred group: cream on the calm dark pill (Cup
/// Shot), dark espresso on the bright amber pill (Add Brew).
///
/// - "Cup Shot" opens the camera flow of M2-T42b for `cupShot.target`. It is dimmed, with the
///   reason as its hint, when there is no brew, no camera or access was denied.
/// - "Add Brew" is the existing brew sheet (`BrewRoute`) for `brewBag`, the bag the carousel is
///   on (the newest bag while the scan tile is selected); dimmed without a bag.
/// - The menu under them chooses another brew for the Cup Shot (at most 8, newest first).
///
/// Identifiers: `home-cup-shot`, `home-add-brew`, `home-cup-shot-target`, `home-cup-shot-saved`,
/// `home-cup-shot-error`, `home-cup-shot-settings`.
struct HomeActionsView: View {
    let cupShot: CupShotModel
    /// The bag "Add Brew" is for, with its name for the hint; nil without a bag.
    let brewBag: (id: UUID, title: String)?
    let onAddBrew: (UUID) -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 12) {
            pills
            targetMenu
            status
        }
    }

    private var pills: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            Button {
                cupShot.start()
            } label: {
                TitlePillLabel(kind: .dark, icon: Theme.Art.iconCupShot, title: L10n.homeCupShot)
            }
            .buttonStyle(.titlePill(.dark))
            .disabled(!cupShot.canTakePhoto)
            .accessibilityHint(cupShotHint)
            .accessibilityIdentifier("home-cup-shot")

            Button {
                if let brewBag {
                    onAddBrew(brewBag.id)
                }
            } label: {
                TitlePillLabel(kind: .amber, icon: Theme.Art.iconAddBrew, title: L10n.homeAddBrew)
            }
            .buttonStyle(.titlePill(.amber))
            .disabled(brewBag == nil)
            .accessibilityHint(addBrewHint)
            .accessibilityIdentifier("home-add-brew")
        }
    }

    /// Why Cup Shot is dimmed, or what it does.
    private var cupShotHint: Text {
        guard let target = cupShot.target else {
            return Text(L10n.homeCupShotNoBrew)
        }
        switch cupShot.cameraAvailability {
        case .unavailable: return Text(L10n.homeCupShotNoCamera)
        case .permissionDenied: return Text(L10n.brewPhotosPermissionDenied)
        case .available: return Text(verbatim: L10n.homeCupShotHint(target.title))
        }
    }

    private var addBrewHint: Text {
        guard let brewBag else {
            return Text(L10n.homeAddBrewNoBag)
        }
        return Text(verbatim: L10n.homeAddBrewHint(brewBag.title))
    }

    /// The brew the Cup Shot is for, as a menu of the newest brews. Shown with a brew only.
    @ViewBuilder
    private var targetMenu: some View {
        if let target = cupShot.target {
            Menu {
                ForEach(cupShot.candidates) { brew in
                    Button {
                        cupShot.choose(brew.id)
                    } label: {
                        if brew.id == target.id {
                            Label {
                                Text(verbatim: brew.title)
                            } icon: {
                                Image(systemName: "checkmark")
                                    .accessibilityHidden(true)
                            }
                        } else {
                            Text(verbatim: brew.title)
                        }
                    }
                    .accessibilityAddTraits(brew.id == target.id ? [.isSelected] : [])
                }
            } label: {
                HStack(spacing: 8) {
                    Text(verbatim: L10n.homeCupShotFor(target.title))
                        .font(.footnote)
                        .foregroundStyle(Theme.textPrimary)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if cupShot.canChoose {
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.caption2)
                            .foregroundStyle(Theme.textPrimary)
                            .accessibilityHidden(true)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .themeCard(cornerRadius: 16)
            }
            .buttonStyle(.borderless)
            .disabled(!cupShot.canChoose)
            .accessibilityLabel(Text(L10n.homeCupShotTargetLabel))
            .accessibilityValue(Text(verbatim: target.title))
            .accessibilityIdentifier("home-cup-shot-target")
        } else {
            note(Text(L10n.homeCupShotNoBrew), identifier: "home-cup-shot-note")
        }
    }

    @ViewBuilder
    private var status: some View {
        if cupShot.cameraAvailability == .permissionDenied, cupShot.target != nil {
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

/// The strip of the last brew photos (M2-T55, M2-T59): up to four tiles, newest first, nothing
/// when there are none. It is part of the title screen's list, at the bottom of it, under the
/// header "Latest photos" (`HomePhotosHeader`): nothing floats over the cards. Each tile is a card
/// with the thumbnail and a short caption under it, the method and the day (`Tile.caption`, from
/// the gallery's label). A tile is an ordinary `NavigationLink` to the viewer's value route
/// (`BrewPhotoRoute`, registered at the stack root like the gallery's own cells), in a horizontal
/// scroll view like the carousel's tiles (a link straight in a list row would make the whole row
/// the link). At accessibility text sizes `ShelfScreen` shows `HomeRecentPhotoRow` instead, a
/// vertical list. The VoiceOver label of a tile is the gallery's, "Espresso, Ethiopia washed bag,
/// 12 Nov 2026".
struct HomeRecentPhotosView: View {
    let tiles: [RecentPhotosModel.Tile]
    @ScaledMetric(relativeTo: .caption) private var scaledSide: CGFloat = 70
    /// Four tiles must fit a small phone's width: 70 points, at most 84.
    private var side: CGFloat { min(scaledSide, 84) }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 6) {
                ForEach(tiles) { tile in
                    NavigationLink(value: BrewPhotoRoute(photoLocalID: tile.id)) {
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
                        .padding(4)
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

/// The header of the photo section: "Latest photos" with the link to the gallery on the right
/// (`shelf-photo-gallery`, the way to the gallery now that the toolbar button is gone). The link is
/// a button that calls `openGallery` (`ShelfScreen` pushes the gallery's value route onto the root
/// path), so it is a button of its own in the header row and not a link that would make the row the
/// link.
struct HomePhotosHeader: View {
    let openGallery: () -> Void

    var body: some View {
        ThemeSectionHeader(title: L10n.homePhotosHeader) {
            Button {
                openGallery()
            } label: {
                HStack(spacing: 6) {
                    Image(decorative: Theme.Art.iconGallery)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 24, height: 24)
                        .allowsHitTesting(false)
                    Text(L10n.homePhotosGallery)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.cream)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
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
