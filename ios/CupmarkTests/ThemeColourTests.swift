import XCTest
@testable import Cupmark

/// The coffee look (M2-T41, ADR 0032): the colour sets are read from the asset catalogue JSON
/// in the source tree (`#filePath`, so no bundle is needed) and every text and tint pairing the
/// ADR lists is checked at 4.5:1 or better in both appearances. The same check runs on Linux in
/// `scripts/ios-colours.test.mjs`.
final class ThemeColourTests: XCTestCase {
    struct RGB: Equatable {
        let red: Double
        let green: Double
        let blue: Double

        /// WCAG 2.x relative luminance.
        var luminance: Double {
            func linear(_ value: Double) -> Double {
                value <= 0.03928 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
        }

        var hex: String {
            [red, green, blue].map { String(format: "%02X", Int(($0 * 255).rounded())) }.joined()
        }
    }

    enum Appearance: String, CaseIterable {
        case light
        case dark
    }

    struct ColourSet: Decodable {
        struct Entry: Decodable {
            struct Appearance: Decodable {
                let appearance: String
                let value: String
            }

            struct Colour: Decodable {
                struct Components: Decodable {
                    let red: String
                    let green: String
                    let blue: String
                    let alpha: String
                }

                let colorSpace: String
                let components: Components

                enum CodingKeys: String, CodingKey {
                    case colorSpace = "color-space"
                    case components
                }
            }

            let appearances: [Appearance]?
            let color: Colour
        }

        let colors: [Entry]
    }

    static let names = ["AccentColor", "OnAccent", "FormBackground", "ListBackground", "Surface", "TextPrimary", "TextSecondary", "SwipeAction", "SwipeActionSecondary", "SwipeActionDestructive", "ErrorText", "AverageMarker", "Cream", "Espresso"]

    /// Every pairing of ADR 0032, point 2: foreground, background.
    static let pairings: [(foreground: String, background: String)] = [
        ("AccentColor", "FormBackground"),
        ("AccentColor", "ListBackground"),
        ("AccentColor", "Surface"),
        ("TextPrimary", "FormBackground"),
        ("TextPrimary", "ListBackground"),
        ("TextPrimary", "Surface"),
        ("TextSecondary", "FormBackground"),
        ("TextSecondary", "ListBackground"),
        ("TextSecondary", "Surface"),
        ("OnAccent", "AccentColor"),
        // The system draws a swipe action's label in white.
        ("White", "SwipeAction"),
        ("White", "SwipeActionSecondary"),
        ("White", "SwipeActionDestructive"),
        ("ErrorText", "FormBackground"),
        ("ErrorText", "ListBackground"),
        ("ErrorText", "Surface"),
        // The average marker of the rating sliders (M2-T48).
        ("AverageMarker", "FormBackground"),
        ("AverageMarker", "ListBackground"),
        ("AverageMarker", "Surface"),
        // The title screen's bar and plates (M2-T59): cream text on dark espresso.
        ("Cream", "Espresso")
    ]

    static let minimumContrast = 4.5

    private static var assetsURL: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Cupmark")
            .appendingPathComponent("Assets.xcassets")
    }

    /// The light and dark values of one colour set.
    static func load(_ name: String) throws -> [Appearance: RGB] {
        let url = assetsURL.appendingPathComponent("\(name).colorset").appendingPathComponent("Contents.json")
        let set = try JSONDecoder().decode(ColourSet.self, from: Data(contentsOf: url))
        var result: [Appearance: RGB] = [:]
        for entry in set.colors {
            let isDark = entry.appearances?.contains { $0.appearance == "luminosity" && $0.value == "dark" } ?? false
            let appearance: Appearance = isDark ? .dark : .light
            XCTAssertEqual(entry.color.colorSpace, "srgb", "\(name) \(appearance)")
            XCTAssertEqual(Double(entry.color.components.alpha), 1, "\(name) \(appearance) is opaque")
            guard let red = Double(entry.color.components.red),
                  let green = Double(entry.color.components.green),
                  let blue = Double(entry.color.components.blue) else {
                throw ColourError.notANumber(name)
            }
            result[appearance] = RGB(red: red, green: green, blue: blue)
        }
        return result
    }

    enum ColourError: Error {
        case notANumber(String)
    }

    static func contrast(_ first: RGB, _ second: RGB) -> Double {
        let high = max(first.luminance, second.luminance)
        let low = min(first.luminance, second.luminance)
        return (high + 0.05) / (low + 0.05)
    }

    static func loadAll() throws -> [String: [Appearance: RGB]] {
        var sets: [String: [Appearance: RGB]] = [:]
        for name in names {
            sets[name] = try load(name)
        }
        sets["White"] = [.light: RGB(red: 1, green: 1, blue: 1), .dark: RGB(red: 1, green: 1, blue: 1)]
        return sets
    }

    /// Pairings below the minimum, as readable lines. Public to the tests so a failing value can
    /// be shown to be caught.
    static func failures(in sets: [String: [Appearance: RGB]]) -> [String] {
        var failures: [String] = []
        for pairing in pairings {
            for appearance in Appearance.allCases {
                guard let foreground = sets[pairing.foreground]?[appearance],
                      let background = sets[pairing.background]?[appearance] else {
                    failures.append("\(pairing.foreground) or \(pairing.background) has no \(appearance) value")
                    continue
                }
                let ratio = contrast(foreground, background)
                if ratio < minimumContrast {
                    failures.append("\(pairing.foreground) on \(pairing.background) (\(appearance)) is \(ratio):1")
                }
            }
        }
        return failures
    }

    func testEverySetHasALightAndADarkValue() throws {
        let sets = try Self.loadAll()
        for name in Self.names {
            XCTAssertEqual(Set(sets[name]?.keys.map(\.rawValue) ?? []), ["light", "dark"], name)
        }
    }

    func testValuesAreTheOnesOfADR0032() throws {
        let sets = try Self.loadAll()
        let expected: [String: (light: String, dark: String)] = [
            "AccentColor": ("6B4428", "E0B27E"),
            "OnAccent": ("FFFBF4", "1B120D"),
            "FormBackground": ("F4EBDD", "1B120D"),
            "ListBackground": ("F7F0E6", "1E1510"),
            "Surface": ("FFFBF4", "2A1E17"),
            "TextPrimary": ("2B1D14", "F3E9DC"),
            "TextSecondary": ("5E4B3C", "BFAE9C"),
            "SwipeAction": ("6B4428", "8A5A36"),
            "SwipeActionSecondary": ("5E4B3C", "6B5645"),
            "SwipeActionDestructive": ("B3261E", "B3382E"),
            "ErrorText": ("A3261A", "FF9B8F"),
            "AverageMarker": ("005C66", "5FD0C8"),
            // The title screen (M2-T59): the same in both appearances.
            "Cream": ("F3E3C8", "F3E3C8"),
            "Espresso": ("2A1810", "2A1810")
        ]
        for (name, values) in expected {
            XCTAssertEqual(sets[name]?[.light]?.hex, values.light, "\(name) light")
            XCTAssertEqual(sets[name]?[.dark]?.hex, values.dark, "\(name) dark")
        }
    }

    func testEveryPairingPassesAtFourPointFiveToOneInBothAppearances() throws {
        let sets = try Self.loadAll()
        XCTAssertEqual(Self.failures(in: sets), [])
    }

    func testAChangedValueThatFailsIsCaught() throws {
        var sets = try Self.loadAll()
        // Secondary text turned into a pale tan on cream, and an accent as dark as its background.
        sets["TextSecondary"]?[.light] = RGB(red: 0.75, green: 0.70, blue: 0.65)
        let formBackgroundDark = sets["FormBackground"]?[.dark]
        sets["AccentColor"]?[.dark] = formBackgroundDark
        let failures = Self.failures(in: sets)
        XCTAssertTrue(failures.contains { $0.hasPrefix("TextSecondary on FormBackground (light)") }, "\(failures)")
        XCTAssertTrue(failures.contains { $0.hasPrefix("AccentColor on FormBackground (dark)") }, "\(failures)")
        XCTAssertTrue(failures.contains { $0.hasPrefix("OnAccent on AccentColor (dark)") }, "\(failures)")
    }

    func testBlackOnWhiteIsTwentyOneToOne() {
        let ratio = Self.contrast(RGB(red: 0, green: 0, blue: 0), RGB(red: 1, green: 1, blue: 1))
        XCTAssertEqual(ratio, 21, accuracy: 0.001)
    }

    /// The title screen art (M2-T59): text sits on pictures, so it is checked on the most extreme pixel
    /// of each (measured over the committed files by `scripts/art/measure.py`, the same numbers as
    /// `scripts/check-ios-colours.mjs`, one step on the conservative side), with the opacity `Theme`
    /// really uses.
    func testTextOnThePlatesThePillsAndTheBagLabelsPassesOnTheExtremePixels() throws {
        let sets = try Self.loadAll()
        func pixel(_ red: Double, _ green: Double, _ blue: Double) -> RGB {
            RGB(red: red / 255, green: green / 255, blue: blue / 255)
        }
        func mix(_ top: RGB, _ bottom: RGB, _ opacity: Double) -> RGB {
            RGB(
                red: top.red * opacity + bottom.red * (1 - opacity),
                green: top.green * opacity + bottom.green * (1 - opacity),
                blue: top.blue * opacity + bottom.blue * (1 - opacity)
            )
        }
        let marble = [pixel(29, 7, 0), pixel(210, 142, 90)]
        let darkPill = [pixel(48, 26, 16), pixel(68, 41, 28)]
        // The amber pill after `scripts/art/flatten_amber.py`: every opaque pixel.
        let amberPill = [pixel(201, 124, 45), pixel(252, 212, 99)]
        let bagLabel = [pixel(213, 196, 153), pixel(244, 231, 199)]
        for appearance in Appearance.allCases {
            guard let cream = sets["Cream"]?[appearance], let espresso = sets["Espresso"]?[appearance] else {
                return XCTFail("a colour set has no \(appearance) value")
            }
            for image in marble {
                XCTAssertGreaterThanOrEqual(Self.contrast(cream, mix(espresso, image, Theme.marblePlateOpacity)), Self.minimumContrast, "cream on the marble plate, also the section notes and index (M2-T79) (\(appearance))")
            }
            for image in darkPill {
                XCTAssertGreaterThanOrEqual(Self.contrast(cream, image), Self.minimumContrast, "cream on the dark pill (\(appearance))")
            }
            for image in amberPill {
                XCTAssertGreaterThanOrEqual(Self.contrast(espresso, image), Self.minimumContrast, "espresso on the amber pill (\(appearance))")
            }
            for image in bagLabel {
                XCTAssertGreaterThanOrEqual(Self.contrast(espresso, image), Self.minimumContrast, "espresso on a bag label (\(appearance))")
            }
        }
        XCTAssertEqual(Theme.marblePlateOpacity, 0.75, "the opacity the numbers above were checked with")
    }

    /// The header of a form or list section (`ThemeFormHeader`, M2-T56a): the espresso plate over the plain
    /// backgrounds (form, list, card), with the opacity `Theme` really uses and opaque.
    func testCreamOnTheHeaderPlateOverThePlainBackgroundsPasses() throws {
        let sets = try Self.loadAll()
        for appearance in Appearance.allCases {
            guard let cream = sets["Cream"]?[appearance], let espresso = sets["Espresso"]?[appearance] else {
                return XCTFail("a colour set has no \(appearance) value")
            }
            for name in ["FormBackground", "ListBackground", "Surface"] {
                guard let background = sets[name]?[appearance] else {
                    return XCTFail("\(name) has no \(appearance) value")
                }
                let opacity = Theme.marblePlateOpacity
                let plate = RGB(
                    red: espresso.red * opacity + background.red * (1 - opacity),
                    green: espresso.green * opacity + background.green * (1 - opacity),
                    blue: espresso.blue * opacity + background.blue * (1 - opacity)
                )
                XCTAssertGreaterThanOrEqual(Self.contrast(cream, plate), Self.minimumContrast, "cream on the header plate over \(name) (\(appearance))")
            }
        }
    }

    /// The amber bean glyph in the brew form's section headers (`ThemeBeanFormHeader`, M2-T56b) is drawn on a
    /// disc of opaque `Espresso`; the glyph is one flat colour (232, 148, 42).
    func testTheAmberBeanGlyphOnItsEspressoDiscPasses() throws {
        let sets = try Self.loadAll()
        let bean = RGB(red: 232.0 / 255, green: 148.0 / 255, blue: 42.0 / 255)
        for appearance in Appearance.allCases {
            let espresso = try XCTUnwrap(sets["Espresso"]?[appearance])
            XCTAssertGreaterThanOrEqual(Self.contrast(bean, espresso), Self.minimumContrast, "amber bean glyph on its disc (\(appearance))")
        }
    }

    /// The statistics glyph in the Statistics screen's header (`ThemeBeanFormHeader`, M2-T79b) is one flat
    /// amber (232, 148, 42) on the same opaque `Espresso` disc as the bean.
    func testTheAmberStatisticsGlyphOnItsEspressoDiscPasses() throws {
        let sets = try Self.loadAll()
        let glyph = RGB(red: 232.0 / 255, green: 148.0 / 255, blue: 42.0 / 255)
        for appearance in Appearance.allCases {
            let espresso = try XCTUnwrap(sets["Espresso"]?[appearance])
            XCTAssertGreaterThanOrEqual(Self.contrast(glyph, espresso), Self.minimumContrast, "amber statistics glyph on its disc (\(appearance))")
        }
    }

    /// The function icons (M2-T80, `ThemeGlyph` and the pill icons) are templates drawn in the colour of their control, at
    /// least 4.5:1 in both appearances: cream on the dark pill and espresso on the amber pill at their worst pixels, and the
    /// accent, the secondary text and the error text colour on the opaque `Surface`, the error colour also on the form background.
    func testTheFunctionIconsOnTheirPlatesPass() throws {
        let sets = try Self.loadAll()
        func pixel(_ red: Double, _ green: Double, _ blue: Double) -> RGB {
            RGB(red: red / 255, green: green / 255, blue: blue / 255)
        }
        let darkPill = [pixel(48, 26, 16), pixel(68, 41, 28)]
        let amberPill = [pixel(201, 124, 45), pixel(252, 212, 99)]
        for appearance in Appearance.allCases {
            let cream = try XCTUnwrap(sets["Cream"]?[appearance])
            let espresso = try XCTUnwrap(sets["Espresso"]?[appearance])
            let accent = try XCTUnwrap(sets["AccentColor"]?[appearance])
            let secondary = try XCTUnwrap(sets["TextSecondary"]?[appearance])
            let error = try XCTUnwrap(sets["ErrorText"]?[appearance])
            let surface = try XCTUnwrap(sets["Surface"]?[appearance])
            let form = try XCTUnwrap(sets["FormBackground"]?[appearance])
            for image in darkPill {
                XCTAssertGreaterThanOrEqual(Self.contrast(cream, image), Self.minimumContrast, "cream function icon on the dark pill (\(appearance))")
            }
            for image in amberPill {
                XCTAssertGreaterThanOrEqual(Self.contrast(espresso, image), Self.minimumContrast, "espresso function icon on the amber pill (\(appearance))")
            }
            XCTAssertGreaterThanOrEqual(Self.contrast(accent, surface), Self.minimumContrast, "accent function icon on Surface (\(appearance))")
            XCTAssertGreaterThanOrEqual(Self.contrast(secondary, surface), Self.minimumContrast, "secondary function icon on Surface (\(appearance))")
            XCTAssertGreaterThanOrEqual(Self.contrast(error, surface), Self.minimumContrast, "error function icon on Surface (\(appearance))")
            XCTAssertGreaterThanOrEqual(Self.contrast(error, form), Self.minimumContrast, "error function icon on the form background (\(appearance))")
        }
    }

    /// Documented exception (M2-T80): the delete icons keep the system red (`#FF3B30` light, `#FF453A` dark) on `Surface`, like the
    /// words of the destructive buttons. Not a 4.5:1 pairing: a 3:1 lower bound for non-text graphics; the real numbers are about
    /// 3.44:1 light and 4.75:1 dark, asserted so a change of the colour shows.
    func testTheSystemRedDeleteIconsMeetTheNonTextLowerBound() throws {
        let sets = try Self.loadAll()
        let red: [Appearance: RGB] = [
            .light: RGB(red: 255.0 / 255, green: 59.0 / 255, blue: 48.0 / 255),
            .dark: RGB(red: 255.0 / 255, green: 69.0 / 255, blue: 58.0 / 255)
        ]
        for appearance in Appearance.allCases {
            let surface = try XCTUnwrap(sets["Surface"]?[appearance])
            let ratio = Self.contrast(try XCTUnwrap(red[appearance]), surface)
            XCTAssertGreaterThanOrEqual(ratio, 3.0, "system red delete icon on Surface (\(appearance))")
        }
    }

    /// The header badges (`ThemeBeanBadge`, M2-T79b and M2-T79c) sit on an opaque `Espresso` plate: the cream gear,
    /// cup shot and brew pictures, and the amber bean. The cream gallery glyph is on the opaque `Espresso` disc of
    /// `ThemeBeanFormHeader`. The cream ones also pass on the translucent marble plate at both extreme marble
    /// pixels, the stricter pairing that is no longer drawn (kept as a lower bound).
    func testTheBadgesOnTheirOpaqueEspressoPlatePass() throws {
        let sets = try Self.loadAll()
        let marble = [RGB(red: 29.0 / 255, green: 7.0 / 255, blue: 0), RGB(red: 210.0 / 255, green: 142.0 / 255, blue: 90.0 / 255)]
        let amber = RGB(red: 232.0 / 255, green: 148.0 / 255, blue: 42.0 / 255)
        for appearance in Appearance.allCases {
            let cream = try XCTUnwrap(sets["Cream"]?[appearance])
            let espresso = try XCTUnwrap(sets["Espresso"]?[appearance])
            XCTAssertGreaterThanOrEqual(Self.contrast(amber, espresso), Self.minimumContrast, "amber bean badge on its opaque plate (\(appearance))")
            XCTAssertGreaterThanOrEqual(Self.contrast(cream, espresso), Self.minimumContrast, "cream badge and gallery glyph on espresso (\(appearance))")
            let opacity = Theme.marblePlateOpacity
            for pixel in marble {
                let plate = RGB(
                    red: espresso.red * opacity + pixel.red * (1 - opacity),
                    green: espresso.green * opacity + pixel.green * (1 - opacity),
                    blue: espresso.blue * opacity + pixel.blue * (1 - opacity)
                )
                XCTAssertGreaterThanOrEqual(Self.contrast(cream, plate), Self.minimumContrast, "cream badge, lower bound on the translucent plate (\(appearance))")
            }
        }
    }

    /// The default bag's star (`HomeCarouselView`, M2-T78) is cream on the marble plate over the bag art:
    /// the lightest pixel of the bag pictures (the cream bag's) and the lightest marble pixel, where the
    /// picture is transparent, are the worst cases (`scripts/check-ios-colours.mjs`, `bagArt`).
    func testTheDefaultBagStarOnItsMarblePlatePasses() throws {
        let sets = try Self.loadAll()
        let backgrounds = [RGB(red: 251.0 / 255, green: 244.0 / 255, blue: 218.0 / 255), RGB(red: 210.0 / 255, green: 142.0 / 255, blue: 90.0 / 255)]
        for appearance in Appearance.allCases {
            let cream = try XCTUnwrap(sets["Cream"]?[appearance])
            let espresso = try XCTUnwrap(sets["Espresso"]?[appearance])
            let opacity = Theme.marblePlateOpacity
            for pixel in backgrounds {
                let plate = RGB(
                    red: espresso.red * opacity + pixel.red * (1 - opacity),
                    green: espresso.green * opacity + pixel.green * (1 - opacity),
                    blue: espresso.blue * opacity + pixel.blue * (1 - opacity)
                )
                XCTAssertGreaterThanOrEqual(Self.contrast(cream, plate), Self.minimumContrast, "default bag star on its plate (\(appearance))")
            }
        }
    }

    /// The unflattened amber pill (darkest edge pixel [166, 68, 3], measured before M2-T59) failed:
    /// the check is able to see it.
    func testTheUnflattenedAmberPillWouldHaveFailed() throws {
        let sets = try Self.loadAll()
        let espresso = try XCTUnwrap(sets["Espresso"]?[.light])
        let before = RGB(red: 166.0 / 255, green: 68.0 / 255, blue: 3.0 / 255)
        XCTAssertLessThan(Self.contrast(espresso, before), Self.minimumContrast)
    }
}
