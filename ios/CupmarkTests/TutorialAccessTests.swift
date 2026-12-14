import XCTest
@testable import Cupmark

/// The first tutorial is free, the rest are paid (M12-T29, ADR 0083 point d, ADR 0084 point 3). The test pins which methods
/// are free: the basic method brewed most often; a tie goes to the vocabulary's order; a new person gets the basic method
/// the first basic method in the vocabulary's order, which never follows the picker; an advanced method is never the free one; a subscriber and the trial open everything.
final class TutorialAccessTests: XCTestCase {
    private var basics: [Vocabulary.Method] { Vocabulary.Method.byOrder.filter { !$0.isAdvanced } }
    private var advanced: [Vocabulary.Method] { Vocabulary.Method.advancedByOrder }

    func testTheVocabularyHasBasicAndAdvancedMethods() {
        XCTAssertGreaterThanOrEqual(basics.count, 2, "the tests need two basic methods")
        XCTAssertFalse(advanced.isEmpty, "the tests need an advanced method")
    }

    func testTheBasicMethodBrewedMostOftenIsFree() throws {
        let first = try XCTUnwrap(basics.first)
        let second = try XCTUnwrap(basics.dropFirst().first)
        let ids = [first.rawValue, second.rawValue, second.rawValue]
        XCTAssertEqual(TutorialAccess.freeMethod(brewMethodIDs: ids), second)
    }

    func testATieGoesToTheMethodFirstInTheVocabularysOrder() throws {
        let first = try XCTUnwrap(basics.first)
        let second = try XCTUnwrap(basics.dropFirst().first)
        XCTAssertEqual(TutorialAccess.freeMethod(brewMethodIDs: [second.rawValue, first.rawValue]), first)
        XCTAssertEqual(TutorialAccess.freeMethod(brewMethodIDs: [first.rawValue, second.rawValue]), first)
    }

    func testAdvancedBrewsDoNotCountAndUnknownIdsAreIgnored() throws {
        let basic = try XCTUnwrap(basics.last)
        let advancedMethod = try XCTUnwrap(advanced.first)
        let ids = [advancedMethod.rawValue, advancedMethod.rawValue, advancedMethod.rawValue, "not_a_method", basic.rawValue]
        XCTAssertEqual(TutorialAccess.freeMethod(brewMethodIDs: ids), basic)
    }

    func testANewPersonGetsTheFirstBasicMethodWhateverIsChosen() throws {
        let first = try XCTUnwrap(basics.first)
        XCTAssertEqual(TutorialAccess.fallback, first)
        XCTAssertEqual(TutorialAccess.freeMethod(brewMethodIDs: []), first)
        // Advanced brews alone leave the fallback, and nothing the form picks can move it (freeMethod takes no choice).
        let advancedMethod = try XCTUnwrap(advanced.first)
        XCTAssertEqual(TutorialAccess.freeMethod(brewMethodIDs: [advancedMethod.rawValue, "not_a_method"]), first)
        for method in basics.dropFirst() {
            XCTAssertFalse(TutorialAccess.opens(method, freeMethod: TutorialAccess.freeMethod(brewMethodIDs: []), entitlement: .free), "\(method.rawValue) opened for a new free person")
        }
        XCTAssertFalse(TutorialAccess.isBasic(advancedMethod), "an advanced method is never the free one")
    }

    func testAFreePersonOpensOnlyTheFreeTutorial() throws {
        let free = try XCTUnwrap(basics.first)
        for method in Vocabulary.Method.allCases {
            let opens = TutorialAccess.opens(method, freeMethod: free, entitlement: .free)
            XCTAssertEqual(opens, method == free, "\(method.rawValue)")
            XCTAssertEqual(TutorialAccess.isLocked(method, freeMethod: free, entitlement: .free), method != free)
        }
        // Expired is free again; an entitlement not read yet never counts as paid.
        let expired = Entitlement(state: .expired, trialEndsOn: nil)
        let other = try XCTUnwrap(basics.last)
        XCTAssertFalse(TutorialAccess.opens(other, freeMethod: free, entitlement: expired))
        XCTAssertFalse(TutorialAccess.opens(other, freeMethod: free, entitlement: nil))
        XCTAssertTrue(TutorialAccess.opens(free, freeMethod: free, entitlement: nil))
    }

    func testSubscribersAndTheTrialOpenEveryTutorial() {
        for state in [API.EntitlementState.trial, .subscribed] {
            let entitlement = Entitlement(state: state, trialEndsOn: nil)
            for method in Vocabulary.Method.allCases {
                XCTAssertTrue(TutorialAccess.opens(method, freeMethod: nil, entitlement: entitlement), "\(state) \(method.rawValue)")
            }
        }
    }
}
