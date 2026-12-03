import SwiftUI
import UIKit

/// The three type sizes of the bag screen and the confirm screen (M2-T118, M2-T121, owner): the name of the product is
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
    static var text: Font { .system(textStyle) }
}
