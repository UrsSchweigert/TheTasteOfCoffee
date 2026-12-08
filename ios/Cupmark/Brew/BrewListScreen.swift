import Combine
import SwiftUI

/// The brews of one shelf entry (M2-T20), newest first, read from the local store. Each row
/// shows when it was brewed, the method and whether it is rated, and opens its rating, so a
/// brew can be rated later (docs/04 F3). Reached from the shelf entry's screen.
struct BrewListScreen: View {
    @State private var model: BrewListModel
    /// The brew the user asked to delete and has not confirmed yet (M2-T57).
    @State private var brewToDelete: UUID?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage

    init(store: AccountStore, shelfEntry localID: UUID, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        _model = State(initialValue: BrewListModel(shelfEntry: localID, store: store))
        self.vocabulary = vocabulary
        self.language = language
    }

    var body: some View {
        List {
            if model.loadFailed {
                Section {
                    Text(L10n.shelfStoreErrorTitle)
                        .secondaryText()
                }
                .cardRow()
            } else if model.entryMissing {
                Section {
                    Text(L10n.brewNotFound)
                        .secondaryText()
                        .accessibilityIdentifier("brew-list-not-found")
                }
                .cardRow()
            } else if model.rows.isEmpty {
                Section {
                    Text(L10n.brewListEmpty)
                        .secondaryText()
                        .accessibilityIdentifier("brew-list-empty")
                }
                .cardRow()
            } else {
                ForEach(model.rows) { row in
                    // One card per brew (M2-T56b): a section of its own, so the system rounds it and
                    // keeps a gap between the cards. The swipe actions are the row's, as before.
                    Section {
                        // A value link: the rating screen and its model are made only when it opens.
                        NavigationLink(value: BrewRatingRoute(brewLocalID: row.id)) {
                            BrewListRowView(row: row, vocabulary: vocabulary, language: language)
                        }
                        .accessibilityIdentifier("brew-list-row")
                        .cardRow()
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            // Keeps the brew's parameters as a recipe (M2-T27); VoiceOver lists it
                            // as an action.
                            if !row.isRecipe {
                                Button {
                                    model.saveAsRecipe(row.id)
                                } label: {
                                    Label {
                                        Text(L10n.brewListSaveAsRecipe)
                                    } icon: {
                                        // Swipe actions draw only a system image (M2-T80: a picture of the art set is not resized there).
                                        Image(systemName: "bookmark")
                                    }
                                }
                                .tint(Theme.swipeAction)
                                .accessibilityIdentifier("brew-list-save-recipe")
                            }
                        }
                        // Delete asks first, so no full swipe (M2-T57); VoiceOver lists it as an
                        // action of the row. Deliberately no `.destructive` role: that role makes
                        // the List play the row-removal animation on tap, while the brew only goes
                        // after the confirmation. The destructive role sits on the dialog's button.
                        // The tint is a swipe-action token (white label contrast is pinned for
                        // those; `ErrorText` is a text colour and fails with a white label in dark).
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            Button {
                                brewToDelete = row.id
                            } label: {
                                Label {
                                    Text(L10n.brewListDelete)
                                } icon: {
                                    Image(systemName: "trash")
                                }
                            }
                            .tint(Theme.swipeActionDestructive)
                            .accessibilityIdentifier("brew-list-delete")
                        }
                    }
                }
                if model.deleteFailed {
                    Section {
                        Text(L10n.brewListDeleteFailed)
                            .secondaryText()
                            .accessibilityIdentifier("brew-list-delete-failed")
                    }
                    .cardRow()
                }
                if model.recipeSaveFailed {
                    Section {
                        Text(L10n.brewListRecipeSaveFailed)
                            .secondaryText()
                    }
                    .cardRow()
                }
            }
        }
        .listSectionSpacing(.compact)
        // A deleted brew goes and the cards below move up (M2-T112).
        .animatesRemovals(of: model.rows.map(\.id))
        .marbleScreen()
        .alert(
            L10n.brewListDeleteConfirmTitle,
            isPresented: Binding(
                get: { brewToDelete != nil },
                set: { isPresented in
                    if !isPresented {
                        brewToDelete = nil
                    }
                }
            ),
            presenting: brewToDelete
        ) { brewID in
            Button(L10n.commonCancel, role: .cancel) {}
            Button(role: .destructive) {
                model.delete(brewID)
            } label: {
                Text(L10n.brewListDeleteConfirm)
            }
            .accessibilityIdentifier("brew-list-delete-confirm")
        } message: { _ in
            Text(L10n.brewListDeleteMessage)
        }
        // No destination is registered here (M2-T40): this view is itself pushed, and a
        // destination declared inside a pushed view can be lost when the stack rebuilds it.
        // `BrewRatingRoute` is registered at the stack root, by `brewNavigationDestinations`.
        .navigationTitle(Text(L10n.brewListTitle))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            model.reload()
        }
        .onReceive(NotificationCenter.default.publisher(for: AccountStore.didSaveNotification, object: model.store)) { _ in
            model.reload()
        }
    }
}

/// One brew in the list: the time it was brewed, the method (for a machine brew with the names of its
/// wheel steps, M9-T7), rated or not, and a sync issue.
struct BrewListRowView: View {
    let row: BrewListRow
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(row.brewedAt, format: DisplayDate.dayAndTime)
                .font(.headline)
            if let method = row.method {
                Text(verbatim: VocabularyLabels.label(for: method, in: vocabulary, language: language))
                    .font(.subheadline)
            }
            if let steps = row.machineSteps {
                Text(verbatim: steps.text(in: vocabulary, language: language))
                    .font(.subheadline)
                    .secondaryText()
            }
            Label {
                Text(row.isRated ? L10n.brewListRated : L10n.brewListNotRated)
            } icon: {
                ThemeGlyph(row.isRated ? Theme.Art.iconStarFill : Theme.Art.iconStar, side: 18, relativeTo: .subheadline)
                    .accessibilityHidden(true)
            }
            .font(.subheadline)
            .foregroundStyle(row.isRated ? Theme.accent : Theme.textSecondary)
            if let overall = row.overall {
                scoreLine(overall)
            }
            if row.isRecipe {
                Label {
                    Text(L10n.brewListIsRecipe)
                } icon: {
                    ThemeGlyph(Theme.Art.iconBookmarkFill, side: 18, relativeTo: .subheadline)
                        .accessibilityHidden(true)
                }
                .font(.subheadline)
                .secondaryText()
            }
            if row.issue != nil {
                Label {
                    Text(L10n.shelfRowIssue)
                } icon: {
                    ThemeGlyph(Theme.Art.iconCloudIssue, side: 16, relativeTo: .footnote)
                        .foregroundStyle(Theme.errorText)
                        .accessibilityHidden(true)
                }
                .font(.footnote)
                .secondaryText()
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    /// A rated brew's own overall score and, next to it, the coffee's average overall ("avg
    /// 3.7", only with two or more rated brews), so a brew is read against the others
    /// (M2-T48). VoiceOver reads "Overall 4.0, coffee average 3.7".
    private func scoreLine(_ overall: Double) -> some View {
        HStack(spacing: 12) {
            Text(verbatim: L10n.brewListOverall(RatingFormat.shownScore(overall, locale: locale)))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .accentText()
            if let average = row.coffeeAverageOverall {
                let mean = average.formatted(StatisticsRules.meanStyle().locale(locale))
                Text(verbatim: L10n.brewListAverage(mean))
                    .font(.subheadline)
                    .monospacedDigit()
                    .secondaryText()
                    .accessibilityLabel(Text(verbatim: L10n.brewListAverageSpoken(mean)))
            }
        }
    }
}
