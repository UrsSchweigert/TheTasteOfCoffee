import SwiftUI

// Row, text and card modifiers of the theme (M19-T73: moved out of `Theme.swift`, unchanged).

extension View {
    /// A row of a form or list on `Surface`.
    func surfaceRow() -> some View {
        listRowBackground(CardRowBackground())
    }

    /// Captions, footers, hints and other secondary text.
    func secondaryText() -> some View {
        foregroundStyle(Theme.textSecondary)
    }

    /// Scores, selected marks and other accent-coloured values.
    func accentText() -> some View {
        foregroundStyle(Theme.accent)
    }

    /// A title: rounded and bold on system fonts, in `TextPrimary`.
    func themeTitle(_ style: Font.TextStyle = .largeTitle) -> some View {
        font(Theme.titleFont(style))
            .foregroundStyle(Theme.textPrimary)
    }
}

extension View {
    /// A card: a rounded `Surface` plate with a thin accent edge. For content that is not a list
    /// row (a chip, the bottom bar); a list row uses `cardRow()`.
    func themeCard(cornerRadius: CGFloat = 20) -> some View {
        background(Theme.surface, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Theme.accent.opacity(0.35), lineWidth: 1)
            }
    }

    /// A list row that is a card on the marble: `Surface`, no separator. Each card is a section
    /// of its own, so the system rounds it and keeps a gap between the cards.
    func cardRow() -> some View {
        listRowBackground(Theme.surface)
            .listRowSeparator(.hidden)
    }
}
