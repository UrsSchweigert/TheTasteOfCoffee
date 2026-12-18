import SwiftUI
import UIKit

/// "More Artisans" (M7-T88, ADR 0070 point 3; M7-T123): the CoffeeDB roasters and the Apple Maps places within 50 km (the
/// standard) or 100 km, mixed and sorted by distance from the phone's position, which never reaches our server. A small segmented control at the
/// top switches the distance (M7-T105); the choice is kept on the phone only (`NearbySettings`). Rows are dense: one
/// compact row per roaster. Identifiers: `near-me-distance` (the control), `near-me-permission`, `near-me-permission-button`,
/// `near-me-locating`, `near-me-loading`, `near-me-problem`, `near-me-within-header`, `near-me-roaster-<id>`,
/// `near-me-apple`, `near-me-cafe` (a coffee house row), `near-me-cafes` (the switch, off by default), `near-me-note`,
/// `near-me-none`, `near-me-centre`, `near-me-unrecognised-header`, `near-me-honest`, `near-me-incomplete`.
struct RoastersNearMeScreen: View {
    let context: CatalogueListContext
    @State private var model: RoastersNearMeModel
    @State private var selected: NearMeRow?
    private let settings: NearbySettingsModel
    /// The Apple place whose sheet is open (M4-T20).
    @State private var selectedPlace: NearbyPlace?
    @State private var notes = PlaceNoteStates()
    /// The order of the rows (M14-T72), kept for the screen only.
    @State private var sort: NearMeSort = .distance
    /// The typed filter (M14-T72, ADR 0097): in memory for the screen, cleared when it closes; never stored or sent.
    @State private var query = ""
    @Environment(\.noteStore) private var noteStore
    @Environment(\.locale) private var locale
    @Environment(\.openURL) private var openURL

    /// A free or expired person after a 403 (ADR 0093 point 6): one line under the Apple results, opening the paywall.
    private let showsTeaser: Bool

    /// `coffeeDBIsOpen` is false without paid access: the list holds Apple Maps places only and asks no roaster list.
    init(context: CatalogueListContext, services: NearbyServices, coffeeDBIsOpen: Bool = true, showsTeaser: Bool = false) {
        self.context = context
        self.showsTeaser = showsTeaser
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
            townLocator: services.townLocator,
            search: services.search,
            coffeeDBIsOpen: coffeeDBIsOpen
        ))
    }

    var body: some View {
        List {
            distancePicker
            listControls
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
            // The typed filter ends with the screen (ADR 0097).
            query = ""
        }
        .placeNoteStates(of: shownPlaces, into: $notes)
        .sheet(item: $selectedPlace) { place in
            if let store = noteStore {
                PlaceSheet(place: place, store: store)
            }
        }
        .navigationDestination(item: $selected) { row in
            CatalogueRoasterPageScreen(context: context, country: row.country, roaster: row.roaster)
        }
    }

    /// The Apple places on screen, of their own or standing behind a CoffeeDB roaster.
    private var shownPlaces: [NearbyPlace] {
        guard case .loaded(let content) = model.phase else { return [] }
        return content.within.flatMap { entry -> [NearbyPlace] in
            switch entry {
            case .apple(let place): return [place]
            case .catalogue(let row): return row.places
            }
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

    /// The order (distance or name) and the typed filter, under the distance switch (M14-T72). Not while the permission is
    /// missing: nothing to sort or filter yet.
    @ViewBuilder
    private var listControls: some View {
        if case .needsPermission = model.phase {
            EmptyView()
        } else {
            Section {
                Picker(selection: $sort) {
                    Text(L10n.nearMeSortDistance).tag(NearMeSort.distance)
                    Text(L10n.nearMeSortName).tag(NearMeSort.name)
                } label: {
                    Text(L10n.nearMeSortLabel)
                }
                .pickerStyle(.segmented)
                .accessibilityLabel(Text(L10n.nearMeSortLabel))
                .accessibilityIdentifier("near-me-sort")
                // The filter field and the cafés switch share a row, so the list keeps its room; at large text sizes the
                // switch goes under the field.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) {
                        NearMeSearchField(text: $query)
                            .frame(minWidth: 140)
                        cafesSwitch
                            .fixedSize()
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        NearMeSearchField(text: $query)
                        cafesSwitch
                    }
                }
                if let note = model.cafeNote {
                    // One calm line when the café search failed or found none (M14-T80).
                    Text(note == .failed ? L10n.nearMeCafesFailed : L10n.nearMeCafesNone)
                        .font(.footnote)
                        .secondaryText()
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier(note == .failed ? "near-me-cafes-failed" : "near-me-cafes-none")
                }
            }
            .marbleRow(horizontal: 16, top: 6, bottom: 6)
        }
    }

    /// The switch that adds coffee houses to the list; off by default (owner, 2026-12-13).
    private var cafesSwitch: some View {
        Toggle(isOn: Binding(
            get: { model.includesCafes },
            set: { model.setIncludesCafes($0) }
        )) {
            Text(L10n.nearMeCafesToggle)
        }
        .tint(Theme.accent)
        .accessibilityHint(Text(L10n.nearMeCafesHint))
        .accessibilityIdentifier("near-me-cafes")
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
        case .search:
            message = L10n.nearbyFailedUnavailable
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
        if let note = content.note {
            Section {
                Text(RoastersNearMeScreen.message(note))
                    .font(.footnote)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-note")
            }
            .surfaceRow()
        }
        // The order and the typed filter are applied to what is held; nothing is read again (M14-T72).
        let entries = NearMeListOptions.arrange(content.within, sort: sort, query: query)
        let rows = NearMeListOptions.filter(content.unrecognised, query: query)
        if content.within.isEmpty {
            Section {
                Text(verbatim: L10n.nearMeNone(distanceText))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-none")
            }
            .surfaceRow()
        } else if entries.isEmpty {
            Section {
                Text(L10n.nearMeNoMatch)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-no-match")
            }
            .surfaceRow()
        } else {
            Section {
                ForEach(entries) { entry in
                    switch entry {
                    case .catalogue(let row):
                        HStack(spacing: 4) {
                            withinRow(row)
                            PlaceNoteButton(noted: row.places.filter { notes.notedPlaces.contains($0.id) }, identifier: "near-me-roaster-\(row.id)-note", tint: Theme.accent) { place in
                                selectedPlace = place
                            }
                        }
                        .denseRowInsets()
                    case .apple(let place):
                        appleRow(place)
                    }
                }
                Text(L10n.nearMeCentre)
                    .font(.footnote)
                    .secondaryText()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("near-me-centre")
            }
            .surfaceRow()
        }
        if showsTeaser {
            // One line under the Apple results (ADR 0093 point 6): the app's own text, opening the paywall.
            Section {
                CoffeeDBTeaserLine(teaser: CoffeeDBTeaserModel(kind: .artisans))
            }
            .surfaceRow()
        }
        if !rows.isEmpty {
            Section {
                ThemeSectionHeader(title: L10n.nearMeUnrecognisedHeader, titleStyle: .title3, singleLine: true)
                    .accessibilityIdentifier("near-me-unrecognised-header")
                    .marbleRow(horizontal: 0)
            }
            Section {
                ForEach(rows) { row in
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

    static func message(_ note: NearMeNote) -> LocalizedStringKey {
        switch note {
        case .catalogueOff: return L10n.nearMeNoteCatalogueOff
        case .catalogueFailed: return L10n.nearMeNoteCatalogueFailed
        case .appleFailed: return L10n.nearMeNoteAppleFailed
        }
    }

    /// An Apple Maps place (M7-T140, M14-T72): the roaster icon, name and town with the distance; the trailing "Apple Maps"
    /// attribution sits where a CoffeeDB row has its credit, and the place's own website (M14-T71) is a link row below.
    /// A tap on the name does what the strip's tile does.
    private func appleRow(_ place: NearbyPlace) -> some View {
        let opensSheet = notes.sheetPlaces.contains(place.id)
        let distance = NearMeRules.wholeDistanceText(meters: place.distanceMeters, locale: locale)
        let line = NearbyRules.joined([place.city, distance])
        return VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 8) {
                Button {
                    if opensSheet, noteStore != nil {
                        selectedPlace = place
                    } else {
                        NearbyMaps.open(place)
                    }
                } label: {
                    HStack(spacing: 8) {
                        PlaceSourceMark(kind: PlaceMarkKind(place.kind))
                        VStack(alignment: .leading, spacing: 0) {
                            Text(verbatim: place.name)
                                .foregroundStyle(Theme.textPrimary)
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                            Text(verbatim: line)
                                .font(.footnote)
                                .secondaryText()
                                .multilineTextAlignment(.leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .accessibilityElement(children: .combine)
                .accessibilityValue(place.kind == .coffeeShop ? Text(L10n.nearMeCafeKind) : Text(verbatim: String()))
                .accessibilityHint(Text(opensSheet ? L10n.nearbyTileHintSheet : L10n.nearbyTileHint))
                .accessibilityIdentifier(place.kind == .coffeeShop ? "near-me-cafe" : "near-me-apple")
                NearbyAppleCredit(action: { NearbyMaps.open(place) }, identifier: "near-me-apple-credit-\(place.id)")
            }
            if let website = place.website {
                NearbyWebsiteLink(url: website, identifier: "near-me-apple-website-\(place.id)")
            }
        }
        .denseRowInsets()
    }

    /// The roaster's website as a link row under a CoffeeDB row (M14-T77): only https with a host
    /// (`CatalogueRecord.websiteURL`); the server's text is untrusted and opened only on a tap.
    @ViewBuilder
    private func websiteRow(_ row: NearMeRow) -> some View {
        if let url = CatalogueRecord.websiteURL(row.roaster.website) {
            NearbyWebsiteLink(url: url, identifier: "near-me-roaster-website-\(row.id)")
        }
    }

    private func withinRow(_ row: NearMeRow) -> some View {
        let city = row.city ?? ""
        let meters = row.distanceMeters ?? 0
        return VStack(alignment: .leading, spacing: 0) {
            withinRecord(row, city: city, meters: meters)
            websiteRow(row)
        }
    }

    private func withinRecord(_ row: NearMeRow, city: String, meters: Double) -> some View {
        CataloguePickRecordRow(
            title: row.roaster.name,
            subtitle: NearMeRules.line(city: city, meters: meters, locale: locale),
            spokenLabel: NearMeRules.spokenLabel(name: row.roaster.name, city: city, meters: meters, locale: locale),
            creditURL: CatalogueRecord.creditURL(row.roaster.coffeedbUrl),
            creditHint: L10n.catalogueRoasterCreditHint,
            identifier: "near-me-roaster-\(row.id)",
            isWorking: false,
            source: .coffeeDB
        ) {
            selected = row
        }
    }

    private func unrecognisedRow(_ row: NearMeRow) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            unrecognisedRecord(row)
            websiteRow(row)
        }
        .denseRowInsets()
    }

    private func unrecognisedRecord(_ row: NearMeRow) -> some View {
        CataloguePickRecordRow(
            title: row.roaster.name,
            subtitle: row.city,
            spokenLabel: CatalogueRecord.roasterAccessibilityLabel(name: row.roaster.name, city: row.city),
            creditURL: CatalogueRecord.creditURL(row.roaster.coffeedbUrl),
            creditHint: L10n.catalogueRoasterCreditHint,
            identifier: "near-me-roaster-\(row.id)",
            isWorking: false,
            source: .coffeeDB
        ) {
            selected = row
        }
    }
}
