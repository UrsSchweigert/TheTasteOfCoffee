import SwiftUI
import UIKit

/// "Roasters near me" (M7-T88, ADR 0070 point 3): the CoffeeDB roasters within 50 km (the standard) or 100 km, sorted by
/// the distance of their town from the position of the phone, which stays on the phone. A small segmented control at the
/// top switches the distance (M7-T105); the choice is kept on the phone only (`NearbySettings`). Rows are dense: one
/// compact row per roaster. Identifiers: `near-me-distance` (the control), `near-me-permission`, `near-me-permission-button`,
/// `near-me-locating`, `near-me-loading`, `near-me-problem`, `near-me-within-header`, `near-me-roaster-<id>`,
/// `near-me-none`, `near-me-centre`, `near-me-unrecognised-header`, `near-me-honest`, `near-me-incomplete`.
struct RoastersNearMeScreen: View {
    let context: CatalogueListContext
    @State private var model: RoastersNearMeModel
    @State private var selected: NearMeRow?
    private let settings: NearbySettingsModel
    @Environment(\.locale) private var locale
    @Environment(\.openURL) private var openURL

    init(context: CatalogueListContext, services: NearbyServices) {
        self.context = context
        settings = services.settings
        let client = context.client
        _model = State(initialValue: RoastersNearMeModel(
            makeLocation: services.makeLocation,
            session: context.session,
            locale: context.locale,
            distance: services.settings.nearMeDistance,
            readCountries: { try await client.listRoasterCountries() },
            readRoasters: { id, cursor in
                try await client.listRoasters(countryID: id, cursor: cursor, limit: NearMeRules.pageSize)
            },
            townLocator: services.townLocator
        ))
    }

    var body: some View {
        List {
            distancePicker
            content
        }
        .denseList()
        .marbleScreen()
        .navigationTitle(Text(L10n.homeExploreNear))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            model.open()
        }
        .onDisappear {
            model.stop()
        }
        .navigationDestination(item: $selected) { row in
            CatalogueRoasterPageScreen(context: context, country: row.country, roaster: row.roaster)
        }
    }

    /// The one-tap switch between the two distances, at the top (not while the permission is missing: nothing to switch yet).
    @ViewBuilder
    private var distancePicker: some View {
        if case .needsPermission = model.phase {
            EmptyView()
        } else {
            Section {
                Picker(selection: Binding(
                    get: { model.distance },
                    set: { choice in
                        settings.selectNearMeDistance(choice)
                        model.select(distance: choice)
                    }
                )) {
                    ForEach(Vocabulary.RoasterRadius.nearMeChoices) { radius in
                        Text(verbatim: VocabularyLabels.label(for: radius, in: context.vocabulary, language: context.language))
                            .tag(radius)
                    }
                } label: {
                    Text(L10n.nearMeDistanceLabel)
                }
                .pickerStyle(.segmented)
                .accessibilityLabel(Text(L10n.nearMeDistanceLabel))
                .accessibilityIdentifier("near-me-distance")
            }
            .marbleRow(horizontal: 16, top: 6, bottom: 6)
        }
    }

    private var distanceText: String {
        VocabularyLabels.label(for: model.distance, in: context.vocabulary, language: context.language)
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .needsPermission(let authorization):
            permission(authorization)
        case .locating:
            progress(L10n.nearMeLocating, identifier: "near-me-locating")
        case .loading:
            progress(L10n.cataloguePickLoading, identifier: "near-me-loading")
        case .failed(let problem):
            failure(problem)
        case .unavailable:
            Section {
                Text(L10n.nearMeUnavailable)
                    .accessibilityIdentifier("near-me-problem")
            }
            .surfaceRow()
        case .loaded(let content):
            loaded(content)
        }
    }

    private func progress(_ text: LocalizedStringKey, identifier: String) -> some View {
        Section {
            ProgressView {
                Text(text)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .accessibilityIdentifier(identifier)
        }
        .surfaceRow()
    }

    private func permission(_ authorization: NearbyAuthorization) -> some View {
        Section {
            Text(authorization == .notDetermined ? L10n.nearMePermissionAsk : L10n.nearMePermissionDenied)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("near-me-permission")
            Button {
                if authorization == .notDetermined {
                    model.requestAuthorization()
                } else if let url = URL(string: UIApplication.openSettingsURLString) {
                    openURL(url)
                }
            } label: {
                Text(authorization == .notDetermined ? L10n.nearMePermissionAskButton : L10n.nearMePermissionSettingsButton)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .tint(Theme.accent)
            .accessibilityHint(Text(authorization == .notDetermined ? L10n.nearbyPermissionHintAsk : L10n.nearbyPermissionHintSettings))
            .accessibilityIdentifier("near-me-permission-button")
        }
        .surfaceRow()
    }

    private func failure(_ problem: RoastersNearMeModel.Problem) -> some View {
        let message: LocalizedStringKey
        switch problem {
        case .position:
            message = L10n.nearMePositionFailed
        case .lists(let listProblem):
            message = CataloguePickTexts.listMessage(for: listProblem)
        }
        return CataloguePickProblemSection(message: message) {
            model.retry()
        }
    }

    @ViewBuilder
    private func loaded(_ content: NearMeContent) -> some View {
        Section {
            ThemeSectionHeader(title: L10n.nearMeWithinHeader, titleStyle: .title3, singleLine: true)
                .accessibilityIdentifier("near-me-within-header")
                .marbleRow(horizontal: 0)
        }
        if content.within.isEmpty {
            Section {
                Text(verbatim: L10n.nearMeNone(distanceText))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-none")
            }
            .surfaceRow()
        } else {
            Section {
                ForEach(content.within) { row in
                    withinRow(row)
                }
                Text(L10n.nearMeCentre)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-centre")
            }
            .surfaceRow()
        }
        if !content.unrecognised.isEmpty {
            Section {
                ThemeSectionHeader(title: L10n.nearMeUnrecognisedHeader, titleStyle: .title3, singleLine: true)
                    .accessibilityIdentifier("near-me-unrecognised-header")
                    .marbleRow(horizontal: 0)
            }
            Section {
                ForEach(content.unrecognised) { row in
                    unrecognisedRow(row)
                }
                Text(L10n.nearMeUnrecognisedExplain)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-unrecognised-note")
            }
            .surfaceRow()
        }
        Section {
            if content.isIncomplete {
                Text(L10n.nearMeIncomplete)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-incomplete")
            }
            Text(L10n.nearMeHonest)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("near-me-honest")
        }
        .surfaceRow()
    }

    private func withinRow(_ row: NearMeRow) -> some View {
        let city = row.city ?? ""
        let meters = row.distanceMeters ?? 0
        return CataloguePickRecordRow(
            title: row.roaster.name,
            subtitle: NearMeRules.line(city: city, meters: meters, locale: locale),
            spokenLabel: NearMeRules.spokenLabel(name: row.roaster.name, city: city, meters: meters, locale: locale),
            creditURL: CatalogueRecord.creditURL(row.roaster.coffeedbUrl),
            creditHint: L10n.catalogueRoasterCreditHint,
            identifier: "near-me-roaster-\(row.id)",
            isWorking: false,
            showsSourceMark: true
        ) {
            selected = row
        }
        .denseRowInsets()
    }

    private func unrecognisedRow(_ row: NearMeRow) -> some View {
        CataloguePickRecordRow(
            title: row.roaster.name,
            subtitle: row.city,
            spokenLabel: CatalogueRecord.roasterAccessibilityLabel(name: row.roaster.name, city: row.city),
            creditURL: CatalogueRecord.creditURL(row.roaster.coffeedbUrl),
            creditHint: L10n.catalogueRoasterCreditHint,
            identifier: "near-me-roaster-\(row.id)",
            isWorking: false,
            showsSourceMark: true
        ) {
            selected = row
        }
        .denseRowInsets()
    }
}
