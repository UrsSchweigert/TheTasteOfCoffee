import SwiftUI

/// The words of the honest empty state (ADR 0083 point a): where a community number would show and fewer people rated
/// than the minimum (ADR 0079), the screen says "Not enough raters yet" and puts the person's own rating beside it.
/// Never a count, never "x of 5", no bar that fills, in any language: a count below the minimum hints at who rated. Nothing here
/// takes a rater count, so no screen can pass one on.
enum NotEnoughRaters {
    /// "3.5", the person's own mean in the shown locale.
    static func ownText(_ own: Double, locale: Locale) -> String {
        own.formatted(StatisticsRules.meanStyle().locale(locale))
    }

    /// "Your rating: 3.5", as the line draws it.
    static func ownLine(_ own: Double, locale: Locale) -> String {
        L10n.communityOwnRating(ownText(own, locale: locale))
    }

    /// What VoiceOver reads as the value: "Your rating, 3.5 of 5".
    static func spokenOwn(_ own: Double, locale: Locale, bundle: Bundle = .main) -> String {
        L10n.communityOwnRatingSpoken(
            AccessibilityValue.ofScale(ownText(own, locale: locale), maximum: Vocabulary.Ranges.scale.maximum, locale: locale, bundle: bundle),
            bundle: bundle
        )
    }
}

/// The empty state as one line: the sentence, and the person's own rating beside it when they have one. VoiceOver reads
/// the sentence as the label and the own rating as the value. At the accessibility text sizes the own rating moves under
/// the sentence.
struct NotEnoughRatersLine: View {
    /// The person's own mean on the rating scale, nil when they have rated nothing of this coffee.
    let ownRating: Double?
    let identifier: String
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var spokenOwn: String {
        guard let ownRating else {
            return String()
        }
        return NotEnoughRaters.spokenOwn(ownRating, locale: locale)
    }

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        layout {
            Text(L10n.communityNotEnough)
                .secondaryText()
            if let ownRating {
                if !dynamicTypeSize.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                Text(verbatim: NotEnoughRaters.ownLine(ownRating, locale: locale))
                    .monospacedDigit()
                    .foregroundStyle(Theme.textPrimary)
            }
        }
        .font(.footnote)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(L10n.communityNotEnough))
        .accessibilityValue(Text(verbatim: spokenOwn))
        .accessibilityIdentifier(identifier)
    }
}
