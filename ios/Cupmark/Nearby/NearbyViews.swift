import Combine
import SwiftUI
import UIKit

/// The nearby section of the title screen (M2-T73b): two strips of tiles, roasters on top and
/// coffee shops below, each sorted by distance, or one tile with a button while the position is
/// not allowed, or nothing while Settings has it switched off. A strip whose search found nothing is
/// not shown (no header, no note), and with both empty the section shows nothing (M2-T89). Rows of the
/// title screen's list, so nothing floats over the cards. Identifiers: `nearby-roasters-header`,
/// `nearby-coffee-shops-header`, `nearby-tile`, `nearby-searching`, `nearby-error`, `nearby-retry`,
/// `nearby-permission-button`.
struct NearbySection: View {
    let model: NearbyModel
    /// "More Artisans" and the globe (M7-T124): under the roaster strip, or where it would be.
    let lookup: ExploreSectionModel
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// The search is not in yet (M14-T48): each strip keeps an empty place of a strip's height, with no spinner.
    var isHeld = false
    /// The roaster row is local; it appears with the title screen's group even when the strips are late.
    var lookupRevealed = true
    /// The height a strip of tiles is held at: a tile with a two-line name and its town, at the text size.
    @ScaledMetric(relativeTo: .footnote) private var heldStripHeight: CGFloat = 76

    var body: some View {
        switch model.section {
        case .hidden:
            lookupRow
        case .needsPermission(let authorization):
            Section {
                NearbyPermissionTile(authorization: authorization, request: { model.requestAuthorization() })
                    .homeRow(above: .block)
            }
            lookupRow
        case .strips where isHeld:
            heldStrip(title: L10n.nearbyRoastersHeader, radius: roasterRadius, identifier: "nearby-roasters-header")
            lookupRow
            heldStrip(title: L10n.nearbyCoffeeShopsHeader, radius: coffeeShopRadius, identifier: "nearby-coffee-shops-header")
        case .strips:
            if model.showsRoasters {
                strip(
                    kind: .roaster,
                    title: L10n.nearbyRoastersHeader,
                    radius: roasterRadius,
                    identifier: "nearby-roasters-header",
                    content: model.roasters,
                    entries: model.roasterEntries
                )
            }
            lookupRow
            if model.showsCoffeeShops {
                strip(
                    kind: .coffeeShop,
                    title: L10n.nearbyCoffeeShopsHeader,
                    radius: coffeeShopRadius,
                    identifier: "nearby-coffee-shops-header",
                    content: model.coffeeShops,
                    entries: []
                )
            }
        }
    }

    private var roasterRadius: String {
        VocabularyLabels.label(for: model.settings.roasterRadius, in: vocabulary, language: language)
    }

    private var coffeeShopRadius: String {
        VocabularyLabels.label(for: model.settings.coffeeShopRadius, in: vocabulary, language: language)
    }

    private var lookupRow: some View {
        RoasterLookupRow(model: lookup)
            .environment(\.homeRevealed, lookupRevealed)
    }

    private func head(title: LocalizedStringKey, radius: String, identifier: String) -> some View {
        HomeSectionHead(title: title, identifier: identifier) {
            Text(verbatim: radius)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.cream)
                .lineLimit(1)
                .fixedSize()
        }
    }

    /// A strip whose search is not in yet (M14-T48): the head's and a strip's room, empty; nothing to read or touch.
    private func heldStrip(title: LocalizedStringKey, radius: String, identifier: String) -> some View {
        Section {
            head(title: title, radius: radius, identifier: "\(identifier)-held")
                .hidden()
                .accessibilityHidden(true)
                .homeRow(above: .block)
            HomePlaceholder(height: heldStripHeight)
                .homeRow(above: .item, horizontal: 0)
        }
    }

    private func strip(kind: NearbyKind, title: LocalizedStringKey, radius: String, identifier: String, content: NearbyStripContent, entries: [NearbyRoasterEntry]) -> some View {
        Section {
            head(title: title, radius: radius, identifier: identifier)
                .homeRow(above: .block)
            NearbyStrip(kind: kind, content: content, entries: entries, retry: { model.screenAppeared() })
                .homeColumnMarker(identifier.replacingOccurrences(of: "-header", with: "-strip"))
                .homeRow(above: .item, horizontal: 0)
        }
    }
}

/// One strip: a horizontal scroll view of tiles, or one state card (searching, error). An empty strip is not
/// shown by `NearbySection`; here it is nothing.
struct NearbyStrip: View {
    let kind: NearbyKind
    let content: NearbyStripContent
    /// The mixed tiles of the roaster strip (M7-T122); when there are any they are the strip, whatever Apple's state.
    var entries: [NearbyRoasterEntry] = []
    let retry: () -> Void

    var body: some View {
        if entries.isEmpty {
            appleState
        } else {
            NearbyTiles(entries: entries)
        }
    }

    @ViewBuilder
    private var appleState: some View {
        switch content {
        case .searching:
            HStack(spacing: 12) {
                ProgressView()
                Text(L10n.nearbySearching)
                    .font(.footnote)
                    .foregroundStyle(Theme.textPrimary)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, HomeColumn.contentPadding)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: HomeColumn.cornerRadius)
            .padding(.horizontal, HomeColumn.inset)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("nearby-searching")
        case .empty:
            EmptyView()
        case .failed(let failure):
            VStack(spacing: 8) {
                NearbyNote(text: NearbyStrip.message(failure), identifier: "nearby-error", isError: true)
                Button {
                    retry()
                } label: {
                    TitlePillLabel(kind: .dark, systemImage: "arrow.clockwise", title: L10n.nearbyRetry)
                }
                .buttonStyle(.titlePill(.dark))
                .padding(.horizontal, HomeColumn.inset)
                .accessibilityIdentifier("nearby-retry")
            }
        case .places(let places):
            NearbyTiles(entries: places.map(NearbyRoasterEntry.apple))
        }
    }

    static func message(_ failure: NearbyFailure) -> LocalizedStringKey {
        switch failure {
        case .offline: return L10n.nearbyFailedOffline
        case .throttled: return L10n.nearbyFailedThrottled
        case .unavailable: return L10n.nearbyFailedUnavailable
        }
    }
}

/// A short message on a card (`TextPrimary` or `ErrorText` on `Surface`).
struct NearbyNote: View {
    let text: LocalizedStringKey
    let identifier: String
    var isError = false

    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(isError ? Theme.errorText : Theme.textPrimary)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, HomeColumn.contentPadding)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: HomeColumn.cornerRadius)
            .padding(.horizontal, HomeColumn.inset)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(identifier)
    }
}

/// The natural height of a tile (its text and padding, before it is made as tall as the tallest), read by
/// `NearbyTiles` (M2-T99).
private struct NearbyTileHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

/// The tiles of a strip, in a horizontal scroll view inside the list row (the row does not take
/// the vertical scroll: the scroll view is horizontal only).
struct NearbyTiles: View {
    let entries: [NearbyRoasterEntry]
    @ScaledMetric(relativeTo: .caption) private var scaledWidth: CGFloat = 150
    @Environment(\.locale) private var locale
    /// The tallest natural height of the tiles of this strip (M2-T99): every tile is made this tall, so a one-line
    /// name and a two-line name stand level, at any text size.
    @State private var tallest: CGFloat = 0
    /// The place whose sheet is open (M4-T20): a place with an identifier opens its sheet with the private note
    /// row; one without opens Apple Maps as before.
    @State private var selected: NearbyPlace?
    @State private var notes = PlaceNoteStates()
    @Environment(\.noteStore) private var noteStore
    @Environment(\.rootNavigationPath) private var rootPath

    private var places: [NearbyPlace] {
        entries.flatMap { entry -> [NearbyPlace] in
            switch entry {
            case .apple(let place): return [place]
            case .catalogue(let row): return row.places
            }
        }
    }

    var body: some View {
        let width = min(scaledWidth, 240)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: HomeColumn.tileGap) {
                ForEach(entries) { entry in
                    switch entry {
                    case .apple(let place):
                        NearbyTile(place: place, width: width, locale: locale, equalHeight: tallest, opensSheet: notes.sheetPlaces.contains(place.id)) {
                            if notes.sheetPlaces.contains(place.id), noteStore != nil {
                                selected = place
                            } else {
                                NearbyMaps.open(place)
                            }
                        }
                    case .catalogue(let row):
                        NearbyCatalogueTile(row: row, width: width, locale: locale, equalHeight: tallest, noted: row.places.filter { notes.notedPlaces.contains($0.id) }) { place in
                            selected = place
                        } open: {
                            rootPath?.wrappedValue.append(NearbyRoasterRoute(row: row))
                        }
                    }
                }
            }
            .padding(.horizontal, HomeColumn.inset)
            .padding(.vertical, 2)
        }
        .onPreferenceChange(NearbyTileHeightKey.self) { height in
            // Runs on the main thread during layout; assumed isolated so the write is immediate.
            MainActor.assumeIsolated {
                if abs(tallest - height) > 0.5 {
                    tallest = height
                }
            }
        }
        .placeNoteStates(of: places, into: $notes)
        .sheet(item: $selected) { place in
            if let store = noteStore {
                PlaceSheet(place: place, store: store)
            }
        }
    }
}

/// Pushes the CoffeeDB page of a roaster of the home strip (M7-T122).
struct NearbyRoasterRoute: Hashable {
    let row: NearMeRow
}

/// What the private notes (M4-T20) say about the places on screen.
struct PlaceNoteStates: Equatable {
    /// The ids of the places whose tap opens the sheet, not Apple Maps (`PlaceNoteSubject.opensSheet`).
    var sheetPlaces: Set<String> = []
    /// The ids of the places that have a note.
    var notedPlaces: Set<String> = []

    /// The sheet opens when the user may write notes, or the place already has a note.
    @MainActor
    static func make(places: [NearbyPlace], store: AccountStore?, entitlement: Entitlement) -> PlaceNoteStates {
        var result = PlaceNoteStates()
        for place in places {
            guard let subject = PlaceNoteSubject.subject(forMapItemIdentifier: place.mapItemIdentifier), let store else {
                continue
            }
            let note = try? store.privateNote(for: subject, entitlement: entitlement)
            let hasNote = note != nil
            if hasNote {
                result.notedPlaces.insert(place.id)
            }
            if PlaceNoteSubject.opensSheet(mapItemIdentifier: place.mapItemIdentifier, entitlement: entitlement, hasNote: hasNote) {
                result.sheetPlaces.insert(place.id)
            }
        }
        return result
    }
}

/// Keeps `PlaceNoteStates` current for `places`: when they change, when the entitlement changes and after a save.
private struct PlaceNoteStatesModifier: ViewModifier {
    let places: [NearbyPlace]
    @Binding var states: PlaceNoteStates
    @Environment(\.noteStore) private var noteStore
    @Environment(\.entitlementProvider) private var entitlementProvider

    func body(content: Content) -> some View {
        content
            .task(id: places) {
                await update()
            }
            .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
                Task {
                    await update()
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification)) { _ in
                Task {
                    await update()
                }
            }
    }

    @MainActor
    private func update() async {
        var entitlement = Entitlement.free
        if let entitlementProvider {
            entitlement = await entitlementProvider.current()
        }
        let result = PlaceNoteStates.make(places: places, store: noteStore, entitlement: entitlement)
        if result != states {
            states = result
        }
    }
}

extension View {
    func placeNoteStates(of places: [NearbyPlace], into states: Binding<PlaceNoteStates>) -> some View {
        modifier(PlaceNoteStatesModifier(places: places, states: states))
    }
}

/// The way to the private notes of the Apple places a CoffeeDB roaster stands for (M7-T122): one note opens its sheet,
/// several open a menu. Nothing when there is none.
struct PlaceNoteButton: View {
    let noted: [NearbyPlace]
    let identifier: String
    let tint: Color
    let open: @MainActor (NearbyPlace) -> Void

    var body: some View {
        if noted.count == 1, let place = noted.first {
            Button {
                open(place)
            } label: {
                icon
                    .foregroundStyle(tint)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(Text(L10n.nearbyNoteButton))
            .accessibilityIdentifier(identifier)
        } else if !noted.isEmpty {
            Menu {
                ForEach(noted) { place in
                    Button {
                        open(place)
                    } label: {
                        Text(verbatim: PlaceNoteButton.line(place))
                    }
                }
            } label: {
                icon
                    .foregroundStyle(tint)
            }
            .accessibilityLabel(Text(L10n.nearbyNoteButton))
            .accessibilityIdentifier(identifier)
        }
    }

    private var icon: some View {
        ThemeIcon(.system("note.text"), family: .control(.tile))
            .minimumTapTarget()
    }

    /// Which branch a menu entry is: the place's own name, street and city.
    static func line(_ place: NearbyPlace) -> String {
        NearbyRules.joined([place.name, place.address, place.city])
    }
}

/// A CoffeeDB roaster as a tile of the strip (M7-T122): the roaster mark, name and town on the same photo and scrim as an
/// Apple tile, and "Data by coffeeDB" linked to the record, its own target. A tap on the rest opens the roaster's page.
struct NearbyCatalogueTile: View {
    let row: NearMeRow
    let width: CGFloat
    let locale: Locale
    var equalHeight: CGFloat = 0
    /// The matched places with a private note.
    let noted: [NearbyPlace]
    let openNote: @MainActor (NearbyPlace) -> Void
    let open: @MainActor () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: HomeColumn.cornerRadius, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            Button {
                open()
            } label: {
                HStack(spacing: 8) {
                    CatalogueSourceMark()
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: row.roaster.name)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.cream)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        if let city = row.city {
                            Text(verbatim: city)
                                .font(.caption2)
                                .foregroundStyle(Theme.cream)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(Text(verbatim: NearbyCatalogueTile.spokenLabel(row, locale: locale)))
            .accessibilityHint(Text(L10n.nearbyRoasterTileHint))
            .accessibilityIdentifier("nearby-roaster-\(row.id)")
            HStack(spacing: 4) {
                if let url = CatalogueRecord.creditURL(row.roaster.coffeedbUrl) {
                    Link(destination: url) {
                        Text(L10n.catalogueCredit)
                            .font(.caption2)
                            .underline()
                            .foregroundStyle(Theme.cream)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .accessibilityHint(Text(L10n.catalogueRoasterCreditHint))
                    .accessibilityIdentifier("nearby-roaster-\(row.id)-credit")
                }
                PlaceNoteButton(noted: noted, identifier: "nearby-roaster-\(row.id)-note", tint: Theme.cream, open: openNote)
            }
        }
        // The plate round the name, the town and the credit and note row (M14-T65): 6 pt past the content into the tile's
        // 10 pt side padding; its text rows are 44 pt high already, so no vertical reach and the tile keeps its height.
        .nearbyPlate(horizontal: 6)
        .frame(width: width, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.top, 8)
        .background {
            GeometryReader { proxy in
                Color.clear.preference(key: NearbyTileHeightKey.self, value: proxy.size.height)
            }
        }
        .frame(minHeight: max(44, equalHeight), alignment: .top)
        .background { NearbyTileBackground(name: row.roaster.name) }
        .clipShape(shape)
        .overlay {
            shape.strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
                .allowsHitTesting(false)
        }
    }

    /// Name, town, where it comes from and the distance; a distance to a town says so.
    static func spokenLabel(_ row: NearMeRow, locale: Locale, bundle: Bundle = .main) -> String {
        let distance = row.distanceMeters.map { NearbyRules.distanceText(meters: $0, locale: locale) } ?? ""
        let source = row.isPinned ? L10n.nearbyRoasterSource(distance, bundle: bundle) : L10n.nearbyRoasterSourceTown(distance, bundle: bundle)
        return [row.roaster.name, row.city ?? "", source].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// One place as a card (M2-T89): the source tile (the bean), the name and the city, on one of 50 roast photos chosen from the name,
/// under an espresso scrim; a tap opens it in Apple Maps. The distance and the address are not on the tile; VoiceOver
/// reads them. The strings are untrusted map text, shown verbatim.
struct NearbyTile: View {
    let place: NearbyPlace
    let width: CGFloat
    let locale: Locale
    /// The height of the tallest tile of the strip, 0 until it is measured (M2-T99).
    var equalHeight: CGFloat = 0
    /// The tap opens the place sheet (a note to write or read), not Apple Maps (M4-T20): the hint says which.
    var opensSheet = false
    /// What a tap does: opens the place's sheet, or Apple Maps (M4-T20).
    let open: @MainActor () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: HomeColumn.cornerRadius, style: .continuous)
        Button {
            open()
        } label: {
            HStack(spacing: 8) {
                // One source tile, opaque espresso whatever the photo is (M14-T42).
                NearbyPlaceMark(kind: place.kind)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: place.name)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.cream)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    if !place.city.isEmpty {
                        Text(verbatim: place.city)
                            .font(.caption2)
                            .foregroundStyle(Theme.cream)
                            .lineLimit(1)
                    }
                }
            }
            // The plate hugs the icon and the text and reaches 6 pt past them into the tile's 10 pt padding (M14-T65), so
            // the text and the tile keep their places and sizes; the photo shows round the plate.
            .nearbyPlate(horizontal: 6, vertical: 6)
            .frame(width: width, alignment: .leading)
            .padding(10)
            // The natural height is measured here, before the tile is stretched to the tallest one.
            .background {
                GeometryReader { proxy in
                    Color.clear.preference(key: NearbyTileHeightKey.self, value: proxy.size.height)
                }
            }
            .frame(minHeight: max(44, equalHeight), alignment: .leading)
            .background { NearbyTileBackground(name: place.name) }
            .clipShape(shape)
            .overlay {
                shape.strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
            }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(Text(verbatim: NearbyRules.accessibilityLabel(place, locale: locale)))
        .accessibilityHint(Text(opensSheet ? L10n.nearbyTileHintSheet : L10n.nearbyTileHint))
        .accessibilityIdentifier("nearby-tile")
    }
}

/// The background of a tile: the roast photo of the name (`NearbyRules.backgroundIndex`) filling the tile, at its own
/// colour (M14-T65: no scrim). The text sits on its own plate (`nearbyPlate()`, `Theme.nearbyPlateOpacity`,
/// `scripts/check-ios-colours.mjs`). The photo is sized by the tile, never the tile by the photo. With Reduce
/// Transparency: a solid espresso plate, no photo. Decorative: no touches, hidden from VoiceOver.
struct NearbyTileBackground: View {
    let name: String
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        Group {
            if reduceTransparency {
                Theme.espresso
            } else {
                // Sized by the clear colour (the tile); the scaled-to-fill photo overflows it and is clipped.
                Color.clear
                    .overlay {
                        Image(decorative: Theme.Art.nearbyRoast(NearbyRules.backgroundIndex(forName: name)))
                            .resizable()
                            .scaledToFill()
                    }
                    .clipped()
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The one tile shown while the position is not allowed: one short sentence, the long explanation behind its
/// info icon (`info-nearby-permission`), and a button (M14-T8). Not determined: the button shows the system
/// prompt, which appears at no other moment. Refused: only the Settings app can change it, so the button opens
/// it. Shown always and quietly: no prompt is repeated.
struct NearbyPermissionTile: View {
    let authorization: NearbyAuthorization
    let request: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 4) {
                Text(L10n.nearbyPermissionShort)
                    .font(.footnote)
                    .foregroundStyle(Theme.textPrimary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("nearby-permission-text")
                InfoButton(L10n.nearbyPermissionMessage, identifier: "info-nearby-permission", subject: L10n.nearbyPermissionSubject)
            }
            Button {
                if authorization == .notDetermined {
                    request()
                } else if let url = URL(string: UIApplication.openSettingsURLString) {
                    openURL(url)
                }
            } label: {
                TitlePillLabel(kind: .dark, icon: Theme.Icon.settings, title: L10n.nearbyPermissionButton)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityHint(Text(authorization == .notDetermined ? L10n.nearbyPermissionHintAsk : L10n.nearbyPermissionHintSettings))
            .accessibilityIdentifier("nearby-permission-button")
        }
        .padding(12)
        .themeCard(cornerRadius: HomeColumn.cornerRadius)
    }
}
