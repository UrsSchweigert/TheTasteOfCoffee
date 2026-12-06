#if DEBUG
import SwiftUI

/// The bean rating control (M2-T139) on a screen of its own for the UI tests of the control itself (the rating screen
/// uses it from M2-T140): an unset row, a row with both markers, and room below them so the screen scrolls. The scale
/// is the newest published one (`Vocabulary.scoreScales`), the bean scale of v6; the markers' values are fixtures.
struct UITestBeanRatingScreen: View {
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @State private var unset: Double? = nil
    @State private var marked: Double? = UITestBeanRatingScreen.markedStart

    static let markedStart = 3.0
    static let ownAverage = 3.8
    static let communityMean = 3.6

    private var rules: BeanRatingRules {
        let newest = Vocabulary.scoreScales.max { lhs, rhs in lhs.key < rhs.key }
        return BeanRatingRules(scale: newest?.value ?? Vocabulary.Ranges.scale)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    BeanRatingControl(title: label(.overall), rules: rules, value: $unset, identifier: "bean-rating")
                    BeanRatingControl(
                        title: label(.aroma),
                        rules: rules,
                        value: $marked,
                        ownAverage: UITestBeanRatingScreen.ownAverage,
                        communityMean: UITestBeanRatingScreen.communityMean,
                        identifier: "bean-rating-marked"
                    )
                    // Room below the rows, so a vertical drag on a row has something to scroll.
                    Color.clear
                        .frame(height: 1600)
                        .accessibilityHidden(true)
                }
                .padding()
            }
            .marbleScreen()
            .navigationTitle(Text(L10n.ratingTitle))
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func label(_ criterion: Vocabulary.Criterion) -> String {
        VocabularyLabels.label(for: criterion, in: vocabulary, language: language)
    }
}
#endif
