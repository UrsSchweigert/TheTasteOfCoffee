import SwiftUI

/// Pushes Settings from the shelf (a value route, so the screen and its model are made only
/// when it opens).
struct SettingsRoute: Hashable {}

/// Settings, one tap from the shelf (the gear at the top right of the title screen). The screen has no section
/// headings (M2-T122): the grouped boxes are the grouping, and an explanation icon sits at the right end of the row
/// it explains (`RowWithInfo`). Each topic is its own section, built by its own function: Statistics (a link, since M2-T59; the title screen has
/// no bottom bar any more), Privacy (the consent, M2-T29), Export (M2-T30), the removal of other accounts'
/// data on this device (M2-T30), the data sources (M2-T146), and the account: Sign Out (M2-T51) and Delete Account (M2-T31).
/// No control in Settings takes typed text; Send Feedback (M4-T27) pushes the one screen that does.
/// Export and account deletion are pushed screens outside `Settings/`, which read what they
/// need from the environment, so no settings file touches the API client.
struct SettingsScreen: View {
    let account: AccountID?
    let store: AccountStore
    @Environment(SyncHost.self) private var sync: SyncHost?
    @State private var model: SettingsModel
    @State private var localData: LocalDataModel?
    /// The nearby section's choices (M2-T73b); nil in previews, which show no section.
    private let nearby: NearbySettingsModel?
    private let vocabulary: VocabularyStore?
    private let language: VocabularyLanguage
    @State private var isConfirmingRemoval = false
    @State private var isConfirmingSignOut = false
    /// For the sign-out row (M2-T51); nil in previews and the UI-test screen, which show no row.
    @Environment(AuthModel.self) private var auth: AuthModel?
    /// The StoreKit purchase layer (M4-T21); nil in a build without a stage configuration.
    @Environment(\.subscriptionStore) private var subscriptions
    /// The explainer video (M2-T124); nil until the owner has published it.
    @Environment(\.explainerVideoURL) private var explainerVideoURL

    /// `account` is the signed-in account; without it the export and local data sections are
    /// left out and the consent still works. `backup` and `folders` are the device's brew photo
    /// backup setting and photo folders (M2-T45); the app uses the standard ones.
    init(
        account: AccountID? = nil,
        store: AccountStore,
        backup: BrewPhotoBackupSetting = .standard,
        folders: BrewPhotoFolders? = .standard,
        nearby: NearbySettingsModel? = nil,
        vocabulary: VocabularyStore? = nil,
        language: VocabularyLanguage = .en
    ) {
        self.account = account
        self.store = store
        self.nearby = nearby
        self.vocabulary = vocabulary
        self.language = language
        _model = State(initialValue: SettingsModel(store: store, backup: backup, folders: folders))
        _localData = State(initialValue: account.map { LocalDataModel(account: $0) })
    }

    var body: some View {
        List {
            statisticsSection
            privacySection
            nearbySection
            brewPhotoBackupSection
            methodsSection
            subscriptionSection
            notesSection
            feedbackSection
            exportSection
            explainerVideoSection
            sourcesSection
            localDataSection
            accountSection
        }
        .listSectionSpacing(.compact)
        .marbleScreen()
        .navigationTitle(Text(L10n.settingsTitle))
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("settings")
        .alert(L10n.localDataConfirmTitle, isPresented: $isConfirmingRemoval) {
            Button(L10n.commonCancel, role: .cancel) {}
            Button(role: .destructive) {
                localData?.removeOtherAccounts()
            } label: {
                Text(L10n.localDataRemoveConfirm)
            }
        } message: {
            Text(L10n.localDataConfirmMessage)
        }
        .onAppear {
            model.reload()
            localData?.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            // A pull may bring the consent chosen on another device.
            model.reload()
        }
    }

    // MARK: - Sections

    /// The personal statistics (M2-T59: they moved here from the title screen's bottom bar). A value
    /// link to `StatisticsRoute`, whose screen the shelf registers at the stack root; the
    /// identifier `shelf-statistics` is the one the link had on the shelf.
    private var statisticsSection: some View {
        Section {
            NavigationLink(value: StatisticsRoute()) {
                Label {
                    Text(L10n.statisticsTitle)
                } icon: {
                    // A one-colour picture, drawn in the accent colour (the amber of the art is
                    // too pale on a cream row). Decorative.
                    ThemeRowIcon(icon: Theme.Art.iconStatistics)
                }
            }
            .accessibilityIdentifier("shelf-statistics")
        }
        .cardRow()
    }

    /// The consent (D1, ADR 0017): opt-in, and turning it off keeps every personal feature.
    private var privacySection: some View {
        Section {
            // One summary sentence beside the toggle and the full text behind the icon in the same row (owner,
            // 2026-12-02, M2-T114). The onboarding consent screen, where people agree, keeps the full text.
            RowWithInfo(InfoSpec(L10n.settingsConsentFooter, identifier: "info-settings-consent"), subject: L10n.settingsConsentToggle) {
                Toggle(isOn: Binding(
                    get: { model.contributesToAggregates },
                    set: { value in model.setContributesToAggregates(value) }
                )) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L10n.settingsConsentToggle)
                        Text(L10n.settingsConsentSummary)
                            .font(.footnote)
                            .secondaryText()
                    }
                }
                .tint(Theme.accent)
                .disabled(model.loadFailed)
                .accessibilityHint(Text(L10n.settingsConsentHint))
                .accessibilityIdentifier("settings-consent")
            }
            if model.loadFailed {
                Text(L10n.settingsLoadFailed)
                    .secondaryText()
            }
            if model.saveFailed {
                Label {
                    Text(L10n.settingsConsentSaveFailed)
                } icon: {
                    ThemeGlyph(Theme.Art.iconWarning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
        }
        .cardRow()
    }

    /// The subscription (M4-T22): state, date, Manage subscription and Restore Purchases.
    private var subscriptionSection: some View {
        SubscriptionSettingsSection(store: subscriptions)
    }

    /// Where private notes live (M4-T20, ADR 0044): a row that names them, with the one sentence behind its icon
    /// (M2-T114: four lines on the smallest phone were a card of their own). No control.
    private var notesSection: some View {
        Section {
            RowWithInfo(InfoSpec(L10n.settingsNotesFooter, identifier: "info-settings-notes-note"), subject: L10n.settingsNotesRow) {
                Text(L10n.settingsNotesRow)
                    .foregroundStyle(Theme.textPrimary)
                    .minimumTapTarget()
            }
        }
        .cardRow()
    }

    /// Feedback to the operator (M4-T27, ADR 0043): one row that pushes the feedback screen, which
    /// holds the one typed-text control of the feature. Left out where there is no vocabulary
    /// (previews), as the topic labels come from it.
    @ViewBuilder
    private var feedbackSection: some View {
        if let vocabulary {
            Section {
                NavigationLink {
                    FeedbackDestination(vocabulary: vocabulary, language: language)
                } label: {
                    Label {
                        Text(L10n.settingsFeedbackRow)
                    } icon: {
                        ThemeGlyph(Theme.Art.iconShare)
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .minimumTapTarget()
                .accessibilityIdentifier("settings-feedback")
            } footer: {
                Text(L10n.settingsFeedbackFooter)
                    .sectionNotePlate()
            }
            .cardRow()
        }
    }

    /// Brewing methods (M9-T5, ADR 0071): one row that pushes the page with the switch for the advanced methods and
    /// one switch per method. Left out where there is no vocabulary (previews), as the method labels come from it.
    @ViewBuilder
    private var methodsSection: some View {
        if let vocabulary {
            Section {
                NavigationLink {
                    BrewMethodsScreen(vocabulary: vocabulary, language: language)
                } label: {
                    Label {
                        Text(L10n.settingsMethodsTitle)
                    } icon: {
                        ThemeGlyph(Theme.Art.iconList)
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .minimumTapTarget()
                .accessibilityIdentifier("settings-methods-row")
            }
            .cardRow()
        }
    }

    /// Brew photos in the device backup (M2-T45, ADR 0033 addendum): per device, off by default,
    /// not synced. The footer says what the current state means.
    private var brewPhotoBackupSection: some View {
        let info = InfoSpec(model.brewPhotosInBackup ? L10n.settingsPhotoBackupFooterOn : L10n.settingsPhotoBackupFooterOff, identifier: "info-settings-photo-backup-footer")
        return Section {
            RowWithInfo(info, subject: L10n.settingsPhotoBackupToggle) {
                Toggle(isOn: Binding(
                    get: { model.brewPhotosInBackup },
                    set: { value in model.setBrewPhotosInBackup(value) }
                )) {
                    Text(L10n.settingsPhotoBackupToggle)
                }
                .tint(Theme.accent)
                .minimumTapTarget()
                .accessibilityLabel(Text(L10n.settingsPhotoBackupToggle))
                .accessibilityHint(Text(info.text))
                .accessibilityIdentifier("settings-photo-backup")
            }
            if model.backupApplyFailed {
                Label {
                    Text(L10n.settingsPhotoBackupApplyFailed)
                } icon: {
                    ThemeGlyph(Theme.Art.iconWarning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
        }
        .cardRow()
    }

    /// Nearby roasters and coffee shops (M2-T73b): a switch that hides the section of the title screen and one
    /// menu picker of radii per list, picked by id. Kept on this device only (`NearbySettings`).
    @ViewBuilder
    private var nearbySection: some View {
        if let nearby, let vocabulary {
            Section {
                RowWithInfo(InfoSpec(L10n.settingsNearbyFooter, identifier: "info-settings-nearby-footer"), subject: L10n.settingsNearbyToggle) {
                    Toggle(isOn: Binding(get: { nearby.isShown }, set: { nearby.setShown($0) })) {
                        Text(L10n.settingsNearbyToggle)
                    }
                    .tint(Theme.accent)
                    .minimumTapTarget()
                    .accessibilityIdentifier("settings-nearby-toggle")
                }
                MenuPickerRow(
                    title: L10n.settingsNearbyRoasterRadius,
                    valueText: Text(verbatim: VocabularyLabels.label(for: nearby.roasterRadius, in: vocabulary, language: language)),
                    identifier: "settings-nearby-roaster-radius",
                    selection: Binding(get: { nearby.roasterRadius }, set: { nearby.selectRoasterRadius($0) })
                ) {
                    ForEach(Vocabulary.RoasterRadius.allCases) { radius in
                        Text(verbatim: VocabularyLabels.label(for: radius, in: vocabulary, language: language))
                            .tag(radius)
                    }
                }
                // The distance of "Artisan Roasters" (M7-T105): 50 km (the standard) or 100 km, the two entries of the
                // roaster radii that screen offers; the same choice as the control at the top of that screen.
                MenuPickerRow(
                    title: L10n.settingsNearbyNearMeDistance,
                    valueText: Text(verbatim: VocabularyLabels.label(for: nearby.nearMeDistance, in: vocabulary, language: language)),
                    identifier: "settings-nearby-near-me-distance",
                    selection: Binding(get: { nearby.nearMeDistance }, set: { nearby.selectNearMeDistance($0) })
                ) {
                    ForEach(Vocabulary.RoasterRadius.nearMeChoices) { radius in
                        Text(verbatim: VocabularyLabels.label(for: radius, in: vocabulary, language: language))
                            .tag(radius)
                    }
                }
                MenuPickerRow(
                    title: L10n.settingsNearbyCoffeeShopRadius,
                    valueText: Text(verbatim: VocabularyLabels.label(for: nearby.coffeeShopRadius, in: vocabulary, language: language)),
                    identifier: "settings-nearby-coffee-shop-radius",
                    selection: Binding(get: { nearby.coffeeShopRadius }, set: { nearby.selectCoffeeShopRadius($0) })
                ) {
                    ForEach(Vocabulary.CoffeeShopRadius.allCases) { radius in
                        Text(verbatim: VocabularyLabels.label(for: radius, in: vocabulary, language: language))
                            .tag(radius)
                    }
                }
            }
            .cardRow()
        }
    }

    /// CSV export (M2-T30).
    private var exportSection: some View {
        Section {
            NavigationLink {
                ExportDestination(store: store)
            } label: {
                Label {
                    Text(L10n.exportTitle)
                } icon: {
                    ThemeGlyph(Theme.Art.iconShare)
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            .accessibilityIdentifier("settings-export")
        }
        .cardRow()
    }

    /// "Watch how it works" (M2-T124): the explainer video in the browser, the same link as on the welcome. Only while
    /// there is a video (`ExplainerVideoLink`).
    @ViewBuilder
    private var explainerVideoSection: some View {
        if let explainerVideoURL {
            Section {
                ExplainerVideoButton(url: explainerVideoURL, identifier: "settings-explainer-video")
            }
            .cardRow()
        }
    }

    /// Where the catalogue's data and pictures come from (M2-T146): one row that pushes the Sources page.
    private var sourcesSection: some View {
        Section {
            NavigationLink {
                SourcesScreen()
            } label: {
                Label {
                    Text(L10n.sourcesTitle)
                } icon: {
                    ThemeGlyph(Theme.Art.iconList)
                        .foregroundStyle(Theme.accent)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            .minimumTapTarget()
            .accessibilityIdentifier("settings-sources")
        }
        .cardRow()
    }

    /// The account (M2-T51, M2-T31): "Sign out" with its confirmation, then account deletion,
    /// which pushes the two confirmation steps (`AccountDeletionDestination`). The dialog sits on
    /// the sign-out button, which stays on screen until the sign-out replaces the whole stack.
    private var accountSection: some View {
        Section {
            if let auth {
                Button {
                    isConfirmingSignOut = true
                } label: {
                    Label {
                        Text(L10n.accountSignOut)
                    } icon: {
                        ThemeGlyph(Theme.Art.iconSignOut)
                            .foregroundStyle(Theme.accent)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .minimumTapTarget()
                .accessibilityIdentifier("settings-sign-out")
                .alert(L10n.accountSignOutConfirmTitle, isPresented: $isConfirmingSignOut) {
                    Button(L10n.commonCancel, role: .cancel) {}
                    Button(role: .destructive) {
                        Task {
                            await auth.signOut()
                        }
                    } label: {
                        Text(L10n.accountSignOut)
                    }
                }
            }
            RowWithInfo(InfoSpec(L10n.accountDeletionSettingsFooter, identifier: "info-account-deletion-settings-footer"), subject: L10n.accountDeletionTitle) {
                NavigationLink {
                    AccountDeletionDestination()
                } label: {
                    Label {
                        Text(L10n.accountDeletionTitle)
                    } icon: {
                        ThemeGlyph(Theme.Art.iconDeleteAccount)
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(.red)
                    // The whole width left of the info icon opens the screen, not only the words.
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .accessibilityIdentifier("settings-delete-account")
            }
        }
        .cardRow()
    }

    /// Removal of other accounts' data on this device (M2-T30).
    @ViewBuilder
    private var localDataSection: some View {
        if let localData {
            Section {
                // The explanation is only for data that is there to remove.
                RowWithInfo(
                    localData.otherAccountCount == 0 ? nil : InfoSpec(L10n.localDataFooter, identifier: "info-local-data-footer"),
                    subject: L10n.localDataRemove
                ) {
                    Button(role: .destructive) {
                        isConfirmingRemoval = true
                    } label: {
                        Label {
                            Text(L10n.localDataRemove)
                        } icon: {
                            ThemeGlyph(Theme.Art.iconTrash)
                                .accessibilityHidden(true)
                        }
                        // A destructive row: the system red, named, not the inherited tint; dimmed when nothing can be removed (M2-T81).
                        .foregroundStyle(localData.otherAccountCount == 0 ? Theme.textSecondary : Color.red)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .minimumTapTarget()
                    }
                    .ownTapInSharedRow()
                    .disabled(localData.otherAccountCount == 0)
                    .accessibilityIdentifier("settings-remove-local-data")
                }
                switch localData.result {
                case .untouched:
                    EmptyView()
                case .removed:
                    Text(L10n.localDataRemoved)
                case .failed:
                    Text(L10n.localDataFailed)
                }
            } footer: {
                if localData.otherAccountCount == 0 {
                    Text(L10n.localDataNone)
                        .sectionNotePlate()
                }
            }
            .cardRow()
        }
    }
}
