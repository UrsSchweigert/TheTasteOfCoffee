import SwiftUI

/// The sheet that logs a brew of a shelf entry and then offers to rate it (M2-T19, M2-T20).
///
/// It shows `BrewFormScreen` until the brew is saved, then `RatingScreen` for that brew in
/// its place, so the rating needs no extra tap and the saved form is not on the back stack.
/// The rating screen's "Later" closes the sheet; the brew stays unrated and can be rated from
/// the brew list. A repeat (M2-T27, `BrewRoute.start`) opens the form prefilled with the last
/// brew or a recipe; `BrewFlowModel` holds the flow.
struct BrewSheet: View {
    let store: AccountStore
    let route: BrewRoute
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var flow: BrewFlowModel

    init(store: AccountStore, route: BrewRoute, vocabulary: VocabularyStore, language: VocabularyLanguage) {
        self.store = store
        self.route = route
        self.vocabulary = vocabulary
        self.language = language
        _flow = State(initialValue: BrewFlowModel(route: route, store: store))
    }

    var body: some View {
        NavigationStack {
            switch flow.phase {
            case .rating(let savedBrewID):
                RatingScreen(
                    store: store,
                    brew: savedBrewID,
                    mode: .afterBrew,
                    repeatedFrom: flow.form.copiedBrewID,
                    vocabulary: vocabulary,
                    language: language
                )
            case .brewing:
                BrewFormScreen(
                    model: flow.form,
                    vocabulary: vocabulary,
                    language: language,
                    dismissesOnSave: false
                )
            }
        }
        // The brew form is a drawer that slides up (M14-T69). The rating after the save keeps the sheet it always had.
        .modifier(BrewDrawerPresentation(isDrawer: isDrawer))
    }

    /// Whether the sheet shows the brew form as the drawer (the form before the save).
    private var isDrawer: Bool {
        if case .brewing = flow.phase {
            return true
        }
        return false
    }
}

/// The drawer's sheet (M14-T69): a detent that leaves a transparent band at the top, and the light birch wood in a frame as
/// the sheet's background. Applied only while the brew form shows; the rating sheet keeps the system's presentation.
private struct BrewDrawerPresentation: ViewModifier {
    let isDrawer: Bool

    func body(content: Content) -> some View {
        if isDrawer {
            content
                .presentationDetents([.fraction(Theme.Drawer.detentFraction), .large])
                .presentationBackground { DrawerWoodBackground() }
                .presentationCornerRadius(Theme.Drawer.cornerRadius)
        } else {
            content
        }
    }
}
