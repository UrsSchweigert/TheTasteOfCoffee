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
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    var body: some View {
        switch model.section {
        case .hidden:
            EmptyView()
        case .needsPermission(let authorization):
            Section {
                NearbyPermissionTile(authorization: authorization, request: { model.requestAuthorization() })
                    .marbleRow(horizontal: 16)
            }
        case .strips:
            if model.showsRoasters {
                strip(
                    kind: .roaster,
                    title: L10n.nearbyRoastersHeader,
                    radius: VocabularyLabels.label(for: model.settings.roasterRadius, in: vocabulary, language: language),
                    identifier: "nearby-roasters-header",
                    content: model.roasters
                )
            }
            if model.showsCoffeeShops {
                strip(
                    kind: .coffeeShop,
                    title: L10n.nearbyCoffeeShopsHeader,
                    radius: VocabularyLabels.label(for: model.settings.coffeeShopRadius, in: vocabulary, language: language),
                    identifier: "nearby-coffee-shops-header",
                    content: model.coffeeShops
                )
            }
        }
    }

    private func strip(kind: NearbyKind, title: LocalizedStringKey, radius: String, identifier: String, content: NearbyStripContent) -> some View {
        Section {
            ThemeSectionHeader(title: title, titleStyle: .title3, singleLine: true) {
                Text(verbatim: radius)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.cream)
                    .lineLimit(1)
                    .fixedSize()
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier(identifier)
            .marbleRow(horizontal: 0)
            NearbyStrip(kind: kind, content: content, retry: { model.screenAppeared() })
                .marbleRow(horizontal: 0)
        }
    }
}

/// One strip: a horizontal scroll view of tiles, or one state card (searching, error). An empty strip is not
/// shown by `NearbySection`; here it is nothing.
struct NearbyStrip: View {
    let kind: NearbyKind
    let content: NearbyStripContent
    let retry: () -> Void

    var body: some View {
        switch content {
        case .searching:
            HStack(spacing: 12) {
                ProgressView()
                Text(L10n.nearbySearching)
                    .font(.footnote)
                    .foregroundStyle(Theme.textPrimary)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: 16)
            .padding(.horizontal, 16)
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
                    TitlePillLabel(kind: .dark, icon: Theme.Art.iconReset, title: L10n.nearbyRetry)
                }
                .buttonStyle(.titlePill(.dark))
                .padding(.horizontal, 16)
                .accessibilityIdentifier("nearby-retry")
            }
        case .places(let places):
            NearbyTiles(places: places)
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
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .themeCard(cornerRadius: 16)
            .padding(.horizontal, 16)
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
    let places: [NearbyPlace]
    @ScaledMetric(relativeTo: .caption) private var scaledWidth: CGFloat = 150
    @Environment(\.locale) private var locale
    /// The tallest natural height of the tiles of this strip (M2-T99): every tile is made this tall, so a one-line
    /// name and a two-line name stand level, at any text size.
    @State private var tallest: CGFloat = 0
    /// The place whose sheet is open (M4-T20): a place with an identifier opens its sheet with the private note
    /// row; one without opens Apple Maps as before.
    @State private var selected: NearbyPlace?
    @Environment(\.noteStore) private var noteStore
    @Environment(\.entitlementProvider) private var entitlementProvider
    /// The ids of the places whose tap opens the sheet, not Apple Maps (`PlaceNoteSubject.opensSheet`).
    @State private var sheetPlaces: Set<String> = []

    var body: some View {
        let width = min(scaledWidth, 240)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 8) {
                ForEach(places) { place in
                    NearbyTile(place: place, width: width, locale: locale, equalHeight: tallest, opensSheet: sheetPlaces.contains(place.id)) {
                        if sheetPlaces.contains(place.id), noteStore != nil {
                            selected = place
                        } else {
                            NearbyMaps.open(place)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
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
        .task(id: places) {
            await updateSheetPlaces()
        }
        .onReceive(NotificationCenter.default.publisher(for: ServerEntitlementProvider.didChangeNotification).receive(on: DispatchQueue.main)) { _ in
            Task {
                await updateSheetPlaces()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification)) { _ in
            Task {
                await updateSheetPlaces()
            }
        }
        .sheet(item: $selected) { place in
            if let store = noteStore {
                PlaceSheet(place: place, store: store)
            }
        }
    }
}

/// One place as a card (M2-T89): the amber bean, the name and the city, on one of 50 roast photos chosen from the name,
/// under an espresso scrim; a tap opens it in Apple Maps. The distance and the address are not on the tile; VoiceOver
/// reads them. The strings are untrusted map text, shown verbatim.
extension NearbyTiles {
    /// Works out which tiles open the sheet: the user may write notes, or the place already has a note.
    @MainActor
    fileprivate func updateSheetPlaces() async {
        var entitlement = Entitlement.free
        if let entitlementProvider {
            entitlement = await entitlementProvider.current()
        }
        var result: Set<String> = []
        for place in places {
            guard let subject = PlaceNoteSubject.subject(forMapItemIdentifier: place.mapItemIdentifier), let noteStore else {
                continue
            }
            let note = try? noteStore.privateNote(for: subject, entitlement: entitlement)
            let hasNote = note != nil
            if PlaceNoteSubject.opensSheet(mapItemIdentifier: place.mapItemIdentifier, entitlement: entitlement, hasNote: hasNote) {
                result.insert(place.id)
            }
        }
        if result != sheetPlaces {
            sheetPlaces = result
        }
    }
}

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
    @ScaledMetric(relativeTo: .footnote) private var beanSide: CGFloat = 28

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button {
            open()
        } label: {
            HStack(spacing: 8) {
                // Opaque espresso under the amber bean, as on the other bean badges, whatever the photo is.
                Image(decorative: Theme.Art.iconBeanAmber)
                    .resizable()
                    .scaledToFit()
                    .frame(width: min(beanSide, 56), height: min(beanSide, 56))
                    .padding(4)
                    .background(Theme.espresso, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .allowsHitTesting(false)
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
                Spacer(minLength: 0)
            }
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

/// The background of a tile: the roast photo of the name (`NearbyRules.backgroundIndex`) filling the tile, under an
/// espresso scrim that keeps the cream text above 4.5:1 on any photo (`Theme.nearbyScrimOpacity`,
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
                    .overlay {
                        NearbyScrim()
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
                TitlePillLabel(kind: .dark, icon: Theme.Art.iconSettings, title: L10n.nearbyPermissionButton)
            }
            .buttonStyle(.titlePill(.dark))
            .accessibilityHint(Text(authorization == .notDetermined ? L10n.nearbyPermissionHintAsk : L10n.nearbyPermissionHintSettings))
            .accessibilityIdentifier("nearby-permission-button")
        }
        .padding(12)
        .themeCard(cornerRadius: 16)
    }
}
