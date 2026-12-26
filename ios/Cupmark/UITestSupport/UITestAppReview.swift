#if DEBUG
import SwiftUI

/// The "Rate Mokiva" row of Settings (M4-T58) in UI-test launches. Without `-CupmarkUITestAppStoreID` the Settings
/// launch has no App Store id, whatever the build settings say, and the row is not shown. With it, a stand-in id gives the row, and
/// `UITestOpenedURL` takes the place of the system opener: nothing leaves the app, and the address that would have been
/// opened shows as a line of text a test can read.
enum UITestAppReview {
    static let argument = "-CupmarkUITestAppStoreID"
    /// A stand-in id; a UI test never opens the page.
    static let appStoreID = "1234567890"

    static func url(arguments: [String] = ProcessInfo.processInfo.arguments) -> URL? {
        arguments.contains(argument) ? AppStoreReviewLink.url(appStoreID: appStoreID) : nil
    }
}

/// A fake opener: shows the address of the last `openURL` call as text with the identifier `ui-test-opened-url`.
struct UITestOpenedURL<Content: View>: View {
    @State private var opened: String?
    private let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .environment(\.openURL, OpenURLAction { url in
                opened = url.absoluteString
                return .handled
            })
            .overlay(alignment: .bottom) {
                if let opened {
                    Text(verbatim: opened)
                        .font(.caption2)
                        .padding(4)
                        .background(.black)
                        .foregroundStyle(.white)
                        .accessibilityLabel(Text(verbatim: opened))
                        .accessibilityIdentifier("ui-test-opened-url")
                        .allowsHitTesting(false)
                }
            }
    }
}
#endif
