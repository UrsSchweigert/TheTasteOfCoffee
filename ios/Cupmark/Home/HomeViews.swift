import SwiftUI
import UIKit

/// The two pill buttons of the title screen and what belongs to the Cup Shot (M2-T55): the brew
/// it is for, and how the last one ended.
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
                Label {
                    Text(L10n.homeCupShot)
                } icon: {
                    Image(systemName: "camera")
                        .accessibilityHidden(true)
                }
            }
            .buttonStyle(.cremaPill(.neutral))
            .disabled(!cupShot.canTakePhoto)
            .accessibilityHint(cupShotHint)
            .accessibilityIdentifier("home-cup-shot")

            Button {
                if let brewBag {
                    onAddBrew(brewBag.id)
                }
            } label: {
                Label {
                    Text(L10n.homeAddBrew)
                } icon: {
                    Image(systemName: "cup.and.saucer")
                        .accessibilityHidden(true)
                }
            }
            .buttonStyle(.cremaPill(.accent))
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
                    Label {
                        Text(L10n.scannerOpenSettings)
                    } icon: {
                        Image(systemName: "gear")
                            .accessibilityHidden(true)
                    }
                    .minimumTapTarget()
                }
                .buttonStyle(.cremaPill(.neutral))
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

/// The row of the last brew photos (M2-T55): up to four square tiles, newest first, nothing when
/// there are none. It sits above the bottom bar, outside the list (`ShelfScreen` puts both in the
/// bottom safe-area inset), in a horizontal scroll view, so a tile is an ordinary `NavigationLink`
/// to the viewer's value route (`BrewPhotoRoute`, registered at the stack root like the gallery's
/// own cells) and never shares a list row with other buttons: buttons in a list row did not take
/// the tap in the macOS run. A tile is 72 points (at most 88), so it is a 44-point target at every
/// size; `ShelfScreen` leaves the strip out at accessibility text sizes; its label is the gallery's, "Espresso, Ethiopia washed bag, 12 Nov 2026".
struct HomeRecentPhotosView: View {
    let tiles: [RecentPhotosModel.Tile]
    @ScaledMetric(relativeTo: .body) private var scaledSide: CGFloat = 72
    /// The tiles hold no text, so growing them with the text adds nothing: 72 points, at most 88.
    private var side: CGFloat { min(scaledSide, 88) }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 12) {
                ForEach(tiles) { tile in
                    NavigationLink(value: BrewPhotoRoute(photoLocalID: tile.id)) {
                        // A plain, fixed-size label (the gallery's thumbnail, no flexible cell with a
                        // `GeometryReader` overlay), so its whole square is the link's hit area.
                        BrewPhotoGalleryThumbnail(url: tile.fileURL, side: side)
                            .frame(width: side, height: side)
                            .background(Theme.surface)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .shadow(radius: 3, y: 2)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(verbatim: tile.accessibilityLabel))
                    .accessibilityHint(Text(L10n.homePhotoHint))
                    .accessibilityIdentifier("home-recent-photo")
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
        }
    }
}

/// The bottom bar of the title screen: Statistics and Settings, the two destinations that used
/// to be rows of the shelf. Value links, registered at the stack root in `ShelfScreen`; the
/// identifiers `shelf-statistics` and `shelf-settings` are unchanged.
struct HomeBottomBar: View {
    var body: some View {
        ThemeBottomBar {
            NavigationLink(value: StatisticsRoute()) {
                destination(title: L10n.statisticsTitle, systemName: "chart.bar")
            }
            .accessibilityIdentifier("shelf-statistics")
        } trailing: {
            NavigationLink(value: SettingsRoute()) {
                destination(title: L10n.settingsTitle, systemName: "gearshape")
            }
            .accessibilityIdentifier("shelf-settings")
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private func destination(title: LocalizedStringKey, systemName: String) -> some View {
        Label {
            Text(title)
                .font(.headline)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.center)
        } icon: {
            Image(systemName: systemName)
                .foregroundStyle(Theme.accent)
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 56)
        .padding(.horizontal, 8)
        .contentShape(Rectangle())
    }
}
