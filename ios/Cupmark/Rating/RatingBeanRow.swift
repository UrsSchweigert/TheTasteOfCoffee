import SwiftUI

/// One criterion (M2-T140): its row of beans (`BeanRatingControl`: the label, the score or "Not
/// rated", the question, and the beans on the vocabulary's scale) and, once the score is set,
/// the numbers of its markers. VoiceOver reads the row as one adjustable element, "Aroma, 3.5 of
/// 5", with the question as its hint, and swipes up and down by a half step. The markers (a thin
/// bar for the user's own average, a ring for the community's) are drawn on the row and never
/// change the value.
struct RatingBeanRow: View {
    let title: String
    let question: String?
    let rules: BeanRatingRules
    @Binding var value: Double?
    /// The average markers (M2-T48), nil until the score is set and while there is nothing
    /// to show.
    var markers: RatingMarkers? = nil
    /// The accessibility identifier of the marker's label.
    var markerIdentifier = "rating-marker"
    /// On the row of beans only: an identifier on the whole row would also replace the markers' own.
    var rowIdentifier = "rating-score"
    /// The cupping reference as text (M2-T141), nil until the score is set and where there is none.
    var reference: RatingReferenceLine? = nil
    var referenceIdentifier = "rating-reference"
    /// The markers and the reference the row gets once its score is set (M14-T35). Before that their lines are
    /// laid out but not drawn and not read out (no number shows, so nothing anchors the rating): the row has its
    /// final height from the start, and the first tap on its beans moves nothing below it.
    var reservedMarkers: RatingMarkers? = nil
    var reservedReference: RatingReferenceLine? = nil
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            BeanRatingControl(
                title: title,
                rules: rules,
                value: $value,
                ownAverage: markers?.own,
                communityMean: markers?.community?.mean,
                identifier: rowIdentifier,
                question: question
            )
            if let markers {
                markerLabels(markers, identified: true)
            } else if value == nil, let reservedMarkers {
                markerLabels(reservedMarkers, identified: false)
                    .hidden()
                    .accessibilityHidden(true)
            }
            if let reference {
                referenceLabel(reference, identified: true)
            } else if value == nil, let reservedReference {
                referenceLabel(reservedReference, identified: false)
                    .hidden()
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 4)
    }

    /// The cupping reference (M2-T141): text only, labelled as the cuppers' reference, never as community or raters;
    /// VoiceOver reads it with the scale.
    private func referenceLabel(_ reference: RatingReferenceLine, identified: Bool) -> some View {
        Text(verbatim: reference.text(locale: locale))
            .font(.footnote)
            .monospacedDigit()
            .secondaryText()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityLabel(Text(verbatim: reference.spoken(locale: locale)))
            .accessibilityIdentifier(identified ? referenceIdentifier : "")
    }

    /// The numbers of the markers, under the beans at every text size so they never push the
    /// score off the row. Each is its own accessibility element, "Your average for this coffee,
    /// 3.5 of 5", present only while the marker is (after the score is set). Each starts with
    /// the shape of its marker on the row.
    @ViewBuilder
    private func markerLabels(_ markers: RatingMarkers, identified: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let own = markers.own {
                let mean = own.formatted(StatisticsRules.meanStyle().locale(locale))
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Capsule()
                        .fill(Theme.averageMarker)
                        .frame(width: 3, height: 10)
                        .accessibilityHidden(true)
                    Text(verbatim: L10n.ratingMarkerOwn(mean))
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(Theme.averageMarker)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: L10n.ratingMarkerOwnSpoken(
                    AccessibilityValue.ofScale(mean, maximum: RatingScale.shownScale.maximum, locale: locale)
                )))
                .accessibilityIdentifier(identified ? markerIdentifier : "")
            }
            if let community = markers.community {
                let text = L10n.coffeeAveragesCommunity(
                    mean: community.mean.formatted(StatisticsRules.meanStyle().locale(locale)),
                    raters: community.raters.formatted(.number.locale(locale))
                )
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Circle()
                        .stroke(Theme.textPrimary, lineWidth: 2)
                        .frame(width: 8, height: 8)
                        .accessibilityHidden(true)
                    Text(verbatim: text)
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(Theme.averageMarker)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: CommunitySpoken.text(community, locale: locale)))
                .accessibilityIdentifier(identified ? "\(markerIdentifier)-community" : "")
            }
        }
    }
}
