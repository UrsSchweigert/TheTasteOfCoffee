import SwiftUI
import UIKit

/// The nearby section of the title screen (M2-T73b): two strips of tiles, roasters on top and
/// coffee shops below, each sorted by distance, or one tile with a button while the position is
/// not allowed, or nothing while Settings has it switched off. Rows of the title screen's list,
/// so nothing floats over the cards. Identifiers: `nearby-roasters-header`, `nearby-coffee-shops-header`,
/// `nearby-tile`, `nearby-searching`, `nearby-empty`, `nearby-error`, `nearby-retry`,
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
            strip(
                kind: .roaster,
                title: L10n.nearbyRoastersHeader,
                radius: VocabularyLabels.label(for: model.settings.roasterRadius, in: vocabulary, language: language),
                identifier: "nearby-roasters-header",
                content: model.roasters
            )
            strip(
                kind: .coffeeShop,
                title: L10n.nearbyCoffeeShopsHeader,
                radius: VocabularyLabels.label(for: model.settings.coffeeShopRadius, in: vocabulary, language: language),
                identifier: "nearby-coffee-shops-header",
                content: model.coffeeShops
            )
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

/// One strip: a horizontal scroll view of tiles, or one state card (searching, empty, error).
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
            NearbyNote(text: kind == .roaster ? L10n.nearbyEmptyRoasters : L10n.nearbyEmptyCoffeeShops, identifier: "nearby-empty")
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

/// The tiles of a strip, in a horizontal scroll view inside the list row (the row does not take
/// the vertical scroll: the scroll view is horizontal only).
struct NearbyTiles: View {
    let places: [NearbyPlace]
    @ScaledMetric(relativeTo: .caption) private var scaledWidth: CGFloat = 150
    @Environment(\.locale) private var locale

    var body: some View {
        let width = min(scaledWidth, 240)
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 8) {
                ForEach(places) { place in
                    NearbyTile(place: place, width: width, locale: locale)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 2)
        }
    }
}

/// One place as a card: the generic art of its kind, the name, the address and the distance; a tap
/// opens it in Apple Maps. The strings are untrusted map text, shown verbatim.
struct NearbyTile: View {
    let place: NearbyPlace
    let width: CGFloat
    let locale: Locale

    var body: some View {
        Button {
            NearbyMaps.open(place)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                ThemeGlyph(place.kind == .roaster ? Theme.Art.iconBeanAmber : Theme.Art.iconCupShot, side: 28)
                    .foregroundStyle(Theme.accent)
                Text(verbatim: place.name)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.textPrimary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                if !place.address.isEmpty {
                    Text(verbatim: place.address)
                        .font(.caption2)
                        .secondaryText()
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                Text(verbatim: NearbyRules.distanceText(meters: place.distanceMeters, locale: locale))
                    .font(.caption.weight(.semibold))
                    .accentText()
            }
            .frame(width: width, alignment: .leading)
            .padding(10)
            .frame(minHeight: 44, alignment: .topLeading)
            .themeCard(cornerRadius: 14)
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(Text(verbatim: NearbyRules.accessibilityLabel(place, locale: locale)))
        .accessibilityHint(Text(L10n.nearbyTileHint))
        .accessibilityIdentifier("nearby-tile")
    }
}

/// The one tile shown while the position is not allowed: what it is for, and a button. Not
/// determined: the button shows the system prompt. Refused: only the Settings app can change it, so
/// the button opens it. Shown always and quietly: no prompt is repeated.
struct NearbyPermissionTile: View {
    let authorization: NearbyAuthorization
    let request: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(spacing: 10) {
            Text(L10n.nearbyPermissionMessage)
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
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
