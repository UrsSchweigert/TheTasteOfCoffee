import SwiftUI

/// A long pick list (origins, varieties) as a pushed screen: "Not set", then the entries in
/// sections by index letter, with an A to Z index on the trailing edge. A tap picks the entry
/// and goes back. No search field (invariant 1).
struct IndexedPickList<Item: VocabularyItem>: View {
    let title: LocalizedStringKey
    let sections: [PickListSection<Item>]
    @Binding var selection: Item?
    /// Entries to offer first, under "Recent" (the grinders of the latest brews, M2-T26), in
    /// the order given. Empty for no such section.
    var recents: [Item] = []
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// The rows of `recents`, with the labels the sections already hold.
    private var recentRows: [PickListRow<Item>] {
        let rows = sections.flatMap(\.rows)
        return recents.compactMap { item in rows.first { row in row.item == item } }
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                Section {
                    Button {
                        pick(nil)
                    } label: {
                        PickListRowLabel(isSelected: selection == nil, isRegion: false) {
                            Text(L10n.lookupPickNotSet)
                        }
                    }
                    .accessibilityAddTraits(selection == nil ? [.isSelected] : [])
                }
                .surfaceRow()
                if !recentRows.isEmpty {
                    Section {
                        ForEach(recentRows) { row in
                            Button {
                                pick(row.item)
                            } label: {
                                PickListRowLabel(isSelected: selection == row.item, isRegion: false) {
                                    Text(verbatim: row.label)
                                }
                            }
                            .accessibilityAddTraits(selection == row.item ? [.isSelected] : [])
                        }
                    } header: {
                        Text(L10n.pickListRecent)
                            .sectionNotePlate()
                    }
                    .surfaceRow()
                }
                ForEach(sections) { section in
                    Section {
                        ForEach(section.rows) { row in
                            Button {
                                pick(row.item)
                            } label: {
                                PickListRowLabel(isSelected: selection == row.item, isRegion: row.isRegion) {
                                    Text(verbatim: row.label)
                                }
                            }
                            .accessibilityAddTraits(selection == row.item ? [.isSelected] : [])
                            .id(row.id)
                        }
                    } header: {
                        Text(verbatim: section.letter)
                            .sectionNotePlate()
                    }
                    .surfaceRow()
                }
            }
            .marbleScreen()
            .safeAreaInset(edge: .trailing, spacing: 0) {
                // At accessibility text sizes the letters would not fit; the section headers
                // remain, and VoiceOver users move between them with the headings rotor.
                if !dynamicTypeSize.isAccessibilitySize {
                    index(proxy)
                }
            }
        }
        .navigationTitle(Text(title))
        .navigationBarTitleDisplayMode(.inline)
    }

    /// The A to Z index: one button per section, scrolling to its first row. Hidden from
    /// VoiceOver, which reads the section headers as headings instead.
    private func index(_ proxy: ScrollViewProxy) -> some View {
        VStack(spacing: 2) {
            ForEach(sections) { section in
                // Tap target: the index letters stay small, like the system's section index, so
                // A to Z fit beside the list; the rows themselves are full-height list rows.
                Button {
                    guard let first = section.rows.first else {
                        return
                    }
                    withAnimation {
                        proxy.scrollTo(first.id, anchor: .top)
                    }
                } label: {
                    Text(verbatim: section.letter)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.cream)
                        .frame(minWidth: 20)
                }
                .buttonStyle(.borderless)
            }
        }
        // Cream on a plate (M2-T79): the letters sit on the marble beside the list, never bare.
        .padding(.horizontal, 2)
        .padding(.vertical, 6)
        .marblePlate(cornerRadius: 10)
        .frame(maxHeight: .infinity)
        .accessibilityHidden(true)
    }

    private func pick(_ item: Item?) {
        selection = item
        dismiss()
    }
}

/// The label of a pick-list row: the text, indented for a region, and a checkmark when picked.
struct PickListRowLabel<Content: View>: View {
    let isSelected: Bool
    let isRegion: Bool
    @ViewBuilder let content: () -> Content

    var body: some View {
        HStack {
            content()
                .foregroundStyle(Theme.textPrimary)
                .padding(.leading, isRegion ? 20 : 0)
            Spacer(minLength: 8)
            if isSelected {
                Image(systemName: "checkmark")
                    .accentText()
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
    }
}

/// A form row that opens an `IndexedPickList` and shows the current pick, or "Not set".
/// VoiceOver reads the title as the label and the pick as the value ("Origin, Not set",
/// M2-T33), like a `Picker`.
struct IndexedPickListRow<Item: VocabularyItem>: View {
    let title: LocalizedStringKey
    @Binding var selection: Item?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    /// Builds the sections when the list opens.
    let sections: @MainActor () -> [PickListSection<Item>]
    /// Entries offered first under "Recent" (see `IndexedPickList`).
    var recents: [Item] = []

    var body: some View {
        NavigationLink {
            IndexedPickList(title: title, sections: sections(), selection: $selection, recents: recents)
        } label: {
            LabeledContent {
                if let selection {
                    Text(verbatim: VocabularyLabels.label(for: selection, in: vocabulary, language: language))
                } else {
                    Text(L10n.lookupPickNotSet)
                }
            } label: {
                Text(title)
            }
        }
        .accessibilityLabel(Text(title))
        .accessibilityValue(accessibilityValue)
    }

    private var accessibilityValue: Text {
        if let selection {
            return Text(verbatim: VocabularyLabels.label(for: selection, in: vocabulary, language: language))
        }
        return Text(L10n.lookupPickNotSet)
    }
}

/// Roast level on the five swatches of the roast scale of the taste reference (M2-T97): a row of five swatch
/// buttons (the colours come from the bundled reference file, the names from the vocabulary) and "Not set". The
/// chosen swatch has a thick edge and a triangle under it, and its name is written beside the title, so the choice
/// is never colour alone. For VoiceOver the swatch row is one adjustable element, "Roast level", whose value is the
/// level's label or "Not set": swipe up or down to step through the five levels (from "Not set" to the first, and
/// past the last it stays). The swatches stay buttons for touch only. "Not set" is its own button. Without the
/// reference file (no colours) it is the plain pick list. Nothing is typed.
struct RoastLevelPicker: View {
    @Binding var selection: Vocabulary.RoastLevel?
    let vocabulary: VocabularyStore
    let language: VocabularyLanguage
    var scale: [TasteRoastScaleLevel] = TasteReferenceSet.bundled.roastScale

    var body: some View {
        if scale.isEmpty {
            OptionalVocabularyPicker(
                title: BeanAttributeField.roastLevel.title,
                selection: $selection,
                vocabulary: vocabulary,
                language: language
            )
            .pickerStyle(.navigationLink)
            .accessibilityIdentifier("roast-level-picker")
        } else {
            VStack(alignment: .leading, spacing: 8) {
                // Visible title and value; VoiceOver gets them from the swatch row below.
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(BeanAttributeField.roastLevel.title)
                    Spacer(minLength: 0)
                    Group {
                        if let selection {
                            Text(verbatim: levelLabel(of: selection))
                                .fontWeight(.semibold)
                        } else {
                            Text(L10n.lookupPickNotSet)
                                .secondaryText()
                        }
                    }
                    .multilineTextAlignment(.trailing)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(true)
                HStack(spacing: 6) {
                    ForEach(scale, id: \.level) { step in
                        swatchButton(step)
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(BeanAttributeField.roastLevel.title))
                .accessibilityValue(selection.map { level in Text(verbatim: levelLabel(of: level)) } ?? Text(L10n.lookupPickNotSet))
                .accessibilityAdjustableAction { direction in
                    adjust(direction)
                }
                .accessibilityIdentifier("roast-swatch-row")
                Button {
                    selection = nil
                } label: {
                    Text(L10n.lookupPickNotSet)
                        .fontWeight(selection == nil ? .semibold : .regular)
                        .minimumTapTarget()
                }
                .buttonStyle(.borderless)
                .tint(Theme.accent)
                .accessibilityAddTraits(selection == nil ? .isSelected : [])
                .accessibilityIdentifier("roast-swatch-none")
            }
            .padding(.vertical, 4)
        }
    }

    /// One step through the levels for VoiceOver: up from "Not set" to the first, never past the last; down from
    /// the first to "Not set".
    private func adjust(_ direction: AccessibilityAdjustmentDirection) {
        let levels = scale.map(\.level)
        let index = selection.flatMap { level in levels.firstIndex(of: level) }
        switch direction {
        case .increment:
            if let index {
                selection = levels[min(index + 1, levels.count - 1)]
            } else {
                selection = levels.first
            }
        case .decrement:
            if let index, index > 0 {
                selection = levels[index - 1]
            } else {
                selection = nil
            }
        @unknown default:
            break
        }
    }

    private func swatchButton(_ step: TasteRoastScaleLevel) -> some View {
        let isSelected = selection == step.level
        let shape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        return Button {
            selection = step.level
        } label: {
            VStack(spacing: 2) {
                shape
                    .fill(Theme.swatch(red: step.red, green: step.green, blue: step.blue))
                    .overlay {
                        shape.strokeBorder(isSelected ? Theme.textPrimary : Theme.textSecondary, lineWidth: isSelected ? 3 : 1)
                    }
                    .frame(height: 44)
                Image(systemName: "arrowtriangle.up.fill")
                    .font(.caption2)
                    .foregroundStyle(Theme.textPrimary)
                    .opacity(isSelected ? 1 : 0)
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: levelLabel(of: step.level)))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("roast-swatch-\(step.level.rawValue)")
    }

    private func levelLabel(of level: Vocabulary.RoastLevel) -> String {
        VocabularyLabels.label(for: level, in: vocabulary, language: language)
    }
}

/// Vocabulary labels from contracts/i18n, with the id as the fallback if the bundle lacks one.
enum VocabularyLabels {
    static func label<Item: VocabularyItem>(for item: Item, in vocabulary: VocabularyStore, language: VocabularyLanguage) -> String {
        (try? vocabulary.label(for: item, language: language)) ?? item.rawValue
    }
}
