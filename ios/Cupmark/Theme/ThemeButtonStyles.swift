import SwiftUI

// The theme's button styles (M19-T73: moved out of `Theme.swift`, unchanged).

/// A filled button in the accent colour with `OnAccent` text and icons. The system's
/// `.borderedProminent` always writes white, which on the caramel accent of dark mode is about
/// 2:1; `OnAccent` is the colour ADR 0032 checked at 8.2:1 (light) and 9.5:1 (dark). For a
/// destructive action keep `.borderedProminent` with `role: .destructive`.
struct ProminentButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.controlSize) private var controlSize

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return configuration.label
            .labelStyle(.titleAndIcon)
            .font(.body.weight(.semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(Theme.onAccent)
            .padding(.horizontal, 16)
            .padding(.vertical, controlSize == .large ? 14 : 10)
            .frame(minHeight: controlSize == .large ? 50 : 44)
            .background(Theme.accent, in: shape)
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.7 : (isEnabled ? 1 : 0.5))
    }
}

extension ButtonStyle where Self == ProminentButtonStyle {
    /// `.buttonStyle(.prominent)`.
    static var prominent: ProminentButtonStyle { ProminentButtonStyle() }
}

/// A small capsule button for the secondary actions of a list row ("Learn more", "Add to shelf" on a roaster page's coffee
/// row). It is only as wide as its label and the capsule is about 28 pt high, which is all the height it takes in the
/// layout. Its hit area is 44 pt high: 9 pt of padding above and below inside the content shape, taken back from the
/// layout with the same negative padding, so the touch area reaches past the capsule but, with the 8 pt between two
/// buttons, never into the other one. `filled` is the accent capsule, otherwise an outline in the accent colour.
struct CompactActionButtonStyle: ButtonStyle {
    var filled = false
    /// Hit area above and below the capsule: 28 + 2 x 9 = 46 pt, at least 44.
    static let hitInset: CGFloat = 9
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.footnote.weight(.semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(filled ? Theme.onAccent : Theme.accent)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background {
                if filled {
                    Capsule().fill(Theme.accent)
                } else {
                    Capsule().strokeBorder(Theme.accent, lineWidth: 1)
                }
            }
            .padding(.vertical, CompactActionButtonStyle.hitInset)
            .contentShape(Rectangle())
            .padding(.vertical, -CompactActionButtonStyle.hitInset)
            .opacity(configuration.isPressed ? 0.7 : (isEnabled ? 1 : 0.5))
    }
}

extension ButtonStyle where Self == CompactActionButtonStyle {
    /// `.buttonStyle(.compactAction)`: the outlined small capsule.
    static var compactAction: CompactActionButtonStyle { CompactActionButtonStyle() }
    /// `.buttonStyle(.compactActionFilled)`: the filled small capsule.
    static var compactActionFilled: CompactActionButtonStyle { CompactActionButtonStyle(filled: true) }
}
