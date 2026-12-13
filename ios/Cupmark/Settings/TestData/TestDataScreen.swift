import SwiftUI
import UIKit

/// Settings > Test data (M7-T144, owner request 2026-12-10). Only in a TestFlight, sandbox or Debug build
/// (`TestDataGate`): "Add test bags and brews" fills the local store with a few bags and rated brews made from the
/// vocabulary, "Remove test data" takes exactly those away again. The rows stay on this phone: nothing is queued, synced
/// or sent (ADR 0091). No control takes typed text.
struct TestDataScreen: View {
    @State private var model: TestDataModel
    @State private var isConfirmingRemoval = false
    @State private var lookTest: HighlightBulkTest?
    /// The bag-look counters of this app run (M7-T154), read-only on this screen.
    private let diagnostics = BagLookDiagnostics.shared
    @State private var isPaid = false
    /// True after "Copy log" was tapped in this visit of the screen (M7-T155).
    @State private var isLogCopied = false
    @Environment(\.apiClient) private var apiClient
    @Environment(\.entitlementProvider) private var entitlementProvider
    private let store: AccountStore

    init(store: AccountStore) {
        self.store = store
        _model = State(initialValue: TestDataModel(store: store))
    }

    var body: some View {
        List {
            Section {
                Button {
                    model.add()
                } label: {
                    Label {
                        Text(L10n.testDataAdd)
                    } icon: {
                        ThemeIcon(.system("plus.circle"), family: .row)
                    }
                    .foregroundStyle(Theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .accessibilityIdentifier("test-data-add")
                Button(role: .destructive) {
                    isConfirmingRemoval = true
                } label: {
                    Label {
                        Text(L10n.testDataRemove)
                    } icon: {
                        ThemeIcon(.art(.trash), family: .row, isDestructive: true)
                    }
                    .foregroundStyle(model.summary.isEmpty ? Theme.textSecondary : Color.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .disabled(model.summary.isEmpty)
                .accessibilityIdentifier("test-data-remove")
            } footer: {
                Text(L10n.testDataHint)
                    .sectionNotePlate()
            }
            .cardRow()
            Section {
                Text(L10n.testDataSummary(String(model.summary.bags), String(model.summary.brews)))
                    .accessibilityIdentifier("test-data-summary")
                if let line = resultLine {
                    Text(line)
                        .accessibilityIdentifier("test-data-result")
                }
            }
            .cardRow()
            lookTestSection
            looksSection
            copyLogSection
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.testDataTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("test-data")
        .alert(L10n.testDataRemoveConfirmTitle, isPresented: $isConfirmingRemoval) {
            Button(L10n.commonCancel, role: .cancel) {}
            Button(role: .destructive) {
                model.remove()
            } label: {
                Text(L10n.testDataRemove)
            }
        } message: {
            Text(L10n.testDataRemoveConfirmMessage)
        }
        .onAppear {
            model.reload()
        }
        .task {
            isPaid = await entitlementProvider?.current().canAddOrEditPaidContent() ?? false
            if let apiClient, lookTest == nil {
                lookTest = Self.makeLookTest(store: store, client: apiClient)
            }
        }
        .onDisappear {
            lookTest?.stop()
        }
    }

    /// "Test 100 coffees" (M7-T147): paid accounts only, one tap, progress, a Stop button and a finish line.
    @ViewBuilder
    private var lookTestSection: some View {
        Section {
            if let lookTest, lookTest.isRunning {
                Text(L10n.testDataLookProgress(String(lookTest.done), String(lookTest.total)))
                    .accessibilityIdentifier("test-data-look-progress")
                Button {
                    lookTest.stop()
                } label: {
                    Label {
                        Text(L10n.testDataLookStop)
                    } icon: {
                        ThemeIcon(.system("stop.circle"), family: .row)
                    }
                    .foregroundStyle(Theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .accessibilityIdentifier("test-data-look-stop")
            } else {
                if let lookTest, lookTest.canRaiseLimit {
                    // The limit is reached (M7-T162): the next hundred, up to the server's 300.
                    Button {
                        lookTest.raiseLimit()
                    } label: {
                        Label {
                            Text(L10n.testDataLookNext)
                        } icon: {
                            ThemeIcon(.system("forward.end"), family: .row)
                        }
                        .foregroundStyle(isPaid ? Theme.textPrimary : Theme.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .minimumTapTarget()
                    }
                    .disabled(!isPaid)
                    .accessibilityIdentifier("test-data-look-next")
                } else {
                    Button {
                        lookTest?.start()
                    } label: {
                        Label {
                            Text(L10n.testDataLookStart)
                        } icon: {
                            ThemeIcon(.system("checkmark.seal"), family: .row)
                        }
                        .foregroundStyle(isPaid ? Theme.textPrimary : Theme.textSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .minimumTapTarget()
                    }
                    .disabled(!isPaid || lookTest == nil || lookTest?.isLimitReached == true)
                    .accessibilityIdentifier("test-data-look-start")
                }
                Button {
                    lookTest?.startOver()
                } label: {
                    Label {
                        Text(L10n.testDataLookStartOver)
                    } icon: {
                        ThemeIcon(.art(.reset), family: .row)
                    }
                    .foregroundStyle(isPaid ? Theme.textPrimary : Theme.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .disabled(!isPaid || lookTest == nil)
                .accessibilityIdentifier("test-data-look-start-over")
                if !isPaid {
                    Text(L10n.testDataLookPaid)
                        .secondaryText()
                        .accessibilityIdentifier("test-data-look-paid")
                }
                if let lookTest, case .finished(let stopped) = lookTest.phase {
                    Text(finishLine(lookTest, stopped: stopped))
                        .accessibilityIdentifier("test-data-look-result")
                    if let offered = lookTest.offered {
                        Text(L10n.testDataLookCounts(String(offered), String(lookTest.alreadyTested), String(lookTest.newCount)))
                            .secondaryText()
                            .accessibilityIdentifier("test-data-look-counts")
                    }
                }
            }
        }
        .cardRow()
    }

    /// The "Bag looks" row (M7-T154): read-only counters of the bag looks since the app started, for the owner's phone.
    /// Only fixed text and numbers; nothing is kept or sent.
    @ViewBuilder
    private var looksSection: some View {
        let counts = diagnostics
        Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(L10n.testDataLooksTitle)
                    .font(.headline)
                Text(L10n.testDataLooksPictures(String(counts.picturesRead), String(counts.picturesNotRead)))
                    .secondaryText()
                Text(L10n.testDataLooksMade(String(counts.cleanLooks), String(counts.fallbackLooks), String(counts.poorLooks), String(counts.couldNotRun)))
                    .secondaryText()
                Text(L10n.testDataLooksLast(Self.stageName(counts.lastStage)))
                    .secondaryText()
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("test-data-looks")
        }
        .cardRow()
    }

    /// "Copy log" (M7-T155, owner 2026-12-11): puts the look log on the clipboard, with a header of the app, the system,
    /// the rule version, the row's counts and the Bag looks counters. This only writes the clipboard when the owner taps:
    /// nothing is sent anywhere and nothing is stored. The log holds ids and numbers only, never a name or a picture.
    @ViewBuilder
    private var copyLogSection: some View {
        Section {
            Button {
                let row = BagLookLogHeader.rowText(
                    offered: lookTest?.offered,
                    alreadyTested: lookTest?.alreadyTested ?? 0,
                    newCount: lookTest?.newCount ?? 0,
                    fetchFailed: lookTest?.fetchFailed ?? false
                )
                let header = BagLookLogHeader.current(row: row, diagnostics: diagnostics)
                UIPasteboard.general.string = BagLookLog.shared.text(header: header)
                isLogCopied = true
            } label: {
                Label {
                    Text(L10n.testDataLogCopy)
                } icon: {
                    ThemeIcon(.art(.list), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .accessibilityIdentifier("test-data-copy-log")
            if isLogCopied {
                Text(L10n.testDataLogCopied)
                    .secondaryText()
                    .accessibilityIdentifier("test-data-log-copied")
            }
        }
        .cardRow()
    }

    /// The name of the last stage that went wrong (M7-T154), in the catalogue's words.
    private static func stageName(_ stage: BagLookStage?) -> String {
        switch stage {
        case nil: return L10n.testDataLooksStageNone()
        case .decode?: return L10n.testDataLooksStageDecode()
        case .visionError(let code)?: return L10n.testDataLooksStageVision(String(code))
        case .art?: return L10n.testDataLooksStageArt()
        case .pixels?: return L10n.testDataLooksStagePixels()
        case .crop?: return L10n.testDataLooksStageCrop()
        }
    }

    private func finishLine(_ test: HighlightBulkTest, stopped: Bool) -> String {
        if test.fetchFailed {
            return L10n.testDataLookFailedText()
        }
        if stopped {
            return L10n.testDataLookStopped(String(test.done), String(test.total))
        }
        if test.total == 0 || test.done == 0 {
            return test.allOfferedAlreadyTested ? L10n.testDataLookAllTriedText() : L10n.testDataLookNoneText()
        }
        return L10n.testDataLookFinished(String(test.done), String(test.total))
    }

    /// The test's parts: the session's pictures and looks, the report, and the day ledger (this phone only).
    @MainActor
    private static func makeLookTest(store: AccountStore, client: APIClient) -> HighlightBulkTest {
        let ledger = HighlightDayLedger()
        let looks = store.catalogueSession.cardLooks(maker: .app(vision: store.packageVision))
        let pictures = store.catalogueSession.pictures(reading: client)
        return HighlightBulkTest(
            ledger: ledger,
            reporter: HighlightLookReporter(ledger: ledger, send: HighlightLookReporter.live(client: client)),
            looks: looks,
            read: { id in await pictures.data(for: id) },
            fetch: HighlightBulkTest.liveFetch(client: client, ledger: ledger),
            isPaused: { pictures.isPaused }
        )
    }

    private var resultLine: LocalizedStringKey? {
        switch model.result {
        case .untouched: return nil
        case .added: return L10n.testDataAdded
        case .alreadyThere: return L10n.testDataAlreadyThere
        case .removed: return L10n.testDataRemoved
        case .failed: return L10n.testDataFailed
        }
    }
}
