import SwiftUI
import UIKit

/// F1 step 1: scan the barcode on the bag (M2-T13). Shows the VisionKit camera when it can run;
/// otherwise explains why and offers the pick-list entry and a link to Settings. It never
/// offers a way to type a barcode (invariant 1).
///
/// `onScanned` gets the first valid barcode, once (M2-T14 connects the lookup).
/// `onPickListEntry` opens the pick-list entry (`BeanEntryScreen`, M2-T22). The camera stops
/// while that screen covers the scanner.
/// `onPickRoaster` (M7-T27) opens the pick flow (country, roaster, coffee); it is offered only while it is set, which
/// the caller does once the server offers the flow (`CataloguePickEntry`). While it is offered it is the primary pill
/// under the camera and on the fallback card, above "Describe the coffee instead" (M14-T9): a bag without a barcode
/// has a visible way in. The order and the look of the pills are `ScannerEntries`.
struct ScannerScreen: View {
    @State private var model: ScannerViewModel
    @State private var source: DataScannerBarcodeSource?
    @Environment(\.openURL) private var openURL
    private let onPickListEntry: @MainActor () -> Void
    /// The words of the pick pill: CoffeeDB's roasters, or the curated database alone.
    private let pickRoasterTitle: LocalizedStringKey
    private let pickRoasterHint: LocalizedStringKey
    /// False where only a barcode will do (a contributor's entry): no way in without a scan is offered.
    private let offersEntries: Bool
    private let onPickRoaster: (@MainActor () -> Void)?

    init(
        environment: any ScannerEnvironment = LiveScannerEnvironment(),
        onScanned: @escaping @MainActor (CanonicalBarcode) -> Void,
        onPickListEntry: @escaping @MainActor () -> Void,
        onPickRoaster: (@MainActor () -> Void)? = nil,
        offersEntries: Bool = true,
        pickRoasterTitle: LocalizedStringKey = L10n.cataloguePickEntry,
        pickRoasterHint: LocalizedStringKey = L10n.cataloguePickEntryHint
    ) {
        _model = State(initialValue: ScannerViewModel(environment: environment, onScanned: onScanned))
        self.onPickListEntry = onPickListEntry
        self.onPickRoaster = onPickRoaster
        self.offersEntries = offersEntries
        self.pickRoasterTitle = pickRoasterTitle
        self.pickRoasterHint = pickRoasterHint
    }

    var body: some View {
        content
            .navigationTitle(Text(L10n.scannerTitle))
            .navigationBarTitleDisplayMode(.inline)
            .task { await run() }
            .onDisappear {
                // Another screen pushed over the scanner (the pick-list entry, M2-T22) only
                // hides it, so VisionKit would keep the camera running. The cancelled `.task`
                // stops the source as well; `stop()` is idempotent. Coming back starts a new run
                // with a new source.
                source?.stop()
            }
    }

    /// Checks availability, then reads a fresh source until the first valid code. A new source
    /// per run, because a cancelled run (the screen left) finishes the old source's stream.
    private func run() async {
        await model.checkAvailability()
        guard model.state == .scanning else { return }
        let source = DataScannerBarcodeSource()
        self.source = source
        await model.consume(source)
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .checking:
            ProgressView()
                .accessibilityLabel(Text(L10n.scannerChecking))
        case .scanning:
            scanning
        case .unavailable(let reason):
            // A card on the marble; it scrolls at the largest text sizes instead of cutting off
            // the message (M2-T33, M2-T56a).
            ThemeMessageCard(icon: Theme.Icon.scan, title: Self.title(for: reason)) {
                Text(Self.message(for: reason))
            } actions: {
                entryPills(overCamera: false)
                settingsPill
            }
        case .scanned(let barcode):
            ThemeMessageCard(icon: Theme.Icon.scan, title: L10n.scannerScannedTitle) {
                // Digits only, checked by CanonicalBarcode; not translatable text.
                Text(verbatim: barcode.digits)
            }
        }
    }

    private var scanning: some View {
        ZStack(alignment: .bottom) {
            if let source {
                DataScannerView(source: source)
                    .id(ObjectIdentifier(source))
                    .ignoresSafeArea()
                    .accessibilityLabel(Text(L10n.scannerCameraAccessibility))
            }
            // A card over the camera picture (M2-T79c): `Surface` is opaque, so the text keeps its
            // contrast on any picture, and the action is a dark pill.
            VStack(spacing: 12) {
                Text(L10n.scannerHint)
                    .font(.body)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.center)
                entryPills(overCamera: true)
            }
            .padding()
            .frame(maxWidth: .infinity)
            .themeCard()
            .padding()
        }
    }

    /// The ways in without a scan, in the order and look of `ScannerEntries` (M14-T9).
    @ViewBuilder
    private func entryPills(overCamera: Bool) -> some View {
        ForEach(offersEntries ? ScannerEntries.pills(offersPickRoaster: onPickRoaster != nil, overCamera: overCamera) : []) { pill in
            switch pill.entry {
            case .pickRoaster:
                pickRoasterButton(kind: pill.kind)
            case .describe:
                pickListButton(kind: pill.kind, showsIcon: overCamera)
            }
        }
    }

    /// "Describe the coffee instead": the pick-list entry. In the camera's bar it carries the list picture (M2-T80).
    private func pickListButton(kind: TitlePillKind, showsIcon: Bool) -> some View {
        Button {
            onPickListEntry()
        } label: {
            if showsIcon {
                ThemePillLabel(kind: kind, icon: Theme.Icon.list, title: L10n.scannerPickListEntry)
            } else {
                ThemePillLabel(kind: kind, title: L10n.scannerPickListEntry)
            }
        }
        .buttonStyle(.titlePill(kind))
        .accessibilityIdentifier("scanner-pick-list")
    }

    /// "No barcode? Pick the roaster" (M7-T27); nothing while the flow is not offered.
    @ViewBuilder
    private func pickRoasterButton(kind: TitlePillKind) -> some View {
        if let onPickRoaster {
            Button {
                onPickRoaster()
            } label: {
                ThemePillLabel(kind: kind, title: pickRoasterTitle)
            }
            .buttonStyle(.titlePill(kind))
            .accessibilityHint(Text(pickRoasterHint))
            .accessibilityIdentifier("scanner-pick-roaster")
        }
    }

    private var settingsPill: some View {
        Button {
            guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
            openURL(url)
        } label: {
            ThemePillLabel(kind: .dark, title: L10n.scannerOpenSettings)
        }
        .buttonStyle(.titlePill(.dark))
        .accessibilityIdentifier("scanner-open-settings")
    }

    static func title(for reason: ScannerUnavailableReason) -> LocalizedStringKey {
        switch reason {
        case .unsupported: L10n.scannerUnsupportedTitle
        case .permissionDenied: L10n.scannerPermissionDeniedTitle
        case .notAvailable: L10n.scannerNotAvailableTitle
        }
    }

    static func message(for reason: ScannerUnavailableReason) -> LocalizedStringKey {
        switch reason {
        case .unsupported: L10n.scannerUnsupportedMessage
        case .permissionDenied: L10n.scannerPermissionDeniedMessage
        case .notAvailable: L10n.scannerNotAvailableMessage
        }
    }
}
