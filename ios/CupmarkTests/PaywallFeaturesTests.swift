import XCTest
@testable import Cupmark

/// The paywall and the trial banner lead with the personal features (M12-T19, ADR 0083 point b).
final class PaywallFeaturesTests: XCTestCase {
    func testTheOrderIsFixedWithThePersonalFeaturesFirst() {
        XCTAssertEqual(
            PaywallFeatureList.order,
            [.dialIn, .coach, .beansLikeYours, .coffeeYear, .freshnessReminders, .privateNotes, .communityAverages, .rankings, .curatedLists]
        )
    }

    func testNoCommunityFeatureComesBeforeAPersonalOne() {
        let groups = PaywallFeatureList.order.map(\.group)
        let firstCommunity = groups.firstIndex(of: .community)
        let lastPersonal = groups.lastIndex(of: .personal)
        XCTAssertNotNil(firstCommunity)
        XCTAssertNotNil(lastPersonal)
        XCTAssertLessThan(lastPersonal ?? 0, firstCommunity ?? 0)
    }

    func testOnlyFeaturesTheAppHasAreShownAndEachHasAName() {
        let shown = PaywallFeatureList.shown(coachIsAvailable: false)
        XCTAssertEqual(shown.first, .dialIn, "the dial-in help leads")
        XCTAssertTrue(shown.contains(.communityAverages))
        for feature in shown {
            XCTAssertTrue(feature.isAvailable(coachIsAvailable: false))
            XCTAssertNotNil(feature.name, "\(feature) is shown without a name")
        }
        for feature in PaywallFeature.allCases where !feature.isAvailable(coachIsAvailable: true) {
            XCTAssertNil(feature.name, "\(feature) is not built yet, so it must not be named")
            XCTAssertFalse(shown.contains(feature))
        }
    }

    func testTheSentenceNamesThePersonalFeaturesBeforeTheCommunityOnes() throws {
        let sentence = PaywallFeatureList.sentence(locale: Locale(identifier: "en"))
        let personal = try XCTUnwrap(PaywallFeature.dialIn.sentenceName)
        let community = try XCTUnwrap(PaywallFeature.communityAverages.sentenceName)
        let personalRange = try XCTUnwrap(sentence.range(of: personal))
        let communityRange = try XCTUnwrap(sentence.range(of: community))
        XCTAssertLessThan(personalRange.lowerBound, communityRange.lowerBound)
    }

    func testTheSentenceNamesAreLowerCaseInEnglishAndGermanNounsKeepTheirCapital() throws {
        let english = PaywallFeatureList.sentence(locale: Locale(identifier: "en"))
        XCTAssertTrue(english.hasPrefix(try XCTUnwrap(PaywallFeature.dialIn.sentenceName)))
        for feature in PaywallFeatureList.shown() {
            let name = try XCTUnwrap(feature.sentenceName)
            XCTAssertNotNil(feature.name, "\(feature)")
            XCTAssertFalse(name.isEmpty)
        }
        let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: "de", ofType: "lproj"))
        let de = try XCTUnwrap(Bundle(path: path))
        XCTAssertEqual(de.localizedString(forKey: "paywall.feature.private_notes.sentence", value: nil, table: nil), "private Notizen")
        let en = try XCTUnwrap(Bundle(path: try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: "en", ofType: "lproj"))))
        XCTAssertEqual(en.localizedString(forKey: "paywall.feature.dial_in.sentence", value: nil, table: nil), "dial-in help")
    }

    func testTheGroupsAreListedSeparately() {
        XCTAssertTrue(PaywallFeatureList.shown(in: .personal).allSatisfy { $0.group == .personal })
        XCTAssertTrue(PaywallFeatureList.shown(in: .community).allSatisfy { $0.group == .community })
        XCTAssertEqual(PaywallFeatureList.shown(in: .editorial), [.curatedLists], "the older lists are named (ADR 0083 point c)")
        XCTAssertEqual(
            PaywallFeatureList.shown(in: .personal) + PaywallFeatureList.shown(in: .community) + PaywallFeatureList.shown(in: .editorial),
            PaywallFeatureList.shown()
        )
    }

    func testLocalOnlyModeDoesNotPromiseTheEditorialLists() throws {
        XCTAssertEqual(PaywallFeatureList.shown(in: .editorial, localOnly: true), [])
        XCTAssertEqual(PaywallFeatureList.shown(localOnly: true), PaywallFeatureList.shown().filter { $0 != .curatedLists }, "nothing else changes")
        let name = try XCTUnwrap(PaywallFeature.curatedLists.sentenceName)
        let locale = Locale(identifier: "en")
        XCTAssertFalse(PaywallFeatureList.sentence(locale: locale, localOnly: true).contains(name))
        XCTAssertTrue(PaywallFeatureList.sentence(locale: locale).contains(name))
    }

    func testEveryFeatureNameHasEnglishAndGermanText() throws {
        for language in ["en", "de"] {
            let path = try XCTUnwrap(Bundle(for: AppBundleToken.self).path(forResource: language, ofType: "lproj"))
            let bundle = try XCTUnwrap(Bundle(path: path))
            for key in ["paywall.feature.dial_in", "paywall.feature.private_notes", "paywall.feature.community_averages", "paywall.feature.rankings", "paywall.features.personal", "paywall.features.community", "paywall.features.editorial", "paywall.feature.curated_lists", "paywall.feature.curated_lists.sentence", "trial_banner.included %@"] {
                XCTAssertNotEqual(bundle.localizedString(forKey: key, value: key, table: nil), key, "\(key) has no \(language) text")
            }
        }
    }
}
