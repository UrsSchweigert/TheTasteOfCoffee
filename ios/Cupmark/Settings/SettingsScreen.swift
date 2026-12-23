import SwiftUI

/// Pushes Settings from the shelf (a value route, so the screen and its model are made only
/// when it opens).
struct SettingsRoute: Hashable {}

/// Settings, one tap from the shelf (the gear at the top right of the title screen). Four headed groups (M14-T22,
/// reversing the "no headings" wish of M2-T122): Your data, Privacy, Subscription and About, in the order and with the
/// rows of `SettingsLayout`. An explanation icon sits at the right end of the row it explains (`RowWithInfo`). Each
/// topic is built by its own function (Statistics left Settings: the "Your week" card of the title screen opens it,
/// M14-T20): the consent (M2-T29), export (M2-T30), the removal of other accounts' data on this device (M2-T30), the
/// data sources (M2-T146), Sign Out (M2-T51) and Delete Account (M2-T31).
/// No control in Settings takes typed text; Send Feedback (M4-T27) pushes the one screen that does.
/// Export and account deletion are pushed screens outside `Settings/`, which read what they
/// need from the environment, so no settings file touches the API client.
struct SettingsScreen: View {
    let account: AccountID?
    let store: AccountStore
    @Environment(SyncHost.self) private var sync: SyncHost?
    @State private var model: SettingsModel
    /// The sharing row (ADR 0102): the opt-in switch, the subscriber's switch or the explanation.
    @State private var sharingRow: SharingRowModel
    @State private var isShowingSharingPaywall = false
    /// The three sharing answers and the offers switch while the lawyer preview is on (ADR 0112, 0113).
    @State private var sharingAnswers: SharingAnswersModel
    /// The shelf statistics switch (ADR 0086 point 4).
    @State private var shelfStatistics: ShelfStatisticsModel
    /// The coach consent, its credits and the review switch (ADR 0078).
    @State private var coach: CoachSettingsModel
    @Environment(\.resolvedCoachService) private var coachService
    @State private var localData: LocalDataModel?
    /// The nearby section's choices (M2-T73b); nil in previews, which show no section.
    private let nearby: NearbySettingsModel?
    private let vocabulary: VocabularyStore?
    private let language: VocabularyLanguage
    /// Whether this build is a test build (M7-T144); the "Test data" row exists only then.
    private let testDataGate: TestDataGate
    @State private var isConfirmingRemoval = false
    @State private var isConfirmingSignOut = false
    /// For the sign-out row (M2-T51); nil in previews and the UI-test screen, which show no row.
    @Environment(AuthModel.self) private var auth: AuthModel?
    /// The StoreKit purchase layer (M4-T21); nil in a build without a stage configuration.
    @Environment(\.subscriptionStore) private var subscriptions
    /// The account's entitlement (the real one, or the hidden preview's) and the preview, for the sharing row.
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.offerPreview) private var offerPreview
    /// The explainer video (M2-T124); nil until the owner has published it.
    @Environment(\.explainerVideoURL) private var explainerVideoURL
    /// The App Store's write-review page (M4-T58); nil until the app has an App Store id.
    @Environment(\.appStoreReviewURL) private var appStoreReviewURL
    @Environment(\.openURL) private var openURL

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
        language: VocabularyLanguage = .en,
        testDataGate: TestDataGate = .live
    ) {
        self.account = account
        self.store = store
        self.nearby = nearby
        self.vocabulary = vocabulary
        self.language = language
        self.testDataGate = testDataGate
        _model = State(initialValue: SettingsModel(store: store, backup: backup, folders: folders))
        _sharingRow = State(initialValue: SharingRowModel(store: store))
        _sharingAnswers = State(initialValue: SharingAnswersModel(store: store))
        _shelfStatistics = State(initialValue: ShelfStatisticsModel(store: store))
        _coach = State(initialValue: CoachSettingsModel(store: store))
        _localData = State(initialValue: account.map { LocalDataModel(account: $0) })
    }

    var body: some View {
        List {
            // Four headed groups (M14-T22, review N10): the order and the rows of each are `SettingsLayout`.
            ForEach(SettingsLayout.groups, id: \.self) { group in
                if group == .subscription {
                    // The subscription box is a section of its own, with the heading on it.
                    subscriptionGroup(group)
                } else {
                    Section {
                        ForEach(SettingsLayout.rows(in: group, previewSwitch: store.previewSwitch), id: \.self) { row in
                            rowView(row)
                        }
                    } header: {
                        ThemeFormHeader(title: group.title)
                            .accessibilityIdentifier(group.headingIdentifier)
                    }
                    .cardRow()
                }
            }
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
            sharingRow.reload()
            sharingAnswers.reload()
            shelfStatistics.reload()
            coach.reload()
            localData?.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: store)) { _ in
            // A pull may bring the consent chosen on another device.
            model.reload()
            sharingRow.reload()
            sharingAnswers.reload()
            shelfStatistics.reload()
            coach.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: SharingSyncState.didChangeNotification, object: store.shared.sharing).receive(on: DispatchQueue.main)) { _ in
            sharingRow.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task { await pullIfSharingIsBehind() }
        }
        .task {
            await pullIfSharingIsBehind()
        }
        .task {
            // A person with paid access asks the coach's status once; a free person asks nothing.
            let paid = await entitlementProvider?.current().canAddOrEditPaidContent() ?? false
            await coach.loadStatus(hasPaidAccess: paid, service: coachService)
        }
    }

    /// After a purchase (or a lapse) the entitlement is newer than the server's last `sharing` answer; the pull
    /// (`GET /profile`) brings `opt_out_available` up to date before the switch shows.
    private func pullIfSharingIsBehind() async {
        let real = await entitlementProvider.underlyingProvider?.current() ?? .free
        if sharingRow.needsPull(for: real) {
            sync?.requestPull()
        }
    }

    // MARK: - Sections

    /// The rows of one entry of `SettingsLayout`; empty where the screen has not what the row needs (previews, no sign-in).
    @ViewBuilder
    private func rowView(_ row: SettingsRow) -> some View {
        switch row {
        case .methods: methodsRows
        case .nearby: nearbyRows
        case .photoBackup: brewPhotoBackupRows
        case .freshnessReminders: FreshnessReminderRows()
        case .export: exportRows
        case .localData: localDataRows
        case .testData: testDataRows
        case .consent: consentRows
        case .shelfStatistics: shelfStatisticsRows
        case .coach: CoachSettingsRows(model: coach, part: .coach)
        case .coachReview: CoachSettingsRows(model: coach, part: .review)
        case .notes: notesRows
        case .signOut: signOutRows
        case .deleteAccount: deleteAccountRows
        case .subscription: EmptyView()
        case .whatsNew: whatsNewRows
        case .explainerVideo: explainerVideoRows
        case .sources: sourcesRows
        case .feedback: feedbackRows
        case .rateApp: rateAppRows
        }
    }

    /// The sharing row, once (ADR 0102): the opt-in as before while a switch is off, else the subscriber's switch or the
    /// explanation with "View plans".
    @ViewBuilder
    private var consentRows: some View {
        let preview = offerPreview?.mode
        if store.previewSwitch.isOn {
            // The lawyer preview (ADR 0112, 0113): the three answers and the offers switch replace the rows below.
            SharingAnswersRows(model: sharingAnswers)
        } else {
            switch sharingRow.presentation(preview: preview) {
            case .optIn: optInRows
            case .subscriberSwitch: subscriberSharingRows(preview: preview)
            case .explanation: sharingExplanationRows
            }
        }
    }

    /// The shelf statistics switch (ADR 0086 point 4): off by default, a choice of its own, with the approved wording.
    private var shelfStatisticsRows: some View {
        Group {
            RowWithInfo(InfoSpec(L10n.shelfStatsFull, identifier: "info-settings-shelf-statistics"), subject: L10n.shelfStatsSettingsTitle) {
                Toggle(isOn: Binding(
                    get: { shelfStatistics.isOn },
                    set: { value in shelfStatistics.set(value) }
                )) {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.shelfStatsSettingsTitle)
                            Text(L10n.shelfStatsSettingsSubtitle)
                                .font(.footnote)
                                .secondaryText()
                        }
                    } icon: {
                        ThemeIcon(.art(.group), family: .row)
                    }
                }
                .tint(Theme.accent)
                .minimumTapTarget()
                .disabled(shelfStatistics.loadFailed)
                .accessibilityHint(Text(L10n.shelfStatsSettingsHint))
                .accessibilityIdentifier("settings-shelf-statistics")
            }
            Text(L10n.shelfStatsUnderSwitch)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
            if shelfStatistics.saveFailed {
                Label {
                    Text(L10n.settingsConsentSaveFailed)
                } icon: {
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
        }
    }

    /// A subscriber's switch: sharing on by default; turning it off asks nothing more and the text says when the
    /// ratings leave the numbers.
    private func subscriberSharingRows(preview: OfferPreviewModel.Mode?) -> some View {
        Group {
            Toggle(isOn: Binding(
                get: { sharingRow.isSharing(preview: preview) },
                set: { value in sharingRow.setSharing(value, preview: preview) }
            )) {
                Label {
                    Text(L10n.settingsSharingPaidToggle)
                } icon: {
                    ThemeIcon(.art(.group), family: .row)
                }
            }
            .tint(Theme.accent)
            .minimumTapTarget()
            .accessibilityIdentifier("settings-sharing")
            Text(L10n.settingsSharingPaidMessage)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("settings-sharing-message")
            if sharingRow.saveFailed {
                Label {
                    Text(L10n.settingsConsentSaveFailed)
                } icon: {
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
        }
    }

    /// Free people and the trial: what happens with their ratings, and "View plans". No switch.
    private var sharingExplanationRows: some View {
        Group {
            VStack(alignment: .leading, spacing: 6) {
                Label {
                    Text(L10n.settingsSharingFreeTitle)
                } icon: {
                    ThemeIcon(.art(.group), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
                Text(L10n.settingsSharingFreeMessage)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("settings-sharing-explanation")
            Button {
                isShowingSharingPaywall = true
            } label: {
                Label {
                    Text(L10n.settingsSubscriptionPlans)
                } icon: {
                    ThemeIcon(.system("sparkles"), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .accessibilityHint(Text(L10n.settingsSubscriptionPlansHint))
            .accessibilityIdentifier("settings-sharing-plans")
            .sheet(isPresented: $isShowingSharingPaywall) {
                PaywallSheet(store: subscriptions)
            }
        }
    }

    /// The consent (D1, ADR 0017): opt-in, and turning it off keeps every personal feature.
    private var optInRows: some View {
        Group {
            // One summary sentence beside the toggle and the full text behind the icon in the same row (owner,
            // 2026-12-02, M2-T114). The onboarding consent screen, where people agree, keeps the full text.
            RowWithInfo(InfoSpec(L10n.settingsConsentFooter, identifier: "info-settings-consent"), subject: L10n.settingsConsentToggle) {
                Toggle(isOn: Binding(
                    get: { model.contributesToAggregates },
                    set: { value in model.setContributesToAggregates(value) }
                )) {
                    Label {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.settingsConsentToggle)
                            Text(L10n.settingsConsentSummary)
                                .font(.footnote)
                                .secondaryText()
                        }
                    } icon: {
                        ThemeIcon(.art(.group), family: .row)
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
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
        }
    }

    /// The subscription (M4-T22): state, date, Manage subscription and Restore Purchases.
    private func subscriptionGroup(_ group: SettingsGroup) -> some View {
        SubscriptionSettingsSection(store: subscriptions, header: group.title, headerIdentifier: group.headingIdentifier)
    }

    /// Where private notes live (M4-T20, ADR 0044): a row that names them, with the one sentence behind its icon
    /// (M2-T114: four lines on the smallest phone were a card of their own). No control.
    private var notesRows: some View {
        Group {
            RowWithInfo(InfoSpec(L10n.settingsNotesFooter, identifier: "info-settings-notes-note"), subject: L10n.settingsNotesRow) {
                Label {
                    Text(L10n.settingsNotesRow)
                } icon: {
                    // The lock says "only on this phone" (private notes are never sent or synced).
                    ThemeIcon(.art(.lock), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
                .minimumTapTarget()
            }
        }
    }

    /// Feedback to the operator (M4-T27, ADR 0043): one row that pushes the feedback screen, which
    /// holds the one typed-text control of the feature. Left out where there is no vocabulary
    /// (previews), as the topic labels come from it.
    @ViewBuilder
    private var feedbackRows: some View {
        if let vocabulary {
            Group {
                NavigationLink {
                    FeedbackDestination(vocabulary: vocabulary, language: language)
                } label: {
                    Label {
                        Text(L10n.settingsFeedbackRow)
                    } icon: {
                        ThemeIcon(.system("bubble.left"), family: .row)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .minimumTapTarget()
                .accessibilityIdentifier("settings-feedback")
                Text(L10n.settingsFeedbackFooter)
                    .font(.footnote)
                    .secondaryText()
            }
        }
    }

    /// "Rate Mokiva" (M4-T58): for everyone, so the store does not only hear from happy people. Opens the App Store's
    /// write-review page; nothing is sent to our API. Left out while the app has no App Store id.
    @ViewBuilder
    private var rateAppRows: some View {
        if let appStoreReviewURL {
            Button {
                openURL(appStoreReviewURL)
            } label: {
                Label {
                    Text(L10n.settingsRateRow)
                } icon: {
                    ThemeIcon(.system("hand.thumbsup"), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .minimumTapTarget()
            .accessibilityHint(Text(L10n.settingsRateHint))
            .accessibilityIdentifier("settings-rate-app")
        }
    }

    /// Brewing methods (M9-T5, ADR 0071): one row that pushes the page with the switch for the advanced methods and
    /// one switch per method. Left out where there is no vocabulary (previews), as the method labels come from it.
    @ViewBuilder
    private var methodsRows: some View {
        if let vocabulary {
            Group {
                NavigationLink {
                    BrewMethodsScreen(vocabulary: vocabulary, language: language)
                } label: {
                    Label {
                        Text(L10n.settingsMethodsTitle)
                    } icon: {
                        ThemeIcon(.art(.addBrew), family: .row)
                    }
                    .foregroundStyle(Theme.textPrimary)
                }
                .minimumTapTarget()
                .accessibilityIdentifier("settings-methods-row")
            }
        }
    }

    /// Brew photos in the device backup (M2-T45, ADR 0033 addendum): per device, off by default,
    /// not synced. The footer says what the current state means.
    private var brewPhotoBackupRows: some View {
        let info = InfoSpec(model.brewPhotosInBackup ? L10n.settingsPhotoBackupFooterOn : L10n.settingsPhotoBackupFooterOff, identifier: "info-settings-photo-backup-footer")
        return Group {
            RowWithInfo(info, subject: L10n.settingsPhotoBackupToggle) {
                Toggle(isOn: Binding(
                    get: { model.brewPhotosInBackup },
                    set: { value in model.setBrewPhotosInBackup(value) }
                )) {
                    Label {
                        Text(L10n.settingsPhotoBackupToggle)
                    } icon: {
                        ThemeIcon(.art(.gallery), family: .row)
                    }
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
                    ThemeGlyph(Theme.Icon.warning)
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Theme.errorText)
            }
        }
    }

    /// Nearby roasters and coffee shops (M2-T73b): a switch that hides the section of the title screen and one
    /// menu picker of radii per list, picked by id. Kept on this device only (`NearbySettings`).
    @ViewBuilder
    private var nearbyRows: some View {
        if let nearby, let vocabulary {
            Group {
                RowWithInfo(InfoSpec(L10n.settingsNearbyFooter, identifier: "info-settings-nearby-footer"), subject: L10n.settingsNearbyToggle) {
                    Toggle(isOn: Binding(get: { nearby.isShown }, set: { nearby.setShown($0) })) {
                        Label {
                            Text(L10n.settingsNearbyToggle)
                        } icon: {
                            ThemeIcon(.art(.roasterMark), family: .row)
                        }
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
                // The distance of "More Artisans" (M7-T105): 50 km (the standard) or 100 km, the two entries of the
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
        }
    }

    /// CSV export (M2-T30).
    private var exportRows: some View {
        Group {
            NavigationLink {
                ExportDestination(store: store)
            } label: {
                Label {
                    Text(L10n.exportTitle)
                } icon: {
                    ThemeIcon(.art(.share), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            .accessibilityIdentifier("settings-export")
        }
    }

    /// "Test data" (M7-T144): pushes the screen that adds and removes the test bags. Only in a test build.
    @ViewBuilder
    private var testDataRows: some View {
        if testDataGate.isOpen {
            NavigationLink {
                TestDataScreen(store: store)
            } label: {
                Label {
                    Text(L10n.settingsTestDataRow)
                } icon: {
                    ThemeIcon(.system("testtube.2"), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            .minimumTapTarget()
            .accessibilityIdentifier("settings-test-data")
        }
    }

    /// "What's new" (M7-T136, M14-T55): the lines of the installed build again, pushed. Only while it has lines.
    @ViewBuilder
    private var whatsNewRows: some View {
        let lines = WhatsNewLines.current()
        if !lines.isEmpty {
            NavigationLink {
                WhatsNewScreen(lines: lines)
            } label: {
                Label {
                    Text(L10n.settingsWhatsNewRow)
                } icon: {
                    ThemeIcon(.system("sparkle"), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            .minimumTapTarget()
            .accessibilityIdentifier("settings-whats-new")
        }
    }

    /// "Watch how it works" (M2-T124): the explainer video in the browser, the same link as on the welcome. Only while
    /// there is a video (`ExplainerVideoLink`).
    @ViewBuilder
    private var explainerVideoRows: some View {
        if let explainerVideoURL {
            ExplainerVideoButton(url: explainerVideoURL, identifier: "settings-explainer-video")
        }
    }

    /// Where the catalogue's data and pictures come from (M2-T146): one row that pushes the Sources page.
    private var sourcesRows: some View {
        Group {
            NavigationLink {
                SourcesScreen()
            } label: {
                Label {
                    Text(L10n.sourcesTitle)
                } icon: {
                    ThemeIcon(.system("text.book.closed"), family: .row)
                }
                .foregroundStyle(Theme.textPrimary)
            }
            .minimumTapTarget()
            .accessibilityIdentifier("settings-sources")
        }
    }

    /// Sign out (M2-T51) with its confirmation. The dialog sits on the sign-out button, which stays on screen until the
    /// sign-out replaces the whole stack. Not shown where there is no sign-in (previews, the UI-test screen).
    @ViewBuilder
    private var signOutRows: some View {
        if let auth {
            Button {
                isConfirmingSignOut = true
            } label: {
                Label {
                    Text(L10n.accountSignOut)
                } icon: {
                    ThemeIcon(.art(.signOut), family: .row)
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
    }

    /// Account deletion (M2-T31), which pushes the two confirmation steps (`AccountDeletionDestination`).
    private var deleteAccountRows: some View {
        RowWithInfo(InfoSpec(L10n.accountDeletionSettingsFooter, identifier: "info-account-deletion-settings-footer"), subject: L10n.accountDeletionTitle) {
            NavigationLink {
                AccountDeletionDestination()
            } label: {
                Label {
                    Text(L10n.accountDeletionTitle)
                } icon: {
                    ThemeIcon(.art(.deleteAccount), family: .row, isDestructive: true)
                }
                .foregroundStyle(.red)
                // The whole width left of the info icon opens the screen, not only the words.
                .frame(maxWidth: .infinity, alignment: .leading)
                .minimumTapTarget()
            }
            .accessibilityIdentifier("settings-delete-account")
        }
    }

    /// Removal of other accounts' data on this device (M2-T30).
    @ViewBuilder
    private var localDataRows: some View {
        if let localData {
            Group {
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
                            ThemeIcon(.art(.trash), family: .row, isDestructive: true)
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
                if localData.otherAccountCount == 0 {
                    Text(L10n.localDataNone)
                        .font(.footnote)
                        .secondaryText()
                }
            }
        }
    }
}
