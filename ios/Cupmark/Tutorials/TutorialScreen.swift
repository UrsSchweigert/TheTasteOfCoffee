import SwiftUI

/// The step-by-step tutorial of one brew method (M10-T5, ADR 0082 as amended by ADR 0092), opened from the brew form.
///
/// One card per step: the step's text, and the method's hero picture on the first card only. Swipe or Next moves on,
/// Back moves back, progress dots and "Step n of N" show where the person is, Close (between Back and Next) ends it. Nothing is
/// saved, sent or counted here. VoiceOver reads the step text; the picture is decorative. At large Dynamic Type the
/// picture gets smaller and the text wraps and scrolls. With Reduce Motion the card changes without an animation.
struct TutorialScreen: View {
    let content: TutorialContent
    /// The method's name as the vocabulary labels it in the person's language, shown above the steps.
    let methodName: String
    @State private var position: TutorialPosition
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(content: TutorialContent, methodName: String) {
        self.content = content
        self.methodName = methodName
        _position = State(initialValue: TutorialPosition(count: content.stepCount))
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Text(verbatim: methodName)
                    .font(.headline)
                    .multilineTextAlignment(.center)
                    .padding(.top, 8)
                    .accessibilityIdentifier("tutorial-method")
                TabView(selection: pageSelection) {
                    ForEach(Array(content.steps.enumerated()), id: \.offset) { index, step in
                        TutorialCard(
                            step: step,
                            picture: content.picture(forStepAt: index),
                            maxPictureHeight: dynamicTypeSize.isAccessibilitySize ? 120 : 260
                        )
                        .tag(index)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .accessibilityIdentifier("tutorial-pager")
                // A solid strip under the counter and the buttons: text drawn straight on the marble fails the contrast audit.
                VStack(spacing: 0) {
                    progress
                    controls
                }
                .frame(maxWidth: .infinity)
                .background(Theme.listBackground)
            }
            .marbleScreen()
            .navigationTitle(L10n.howToTitle)
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var pageSelection: Binding<Int> {
        Binding(get: { position.index }, set: { position.select($0) })
    }

    /// The step counter (read by VoiceOver) and the dots (hidden from it).
    private var progress: some View {
        VStack(spacing: 6) {
            let number = (position.index + 1).formatted()
            let total = content.stepCount.formatted()
            Text(verbatim: L10n.howToStepOf(number, total))
                .font(.footnote)
                .secondaryText()
                .accessibilityIdentifier("tutorial-step-count")
            HStack(spacing: 8) {
                ForEach(0..<content.stepCount, id: \.self) { index in
                    Circle()
                        .frame(width: 8, height: 8)
                        .foregroundStyle(index == position.index ? .primary : .tertiary)
                }
            }
            .accessibilityHidden(true)
        }
        .padding(.vertical, 8)
    }

    private var controls: some View {
        HStack {
            // Back is left out on the first step, not greyed out: a disabled control is faded and fails the contrast audit.
            if !position.isFirst {
                Button {
                    move { $0.back() }
                } label: {
                    Text(L10n.howToBack)
                        .frame(minHeight: 44)
                }
                .accessibilityIdentifier("tutorial-back")
            }
            Spacer()
            Button {
                dismiss()
            } label: {
                Text(L10n.howToClose)
                    .frame(minHeight: 44)
            }
            .accessibilityIdentifier("tutorial-close")
            Spacer()
            if !position.isLast {
                Button {
                    move { $0.next() }
                } label: {
                    Text(L10n.howToNext)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("tutorial-next")
            }
        }
        .padding(.horizontal)
        .padding(.bottom, 12)
    }

    /// Moves the card, animated unless the person has Reduce Motion on.
    private func move(_ change: (inout TutorialPosition) -> Void) {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) {
            change(&position)
        }
    }
}

/// One step: the picture (when the card has one) above the step's text, which scrolls when it is long.
private struct TutorialCard: View {
    let step: TutorialStepSpec
    let picture: String?
    let maxPictureHeight: CGFloat

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let picture {
                    Image(picture)
                        .resizable()
                        .scaledToFit()
                        .frame(maxHeight: maxPictureHeight)
                        .frame(maxWidth: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .accessibilityHidden(true)
                        .accessibilityIdentifier("tutorial-hero")
                }
                Text(LocalizedStringKey(step.textKey))
                    .font(.title3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("tutorial-step-text")
            }
            .padding()
        }
    }
}
