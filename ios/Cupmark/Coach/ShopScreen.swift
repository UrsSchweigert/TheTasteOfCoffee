import SwiftUI

/// The camera side of "Help me choose": how to ask whether it can scan and where the barcodes come from. The device's own
/// is VisionKit's; a UI test puts a scripted source in its place (the simulator has no camera).
struct ShopScannerKit {
    let environment: any ScannerEnvironment
    let makeSource: @MainActor () -> any BarcodeSource

    @MainActor
    static var live: ShopScannerKit {
        ShopScannerKit(environment: LiveScannerEnvironment(), makeSource: { DataScannerBarcodeSource() })
    }

    @MainActor
    static var current: ShopScannerKit {
        #if DEBUG
        if let scripted = UITestShopScan.kit {
            return scripted
        }
        #endif
        return live
    }
}

/// "Help me choose" (ADR 0078 addendum of 2026-12-19): scan 2 to 5 bags, see the ranked list, then the coach's explanation.
/// No text field and no way to type a barcode. Scanning adds nothing to the shelf. Identifiers: `shop-count`, `shop-done`,
/// `shop-looking`, `shop-retry`, `shop-list`, `shop-row`, `shop-too-few`, `shop-ranked-by`, `shop-again`.
struct ShopScreen: View {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    let scanner: ShopScannerKit
    @State private var model: ShopModel
    @State private var availability: ScannerAvailability?
    @State private var source: (any BarcodeSource)?
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.openURL) private var openURL

    init(
        store: AccountStore,
        client: APIClient?,
        coachService: (any CoachService)?,
        vocabulary: VocabularyStore,
        language: VocabularyLanguage,
        scanner: ShopScannerKit = .current
    ) {
        self.vocabulary = vocabulary
        self.language = language
        self.scanner = scanner
        _model = State(initialValue: ShopModel(
            lookup: ShopScreen.lookup(store: store, client: client),
            history: { ShopRatedBrew.list(from: store) },
            makeCoach: { request in
                CoachCardModel(service: coachService, store: store, request: nil, shopRequest: request)
            }
        ))
    }

    /// One barcode: the shelf's own beans first (no request), then the catalogue's. A 404 is an unknown bag, not an error.
    private static func lookup(store: AccountStore, client: APIClient?) -> ShopModel.Lookup {
        { barcode in
            if let stored = (try? store.bean(barcode: barcode.digits)) ?? nil {
                return ShopBagInfo(stored: stored)
            }
            guard let client, let path = barcode.lookupBarcode else {
                throw APIError.transport(.notConnectedToInternet)
            }
            do {
                return ShopBagInfo(bean: try await client.lookupBarcode(path))
            } catch APIError.notFound {
                return nil
            }
        }
    }

    var body: some View {
        content
            .marbleScreen()
            .navigationTitle(Text(L10n.shopTitle))
            .navigationBarTitleDisplayMode(.inline)
            .task {
                model.hasPaidAccess = await entitlementProvider?.current().canAddOrEditPaidContent() == true
            }
            .task {
                if availability == nil {
                    availability = await scanner.environment.availability()
                }
            }
            .task(id: isScanning) {
                guard isScanning else { return }
                await scan()
            }
            .onDisappear {
                model.stop()
                source?.stop()
            }
    }

    private var isScanning: Bool {
        availability == .available && model.phase == .scanning
    }

    /// Reads one fresh source until the scan is over: five bags, "Show the ranking", the camera going away or the screen
    /// leaving. The source is stopped on every way out.
    private func scan() async {
        let source = scanner.makeSource()
        self.source = source
        defer { source.stop() }
        for await event in source.events {
            switch event {
            case .payload(let payload):
                model.scanned(payload)
                if model.phase != .scanning {
                    return
                }
            case .unavailable:
                availability = .unavailable(.notAvailable)
                return
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .scanning:
            scanning
        case .looking:
            ThemeMessageCard(icon: Theme.Icon.scan, title: L10n.shopTitle) {
                HStack(spacing: 12) {
                    ProgressView()
                        .accessibilityHidden(true)
                    Text(L10n.shopLooking)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("shop-looking")
            } actions: {
                EmptyView()
            }
        case .lookupFailed:
            ThemeMessageCard(icon: Theme.Icon.scan, title: L10n.shopLookupFailedTitle) {
                Text(L10n.shopLookupFailedMessage)
            } actions: {
                Button {
                    model.retry()
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.shopRetry)
                }
                .buttonStyle(.titlePill(.amber))
                .accessibilityIdentifier("shop-retry")
                againButton(kind: .dark)
            }
        case .result:
            result
        }
    }

    // MARK: - Scanning

    @ViewBuilder
    private var scanning: some View {
        switch availability {
        case nil:
            ProgressView()
                .accessibilityLabel(Text(L10n.scannerChecking))
        case .unavailable(let reason):
            ThemeMessageCard(icon: Theme.Icon.scan, title: ScannerScreen.title(for: reason)) {
                Text(ScannerScreen.message(for: reason))
            } actions: {
                settingsPill
            }
        case .available:
            ZStack(alignment: .bottom) {
                if let device = source as? DataScannerBarcodeSource {
                    DataScannerView(source: device)
                        .id(ObjectIdentifier(device))
                        .ignoresSafeArea()
                        .accessibilityLabel(Text(L10n.scannerCameraAccessibility))
                }
                VStack(spacing: 12) {
                    Text(L10n.shopScanHint)
                        .font(.body)
                        .foregroundStyle(Theme.textPrimary)
                        .multilineTextAlignment(.center)
                    Text(verbatim: L10n.shopScanCount(String(model.scannedCount), of: String(ShopScanSession.maximum)))
                        .font(.headline)
                        .foregroundStyle(Theme.accent)
                        .accessibilityIdentifier("shop-count")
                    Button {
                        model.finish()
                    } label: {
                        ThemePillLabel(kind: .amber, title: L10n.shopScanDone)
                    }
                    .buttonStyle(.titlePill(.amber))
                    .disabled(!model.canFinish)
                    .accessibilityHint(Text(L10n.shopScanDoneHint))
                    .accessibilityIdentifier("shop-done")
                }
                .padding()
                .frame(maxWidth: .infinity)
                .themeCard()
                .padding()
            }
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

    // MARK: - The list

    private func againButton(kind: TitlePillKind) -> some View {
        Button {
            model.startOver()
        } label: {
            ThemePillLabel(kind: kind, title: L10n.shopAgain)
        }
        .buttonStyle(.titlePill(kind))
        .accessibilityIdentifier("shop-again")
    }

    @ViewBuilder
    private var result: some View {
        if model.tooFewRatings != nil {
            ThemeMessageCard(icon: Theme.Icon.scan, title: L10n.shopTooFewTitle) {
                Text(verbatim: L10n.shopTooFewMessage(String(ShopRanking.minimumRatedBrews)))
                    .accessibilityIdentifier("shop-too-few")
            } actions: {
                againButton(kind: .dark)
            }
        } else {
            List {
                Section {
                    ForEach(model.rows) { row in
                        ShopRowView(row: row, vocabulary: vocabulary, language: language)
                    }
                } header: {
                    ThemeBeanFormHeader(title: L10n.shopResultHeader, icon: Theme.Icon.star)
                        .accessibilityIdentifier("shop-list")
                }
                .cardRow()
                if let coach = model.coach {
                    Section {
                        CoachCardView(model: coach, isForShop: true)
                            .onDisappear { coach.stop() }
                    }
                    .cardRow()
                }
                Section {
                    Text(L10n.shopRankedBy)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("shop-ranked-by")
                    againButton(kind: .dark)
                }
                .cardRow()
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(.compact)
        }
    }
}

/// One bag of the list: its place and fit, or "not known well enough to rank". One element for VoiceOver.
struct ShopRowView: View {
    let row: ShopModel.Row
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            badge
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                if let maker = row.info?.maker {
                    Text(verbatim: maker)
                        .font(.footnote)
                        .secondaryText()
                }
                if !attributeLine.isEmpty {
                    Text(verbatim: attributeLine)
                        .font(.footnote)
                        .secondaryText()
                }
                detail
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("shop-row")
    }

    @ViewBuilder
    private var badge: some View {
        switch row.kind {
        case .ranked(let rank, _):
            Text(verbatim: String(rank))
                .font(.title3.weight(.bold))
                .foregroundStyle(Theme.accent)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityLabel(Text(verbatim: L10n.shopRowPlace(String(rank))))
        case .unknown:
            Image(systemName: "minus")
                .font(.title3.weight(.bold))
                .foregroundStyle(Theme.textPrimary)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder
    private var detail: some View {
        switch row.kind {
        case .ranked(_, let percent):
            Text(verbatim: L10n.shopRowFit(String(percent)))
                .font(.footnote)
                .accentText()
        case .unknown:
            Text(L10n.shopRowUnknown)
                .font(.footnote)
                .accentText()
        }
    }

    private var title: String {
        row.info?.name ?? L10n.shopRowBag(String(row.position))
    }

    private var attributeLine: String {
        guard let attributes = row.info?.attributes else {
            return ""
        }
        var labels: [String] = []
        if let roast = attributes.roastLevel {
            labels.append(VocabularyLabels.label(for: roast, in: vocabulary, language: language))
        }
        if let process = attributes.process {
            labels.append(VocabularyLabels.label(for: process, in: vocabulary, language: language))
        }
        if let origin = attributes.origin {
            labels.append(VocabularyLabels.label(for: origin, in: vocabulary, language: language))
        }
        return labels.joined(separator: ", ")
    }
}
