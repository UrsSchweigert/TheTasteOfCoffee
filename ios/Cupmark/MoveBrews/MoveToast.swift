import SwiftUI

/// The short line after a move ("Moved 3 brews to <bag>.") with "Show bag", which opens the bag the brews went to.
/// It stays a few seconds and goes by itself; VoiceOver is told the result when it appears.
struct MoveToast: View {
    let result: MoveResult
    let onShowBag: () -> Void
    let onDismiss: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// How long the line stays.
    static var visibleFor: Duration {
        #if DEBUG
        if let longer = UITestMoveToast.visibleFor() { return longer }
        #endif
        return .seconds(10)
    }

    var body: some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        layout {
            Text(verbatim: result.text)
                .font(.footnote)
                .foregroundStyle(Theme.textPrimary)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("move-toast-text")
            Button {
                onShowBag()
            } label: {
                Text(L10n.moveBrewsShowBag)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.accent)
                    .minimumTapTarget()
            }
            .buttonStyle(.borderless)
            .accessibilityHint(Text(L10n.moveBrewsShowBagHint))
            .accessibilityIdentifier("move-toast-show-bag")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .themeCard(cornerRadius: 16)
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .task(id: result) {
            AccessibilityNotification.Announcement(result.text).post()
            try? await Task.sleep(for: MoveToast.visibleFor)
            if !Task.isCancelled {
                onDismiss()
            }
        }
    }
}

extension View {
    /// Shows the line of a finished move at the top of the screen while `result` is set. "Show bag" clears it and
    /// calls `showBag` with the bag the brews went to.
    func moveToast(_ result: Binding<MoveResult?>, showBag: @escaping @MainActor (UUID) -> Void) -> some View {
        overlay(alignment: .top) {
            if let shown = result.wrappedValue {
                MoveToast(
                    result: shown,
                    onShowBag: {
                        result.wrappedValue = nil
                        showBag(shown.targetBagID)
                    },
                    onDismiss: {
                        result.wrappedValue = nil
                    }
                )
            }
        }
    }
}
