import SwiftUI

/// Settings, then Export (M2-T30). One button runs `ExportModel.export()`; the file it makes
/// is offered with `ShareLink` and deleted when the user taps Done or leaves the screen.
struct ExportScreen: View {
    @State private var model: ExportModel

    init(model: ExportModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        List {
            // A header with text on the first section, not a lone badge row that looked like a button (M2-T81);
            // the share link has the share picture (M2-T80).
            Section {
                Button {
                    Task {
                        await model.export()
                    }
                } label: {
                    ThemePillLabel(kind: .amber, title: L10n.exportStart)
                }
                .buttonStyle(.titlePill(.amber))
                .disabled(model.isPreparing)
                .accessibilityIdentifier("export-start")
                if model.isPreparing {
                    HStack {
                        ProgressView()
                            .accessibilityHidden(true)
                        Text(L10n.exportPreparing)
                    }
                    .accessibilityElement(children: .combine)
                }
            } header: {
                ThemeBeanFormHeader(title: L10n.exportTitle, hidesTitleFromVoiceOver: true, info: InfoSpec(L10n.exportFooter, identifier: "info-export-footer"))
            } footer: {
                // Ratings keep the scale they were made with (M2-T140, ADR 0057): the file holds them as stored.
                Text(L10n.exportScaleNote)
                    .sectionNotePlate()
                    .accessibilityIdentifier("export-scale-note")
            }
            .cardRow()
            switch model.state {
            case .ready(let file):
                Section {
                    ShareLink(item: file.url) {
                        Label {
                            Text(L10n.exportShare)
                        } icon: {
                            ThemeGlyph(Theme.Art.iconShare)
                                .foregroundStyle(Theme.accent)
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(Theme.textPrimary)
                    }
                    .accessibilityIdentifier("export-share")
                    Button {
                        model.discardFile()
                    } label: {
                        ThemePillLabel(kind: .dark, title: L10n.exportDone)
                    }
                    .buttonStyle(.titlePill(.dark))
                    .accessibilityIdentifier("export-done")
                } footer: {
                    if file.hasPendingChanges {
                        Text(L10n.exportPendingChanges)
                            .sectionNotePlate()
                    }
                }
                .cardRow()
            case .failed(let failure):
                Section {
                    Text(ExportScreen.message(for: failure))
                        .accessibilityIdentifier("export-failure")
                }
                .cardRow()
            case .idle, .preparing:
                EmptyView()
            }
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.exportTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onDisappear {
            model.discardFile()
        }
    }

    /// The localised message of a failure.
    static func message(for failure: ExportModel.Failure) -> LocalizedStringKey {
        switch failure {
        case .offline: return L10n.exportFailedOffline
        case .tooLarge: return L10n.exportFailedTooLarge
        case .signInRequired: return L10n.exportFailedSignIn
        case .tooManyRequests: return L10n.exportFailedTooManyRequests
        case .unavailable: return L10n.exportFailedUnavailable
        case .fileNotWritten: return L10n.exportFailedFile
        }
    }
}
