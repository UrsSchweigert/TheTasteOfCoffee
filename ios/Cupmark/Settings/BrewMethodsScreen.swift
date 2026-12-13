import SwiftUI

/// Settings > Brewing methods (M9-T5, ADR 0071 point 2): the master switch "Advanced brewing techniques" and one
/// switch per advanced method, in the vocabulary's `order`. The brew form's picker offers the basic methods and what
/// is switched on here (`BrewMethodChoices`). Kept on this phone only (`BrewMethodSettings`): nothing is written to
/// the store, queued or sent. No control takes typed text.
///
/// While the master switch is on, every row shows on and cannot be changed: they are all offered. The rows' own
/// choices are kept and come back when the master switch goes off.
struct BrewMethodsScreen: View {
    @State private var model: BrewMethodSettingsModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    init(settings: BrewMethodSettings = .standard, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        _model = State(initialValue: BrewMethodSettingsModel(settings: settings))
        self.vocabulary = vocabulary
        self.language = language
    }

    var body: some View {
        List {
            Section {
                Toggle(isOn: Binding(get: { model.allAdvanced }, set: { value in model.setAllAdvanced(value) })) {
                    Text(L10n.settingsMethodsAllAdvanced)
                }
                .tint(Theme.accent)
                .minimumTapTarget()
                .accessibilityIdentifier("settings-methods-advanced")
            } footer: {
                Text(L10n.settingsMethodsFooter)
                    .sectionNotePlate()
            }
            .cardRow()
            Section {
                ForEach(model.methods) { method in
                    Toggle(isOn: Binding(get: { model.isOffered(method) }, set: { value in model.setEnabled(value, for: method) })) {
                        // Vocabulary labels come from contracts/i18n, not the String Catalog.
                        Text(verbatim: VocabularyLabels.label(for: method, in: vocabulary, language: language))
                    }
                    .tint(Theme.accent)
                    .minimumTapTarget()
                    .disabled(model.allAdvanced)
                    .accessibilityIdentifier("settings-method-\(method.rawValue)")
                }
            }
            .cardRow()
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.settingsMethodsTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("settings-methods")
    }
}
