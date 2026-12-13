import SwiftUI
import UIKit

/// The three type sizes of the bag screen and the confirm screen (M2-T118, M2-T121, owner), and since M2-T155 of the
/// rating, photo viewer, brew form, recipe, choose-a-bean and describe screens: the name of the product is
/// the largest text, the section titles are smaller (the small section-head font of the title screen, `.title3`) and
/// the text inside the sections is smaller again. All are text styles, so Dynamic Type scales the three together and
/// the order holds at every size (`BagTypeScaleTests`).
enum BagTypeScale {
    static let nameStyle: Font.TextStyle = .title
    static let sectionTitleStyle: Font.TextStyle = .title3
    static let textStyle: Font.TextStyle = .subheadline

    /// The same three styles as UIKit names them, for the test of their order.
    static let uiStyles: (name: UIFont.TextStyle, sectionTitle: UIFont.TextStyle, text: UIFont.TextStyle) = (.title1, .title3, .subheadline)

    static var name: Font { Theme.titleFont(nameStyle) }
    /// The longest bag name fits in two lines: the name shrinks to this share of its size before it would be cut (M14-T75).
    /// Dynamic Type still sets the size; the floor keeps it readable.
    static let nameLineLimit = 2
    static let nameMinimumScale: CGFloat = 0.6
    static var text: Font { .system(textStyle) }

    /// A header's title style: its own, else the screen's (`bagTypeHierarchy()`), else `.title2`.
    static func headerStyle(own: Font.TextStyle?, screen: Font.TextStyle?) -> Font.TextStyle {
        own ?? screen ?? .title2
    }
}

private struct SectionTitleStyleKey: EnvironmentKey {
    static let defaultValue: Font.TextStyle? = nil
}

extension EnvironmentValues {
    /// The title style of the section headers of a screen, nil for the headers' usual one.
    var sectionTitleStyle: Font.TextStyle? {
        get { self[SectionTitleStyleKey.self] }
        set { self[SectionTitleStyleKey.self] = newValue }
    }
}

extension View {
    /// The bag screen's type hierarchy on a form or list of another screen (M2-T155): the section titles of
    /// `ThemeFormHeader` and `ThemeBeanFormHeader` in the small style, the text in the sections smaller again.
    /// A pushed screen does not take it over; it applies it itself.
    func bagTypeHierarchy() -> some View {
        font(BagTypeScale.text)
            .environment(\.sectionTitleStyle, BagTypeScale.sectionTitleStyle)
    }
}
