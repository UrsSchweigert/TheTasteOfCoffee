import SwiftUI

/// The sheet of a nearby place (M4-T20, ADR 0044): the place's name and city, "Open in Apple Maps" (what the tile
/// did before), and the private note row. The name and the city are untrusted map text, shown with
/// `Text(verbatim:)`, never stored: the note's store keeps only the place's `MKMapItem` identifier
/// (`PlaceNoteSubject`). Identifiers: `place-sheet`, `place-open-maps`, `place-close`.
struct PlaceSheet: View {
    let place: NearbyPlace
    let store: AccountStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: place.name)
                            .font(.headline)
                            .foregroundStyle(Theme.textPrimary)
                        if !place.city.isEmpty {
                            Text(verbatim: place.city)
                                .font(.subheadline)
                                .secondaryText()
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .combine)
                    Button {
                        NearbyMaps.open(place)
                    } label: {
                        Label {
                            Text(L10n.placeOpenMaps)
                        } icon: {
                            Image(systemName: "map")
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(Theme.accent)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .minimumTapTarget()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("place-open-maps")
                }
                .cardRow()
                if let subject = PlaceNoteSubject.subject(forMapItemIdentifier: place.mapItemIdentifier) {
                    NoteRowSection(store: store, subject: subject, paywall: .allowed)
                }
            }
            .listSectionSpacing(.compact)
            .marbleScreen()
            .navigationTitle(Text(L10n.placeSheetTitle))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Text(L10n.placeClose)
                            .minimumTapTarget()
                    }
                    .accessibilityIdentifier("place-close")
                }
            }
            .accessibilityIdentifier("place-sheet")
        }
    }
}
