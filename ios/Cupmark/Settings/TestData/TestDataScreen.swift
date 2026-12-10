import SwiftUI

/// Settings > Test data (M7-T144, owner request 2026-12-10). Only in a TestFlight, sandbox or Debug build
/// (`TestDataGate`): "Add test bags and brews" fills the local store with a few bags and rated brews made from the
/// vocabulary, "Remove test data" takes exactly those away again. The rows stay on this phone: nothing is queued, synced
/// or sent (ADR 0091). No control takes typed text.
struct TestDataScreen: View {
    @State private var model: TestDataModel
    @State private var isConfirmingRemoval = false

    init(store: AccountStore) {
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
