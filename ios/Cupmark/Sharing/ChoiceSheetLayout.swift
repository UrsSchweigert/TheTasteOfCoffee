import SwiftUI

/// The layout of a sheet that ends in choice buttons ("Turn on" and "Not now"): the words scroll, the buttons stay whole at
/// the bottom of the sheet, on the smallest phone too. At accessibility text sizes pinned buttons would take most of the
/// sheet, so there they follow the words and are reached by scrolling.
struct ChoiceSheetLayout<Content: View, Buttons: View>: View {
    let identifier: String
    private let content: Content
    private let buttons: Buttons
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(identifier: String, @ViewBuilder content: () -> Content, @ViewBuilder buttons: () -> Buttons) {
        self.identifier = identifier
        self.content = content()
        self.buttons = buttons()
    }

    var body: some View {
        let scrollsButtons = dynamicTypeSize.isAccessibilitySize
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                content
                if scrollsButtons {
                    buttons
                }
            }
            .padding(20)
        }
        .marbleScreen()
        .accessibilityIdentifier(identifier)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !scrollsButtons {
                VStack(spacing: 12) {
                    buttons
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                // A solid colour: the contrast audit measures against what shows through a material.
                .background(Theme.listBackground)
            }
        }
        // Half a screen leaves too little room for the words above the two buttons.
        .presentationDetents([.large])
    }
}
