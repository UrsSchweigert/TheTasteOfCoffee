import Foundation
import SwiftUI

/// The addresses of the terms and the privacy policy the paywall links to (M4-T22). They are
/// settings values (`CUPMARK_TERMS_URL`, `CUPMARK_PRIVACY_URL` in `Config/*.xcconfig`, through
/// `CupmarkTermsURL` and `CupmarkPrivacyURL` of `Config/Info.plist`); the pages themselves are the
/// owner's (M4-T29). A value that is empty, unexpanded or not a plain `https` address is nil, and
/// the paywall then shows the row without a link rather than a broken one.
struct LegalLinks: Equatable, Sendable {
    let terms: URL?
    let privacy: URL?

    static let termsKey = "CupmarkTermsURL"
    static let privacyKey = "CupmarkPrivacyURL"

    init(terms: URL?, privacy: URL?) {
        self.terms = terms
        self.privacy = privacy
    }

    init(info: [String: Any]) {
        self.init(terms: LegalLinks.url(info[LegalLinks.termsKey]), privacy: LegalLinks.url(info[LegalLinks.privacyKey]))
    }

    static func load(from bundle: Bundle = .main) -> LegalLinks {
        LegalLinks(info: bundle.infoDictionary ?? [:])
    }

    /// An `https` address with a host, without spaces; anything else is nil.
    static func url(_ value: Any?) -> URL? {
        guard let text = value as? String,
              !text.isEmpty,
              !text.hasPrefix("$("),
              !text.contains(where: { $0.isWhitespace }),
              let url = URL(string: text),
              url.scheme == "https",
              let host = url.host,
              !host.isEmpty else {
            return nil
        }
        return url
    }
}

private struct LegalLinksKey: EnvironmentKey {
    static var defaultValue: LegalLinks { LegalLinks.load() }
}

extension EnvironmentValues {
    var legalLinks: LegalLinks {
        get { self[LegalLinksKey.self] }
        set { self[LegalLinksKey.self] = newValue }
    }
}
