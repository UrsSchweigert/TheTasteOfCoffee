import SwiftUI

/// The name a bag without a catalogue name is given while it is added (M2-T128, ADR 0058): the
/// add flow asks for it and cannot save without it (`ShelfEntryEditorModel.canSave`). Saved on
/// the device with the bag. Identifier: `bag-name-add`.
struct BagNameSection: View {
    @Bindable var model: ShelfEntryEditorModel

    var body: some View {
        Section {
            BagNameField(text: $model.nameInput, identifier: "bag-name-add")
                // Without it the list draws a line only as wide as the counter.
                .listRowSeparator(.hidden)
            Text(L10n.bagNameRequired)
                .font(.footnote)
                .secondaryText()
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("bag-name-required")
        } header: {
            ThemeBeanFormHeader(
                title: L10n.bagNameHeader,
                info: InfoSpec(L10n.bagNameDeviceInfo, identifier: "info-bag-name-add"),
                titleStyle: BagTypeScale.sectionTitleStyle
            )
        }
        .surfaceRow()
    }
}
