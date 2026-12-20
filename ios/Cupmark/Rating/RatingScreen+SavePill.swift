import SwiftUI

extension RatingScreen {
    // MARK: - Save at the thumb (M14-T5)

    /// Save as a pill at the bottom of the screen, as on the brew form (`brew-save-pill`), but pinned: the rating is
    /// long, and the thumb is at the bottom. The same action and the same enabling as the bar's Save (`rating-save`,
    /// `RatingFormModel.canSave`). While criteria have no score it says how many ("3 still to score"), next to
    /// "Save" and under it at accessibility text sizes. It sits in the bottom safe-area inset, so the home indicator
    /// never covers it and the form scrolls clear of it.
    var savePill: some View {
        let remaining = model.isReadOnly ? nil : RatingSavePill.remainingText(missing: model.draft.missingCriteria.count)
        return Button {
            save()
        } label: {
            // The pill keeps the room of the count's line also when nothing is missing (M14-T35): one height from
            // the first tap to the last.
            RatingSavePillLabel(remaining: remaining, reserved: model.isReadOnly ? nil : RatingSavePill.remainingText(missing: 2))
        }
        .buttonStyle(.titlePill(.amber))
        .disabled(!model.canSave)
        .accessibilityLabel(savePillLabel(missing: model.isReadOnly ? 0 : model.draft.missingCriteria.count))
        // Voice Control: "Tap Save" also while the count is part of the label.
        .accessibilityInputLabels([Text(L10n.ratingSave)])
        .accessibilityIdentifier("rating-save-pill")
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(.regularMaterial)
    }

    /// "Save", or "Save, 3 still to score" (M14-T5).
    func savePillLabel(missing: Int) -> Text {
        if let label = RatingSavePill.accessibilityLabel(missing: missing) {
            return Text(verbatim: label)
        }
        return Text(L10n.ratingSave)
    }
}

/// The texts of the Save pill at the bottom of the rating (M14-T5). Pure, so they are tested without a view.
enum RatingSavePill {
    /// How many criteria still have no score, as the pill says it: "3 still to score", "1 still to score" (the two
    /// plural forms English and German have, each a catalogue key of its own), nil when none is missing. The number
    /// is in the device locale.
    static func remainingText(missing: Int, locale: Locale = .current, bundle: Bundle = .main) -> String? {
        if missing <= 0 {
            return nil
        }
        if missing == 1 {
            return L10n.ratingSaveRemainingOne(bundle: bundle)
        }
        return L10n.ratingSaveRemainingOther(missing.formatted(.number.locale(locale)), bundle: bundle)
    }

    /// What VoiceOver reads while criteria are missing: "Save, 3 still to score". Whole sentences of their own in the
    /// catalogue, so German has its lower case after the comma ("Speichern, noch 8 Kriterien ohne Punkte"). Nil when
    /// none is missing: the pill's title, "Save", is read.
    static func accessibilityLabel(missing: Int, locale: Locale = .current, bundle: Bundle = .main) -> String? {
        if missing <= 0 {
            return nil
        }
        if missing == 1 {
            return L10n.ratingSaveWithRemainingOne(bundle: bundle)
        }
        return L10n.ratingSaveWithRemainingOther(missing.formatted(.number.locale(locale)), bundle: bundle)
    }
}

/// The label of the rating's Save pill: "Save" and, while criteria are missing, how many, side by side; one under the
/// other at accessibility text sizes, so neither is cut. There the count's line keeps its room when nothing is
/// missing any more (`reserved`, drawn hidden), so the pill has one height all the way (M14-T35); side by side the
/// pill's height is the same with and without the count, and "Save" stays in the middle.
private struct RatingSavePillLabel: View {
    let remaining: String?
    /// A count's text of the usual length, for the room kept at accessibility sizes; nil keeps none.
    var reserved: String? = nil
    @Environment(\.dynamicTypeSize) var dynamicTypeSize

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
        return layout {
            Text(L10n.ratingSave)
                .font(.headline)
                .foregroundStyle(TitlePillKind.amber.contentColour)
                .lineLimit(1)
                .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
            if let remaining {
                countLine(remaining)
            } else if stacked, let reserved {
                countLine(reserved)
                    .hidden()
            }
        }
        .frame(maxWidth: .infinity)
    }

    /// One line at accessibility sizes (it shrinks instead of wrapping), so the pill's height does not depend on
    /// the number.
    func countLine(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.subheadline)
            .foregroundStyle(TitlePillKind.amber.contentColour)
            .multilineTextAlignment(.center)
            .lineLimit(dynamicTypeSize.isAccessibilitySize ? 1 : TitlePillMetrics.lineLimit)
            .minimumScaleFactor(TitlePillMetrics.minimumScaleFactor)
    }
}
