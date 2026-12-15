import SwiftUI

/// The intensity of one dimension: a segmented control of the vocabulary's levels, nothing
/// selected until one is picked, and "Clear" to set it back. At accessibility text sizes the
/// segments would be cut off, so it becomes a pushed list with "Not set" instead.
struct IntensityPicker: View {
    let title: String
    @Binding var selection: Vocabulary.IntensityLevel?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            Picker(selection: $selection) {
                Text(L10n.lookupPickNotSet)
                    .tag(Optional<Vocabulary.IntensityLevel>.none)
                ForEach(Vocabulary.IntensityLevel.allCases) { level in
                    Text(verbatim: VocabularyLabels.label(for: level, in: vocabulary, language: language))
                        .tag(Optional<Vocabulary.IntensityLevel>.some(level))
                }
            } label: {
                Text(verbatim: title)
            }
            .pickerStyle(.navigationLink)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(verbatim: title)
                    Spacer()
                    if selection != nil {
                        Button {
                            selection = nil
                        } label: {
                            Text(L10n.beanEntryClear)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.borderless)
                        .tint(Theme.accent)
                        .accessibilityLabel(Text(L10n.ratingIntensityClear))
                        .accessibilityValue(Text(verbatim: title))
                    }
                }
                Picker(selection: $selection) {
                    ForEach(Vocabulary.IntensityLevel.allCases) { level in
                        Text(verbatim: VocabularyLabels.label(for: level, in: vocabulary, language: language))
                            .tag(Optional<Vocabulary.IntensityLevel>.some(level))
                    }
                } label: {
                    Text(verbatim: title)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .accessibilityLabel(Text(verbatim: title))
            }
            .padding(.vertical, 4)
        }
    }
}

/// Buy again (F3): not set, yes or no. A segmented Yes and No, nothing selected until one is
/// picked, and "Clear" to set it back to not set; a pushed list with "Not set" at
/// accessibility text sizes, like `IntensityPicker`. Not set is not sent.
struct BuyAgainPicker: View {
    @Binding var selection: Bool?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            Picker(selection: $selection) {
                Text(L10n.lookupPickNotSet)
                    .tag(Optional<Bool>.none)
                Text(L10n.ratingBuyAgainYes)
                    .tag(Optional<Bool>.some(true))
                Text(L10n.ratingBuyAgainNo)
                    .tag(Optional<Bool>.some(false))
            } label: {
                Text(L10n.ratingBuyAgain)
            }
            .pickerStyle(.navigationLink)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(L10n.ratingBuyAgain)
                    Spacer()
                    if selection != nil {
                        Button {
                            selection = nil
                        } label: {
                            Text(L10n.beanEntryClear)
                                .minimumTapTarget()
                        }
                        .buttonStyle(.borderless)
                        .tint(Theme.accent)
                        .accessibilityLabel(Text(L10n.ratingBuyAgainClear))
                    }
                }
                Picker(selection: $selection) {
                    Text(L10n.ratingBuyAgainYes)
                        .tag(Optional<Bool>.some(true))
                    Text(L10n.ratingBuyAgainNo)
                        .tag(Optional<Bool>.some(false))
                } label: {
                    Text(L10n.ratingBuyAgain)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .accessibilityLabel(Text(L10n.ratingBuyAgain))
            }
            .padding(.vertical, 4)
        }
    }
}
