import Foundation
import SwiftUI

/// The flag of a country as the system draws it: two regional indicator letters made from the row's two-letter
/// `countryCode`. Needs no picture and no network; the glyphs are part of iOS. A code that is not a country of the
/// ISO list (a made-up one, or one the system may draw as two boxed letters) gets a globe instead.
enum CountryFlag {
    /// The first regional indicator scalar, for the letter "a".
    private static let firstIndicator: UInt32 = 0x1F1E6
    private static let letterA: UInt8 = 97

    /// The two scalars of the flag for a two-letter code (any case), whatever the code is; nil when it is not two ASCII letters.
    static func emoji(code: String) -> String? {
        let letters = Array(code.lowercased().utf8)
        guard letters.count == 2, letters.allSatisfy({ byte in byte >= 97 && byte <= 122 }) else {
            return nil
        }
        var text = ""
        for letter in letters {
            guard let scalar = Unicode.Scalar(firstIndicator + UInt32(letter - letterA)) else {
                return nil
            }
            text.unicodeScalars.append(scalar)
        }
        return text
    }

    /// The flag to show for `code`: its emoji when the code is a country of the ISO 3166 list, else nil.
    static func displayed(code: String, isoRegions: Set<String> = isoRegionCodes) -> String? {
        guard isoRegions.contains(code.uppercased()) else {
            return nil
        }
        return emoji(code: code)
    }

    /// The ISO 3166-1 alpha-2 codes the system knows, upper case.
    static let isoRegionCodes: Set<String> = Set(Locale.Region.isoRegions.map(\.identifier).filter { identifier in identifier.count == 2 })
}

/// The flag left of a country's name: decorative for VoiceOver (the row reads the name only), scaled with the text style,
/// one line. A neutral globe stands in for a code without a flag.
struct CountryFlagView: View {
    let code: String
    let countryID: String

    var body: some View {
        Group {
            if let flag = CountryFlag.displayed(code: code) {
                Text(verbatim: flag)
                    .font(.title3)
            } else {
                Image(systemName: "globe")
                    .font(.title3)
                    .foregroundStyle(Theme.textSecondary)
                    .accessibilityHidden(true)
            }
        }
        .lineLimit(1)
        .frame(minWidth: 30)
        .accessibilityHidden(true)
        .countryMapMarker("catalogue-country-flag-\(countryID)")
    }
}
