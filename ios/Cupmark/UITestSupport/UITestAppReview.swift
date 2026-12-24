#if DEBUG
import SwiftUI

/// The "Rate Mokiva" row of Settings (M4-T58) in UI-test launches. Without `-CupmarkUITestAppStoreID` the app has no
/// App Store id, as in the build settings today, and the row is not shown. With it, a stand-in id gives the row, and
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

/// The line after a move goes by itself after 10 seconds, which a UI test on a busy machine can miss. With
/// `-CupmarkUITestLongToast` it stays long enough to be checked and tapped.
enum UITestMoveToast {
    static let argument = "-CupmarkUITestLongToast"

    static func visibleFor(arguments: [String] = ProcessInfo.processInfo.arguments) -> Duration? {
        arguments.contains(argument) ? .seconds(180) : nil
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
