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
/// - "Same again" sits next to Add Brew while the target bag has an earlier brew: it saves a brew with that brew's
///   numbers and the current time and opens its rating (`UsualBrew`). The Add Brew pill carries the same action for VoiceOver.
///
/// Identifiers: `home-cup-shot`, `home-add-brew`, `home-same-again`, `home-cup-shot-saved`,
/// `home-cup-shot-error`, `home-cup-shot-settings`.
struct HomeActionsView: View {
    let cupShot: CupShotModel
    /// The bag "Add Brew" is for, with its name for the second line; nil without a bag.
    let brewBag: (id: UUID, title: String)?
    /// Bags exist but every one is finished (M2-T68): the hint of the dimmed Add Brew says so.
    var allBagsFinished = false
    let onAddBrew: (UUID) -> Void
    /// The target bag has an earlier brew, so "Same again" is offered (`UsualBrew.isOffered`).
    var sameAgain = false
    /// Saves the usual brew of the bag with this local id and opens its rating.
    var onSameAgain: (UUID) -> Void = { _ in }
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 12) {
            pills
                .homeColumnMarker("home-pills", edgeOnly: true)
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

    @ViewBuilder
    private var pills: some View {
        if sameAgain, brewBag != nil, !cupShot.hasRecentBrew {
            // Add Brew has "Same again" next to it.
            EqualHeightPills(stacked: dynamicTypeSize.isAccessibilitySize, spacing: 12) {
                addBrewPill
                sameAgainPill
            }
        } else if sameAgain, brewBag != nil {
            // Three pills would not fit one row: Brew Shot and Add Brew keep their row, equally high, and "Same again"
            // stands under them while a brew of the last 20 minutes exists.
            VStack(spacing: 12) {
                EqualHeightPills(stacked: dynamicTypeSize.isAccessibilitySize, spacing: 12) {
                    brewShotPill
                    addBrewPill
                }
                EqualHeightPills(stacked: true, spacing: 12) { sameAgainPill }
            }
        } else {
            // Both pills are equally high whenever both are shown (M14-T35): Add Brew's second line must not make it
            // higher than Brew Shot.
            EqualHeightPills(stacked: dynamicTypeSize.isAccessibilitySize, spacing: 12) {
                // Only while a brew of the last 20 minutes exists (M14-T3); otherwise Add Brew has the row to itself.
                if cupShot.hasRecentBrew {
                    brewShotPill
                }
                addBrewPill
            }
        }
    }

    private var brewShotPill: some View {
        Button {
            cupShot.start()
        } label: {
            TitlePillLabel(kind: .dark, icon: Theme.Icon.cupShot, title: L10n.homeCupShot)
        }
        .buttonStyle(.titlePill(.dark, fillsHeight: true))
        .disabled(!cupShot.canTakePhoto)
        .accessibilityHint(cupShotHint)
        .accessibilityIdentifier("home-cup-shot")
    }

    private var addBrewPill: some View {
        Button {
            if let brewBag {
                onAddBrew(brewBag.id)
            }
        } label: {
            TitlePillLabel(kind: .amber, icon: Theme.Icon.addBrew, title: L10n.homeAddBrew, detail: HomeAddBrewLabel.secondLine(bag: brewBag?.title))
        }
        .buttonStyle(.titlePill(.amber, fillsHeight: true))
        .disabled(brewBag == nil)
        // "Add Brew, <bag>" (M14-T3); the bag's name stays on the phone (ADR 0058).
        .accessibilityLabel(addBrewLabel)
        // Voice Control: "Tap Add Brew" still works with the bag's name in the label.
        .accessibilityInputLabels([Text(L10n.homeAddBrew)])
        .accessibilityHint(addBrewHint)
        .accessibilityIdentifier("home-add-brew")
        .modifier(SameAgainAction(isOn: sameAgain && brewBag != nil) {
            if let brewBag {
                onSameAgain(brewBag.id)
            }
        })
    }

    /// "Same again": a visible button, not a gesture, that saves the usual brew of the target bag at once.
    private var sameAgainPill: some View {
        Button {
            if let brewBag {
                onSameAgain(brewBag.id)
            }
        } label: {
            TitlePillLabel(kind: .dark, systemImage: "arrow.clockwise", title: L10n.homeSameAgain)
        }
        .buttonStyle(.titlePill(.dark, fillsHeight: true))
        .accessibilityLabel(sameAgainLabel)
        .accessibilityInputLabels([Text(L10n.homeSameAgain)])
        .accessibilityHint(Text(L10n.homeSameAgainHint))
        .accessibilityIdentifier("home-same-again")
    }

    private var sameAgainLabel: Text {
        if let label = HomeAddBrewLabel.secondLine(bag: brewBag?.title) {
            return Text(verbatim: L10n.homeSameAgainWithBag(label))
        }
        return Text(L10n.homeSameAgain)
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
                    TitlePillLabel(kind: .dark, icon: Theme.Icon.settings, title: L10n.scannerOpenSettings)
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
            .padding(.horizontal, HomeColumn.contentPadding)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: HomeColumn.cornerRadius)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(identifier)
    }
}

/// The VoiceOver action "Same again" on the Add Brew pill, the same call as the button next to it.
private struct SameAgainAction: ViewModifier {
    let isOn: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        if isOn {
            content.accessibilityAction(named: Text(L10n.homeSameAgain), action)
        } else {
            content
        }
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

/// The title screen's list margin on each side, to estimate a row's width before it is measured (`BagPackagePhoto`
/// uses it). The grid of the newest photos that lived here (M2-T55 to M2-T90) is gone (M14-T20, M14-T38); the Brew Shots
/// are one row that opens the gallery.
enum HomeRecentPhotosLayout {
    /// The list's margin on each side.
    static let listMargin: CGFloat = HomeColumn.inset
}
