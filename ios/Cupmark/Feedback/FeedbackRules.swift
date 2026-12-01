import Foundation

/// What the feedback message must look like before it is sent (M4-T27, ADR 0043). The route
/// (`backend/src/api/feedback.ts`) refuses a carriage return, a tab and other control characters
/// with 400, and trims the text, so the app does the same first and the user is not told "no"
/// for what a text editor put in.
enum FeedbackRules {
    /// The contract's `maxLength` of `FeedbackRequest.message`, counted in Unicode code points
    /// (JSON Schema, and `codePointLength` on the server), not in the characters a person sees.
    static let maxCharacters = 1_000

    /// The message as it is sent:
    /// - `\r\n` and a lone `\r` become `\n`, a tab becomes a space;
    /// - characters the route refuses (other control characters, the line and paragraph
    ///   separators, the bidirectional embedding, override and isolate controls, noncharacters)
    ///   are dropped;
    /// - leading and trailing white space, newlines and U+FEFF are removed, as the server trims.
    static func prepared(_ text: String) -> String {
        var result = String.UnicodeScalarView()
        var previousWasCarriageReturn = false
        for scalar in text.unicodeScalars {
            defer { previousWasCarriageReturn = scalar == "\r" }
            switch scalar {
            case "\r":
                result.append("\n")
            case "\n":
                // The line feed of a `\r\n` pair was already written for its `\r`.
                if !previousWasCarriageReturn {
                    result.append("\n")
                }
            case "\t":
                result.append(" ")
            default:
                if !isRefused(scalar) {
                    result.append(scalar)
                }
            }
        }
        // The server's JavaScript trim() also removes U+FEFF, which `.whitespacesAndNewlines` lacks.
        var trimSet = CharacterSet.whitespacesAndNewlines
        trimSet.insert("\u{FEFF}")
        return String(result).trimmingCharacters(in: trimSet)
    }

    /// The number of code points of the message as it is sent (`prepared`).
    static func count(of text: String) -> Int {
        prepared(text).unicodeScalars.count
    }

    /// How many code points are over the limit; 0 within it. A longer text is never cut.
    static func overLimit(_ text: String) -> Int {
        max(0, count(of: text) - maxCharacters)
    }

    /// Whether a message may be sent: not empty after `prepared`, and within the limit.
    static func canSend(_ text: String) -> Bool {
        let length = count(of: text)
        return length >= 1 && length <= maxCharacters
    }

    /// The app version for `app_version` (pattern `^[0-9]{1,3}(\.[0-9]{1,3}){0,2}$`): the bundle's
    /// marketing version when it has that form, else "0", so the request is never refused for it.
    static func appVersion(_ bundleVersion: String?) -> API.AppVersion {
        guard let bundleVersion else {
            return "0"
        }
        let parts = bundleVersion.split(separator: ".", omittingEmptySubsequences: false)
        let valid = (1...3).contains(parts.count) && parts.allSatisfy { part in
            (1...3).contains(part.utf8.count) && part.utf8.allSatisfy { $0 >= 0x30 && $0 <= 0x39 }
        }
        return valid ? bundleVersion : "0"
    }

    /// The wait to show for a `Retry-After` of `seconds`, rounded up to whole minutes below an
    /// hour and to whole hours from an hour, so "about 5 hours" is never shorter than the truth.
    static func retryWait(seconds: Int) -> Duration {
        let positive = max(1, seconds)
        let unit = positive >= 3_600 ? 3_600 : 60
        return .seconds(((positive + unit - 1) / unit) * unit)
    }

    private static func isRefused(_ scalar: Unicode.Scalar) -> Bool {
        let value = scalar.value
        if scalar.properties.generalCategory == .control {
            return true
        }
        switch value {
        case 0x2028, 0x2029, 0x202A...0x202E, 0x2066...0x2069, 0xFDD0...0xFDEF:
            return true
        default:
            // U+FFFE and U+FFFF of every plane.
            return value & 0xFFFE == 0xFFFE
        }
    }
}
