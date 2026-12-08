import Foundation
import XCTest
@testable import Cupmark

/// Values for the tests of the machine wheels (M9-T4, ADR 0071). Nothing here types a method id, a
/// step id or a version number: the wheel version and the machine method are read from the
/// generated rules of every published version (`Vocabulary.fieldRulesByVersion`), and the steps
/// are cases of the type `API.BrewParameters` holds, whichever vocabulary the app bundles.
enum MachineFixtures {
    /// The first vocabulary version whose rules allow a machine wheel with some method (7).
    static func wheelVersion() throws -> Int {
        let versions = Vocabulary.fieldRulesByVersion.keys.sorted()
        return try XCTUnwrap(
            versions.first { version in Vocabulary.fieldRulesByVersion[version]?[.machineStrength]?.isEmpty == false },
            "no published vocabulary version allows a machine wheel"
        )
    }

    /// The newest version before the wheels (6): the one whose machine brews are in grams.
    static func gramVersion() throws -> Int {
        try wheelVersion() - 1
    }

    /// A method of the bundled vocabulary that takes the wheels from `wheelVersion` on and took
    /// grams before (the fully automatic machine).
    static func machineMethod() throws -> Vocabulary.Method {
        let wheels = try wheelVersion()
        let grams = try gramVersion()
        return try XCTUnwrap(
            Vocabulary.Method.allCases.first { method in
                BrewVersionRules.allows(.machineStrength, method: method, version: wheels)
                    && BrewVersionRules.allows(.doseDg, method: method, version: grams)
            },
            "the bundled vocabulary has no machine method"
        )
    }

    /// A method that is in grams in every version (the first one that allows a grinder).
    static func gramMethod() throws -> Vocabulary.Method {
        let wheels = try wheelVersion()
        return try XCTUnwrap(Vocabulary.Method.allCases.first { method in
            BrewVersionRules.allows(.doseDg, method: method, version: wheels) && method.allows(.grinder)
        })
    }

    /// A machine brew as vocabulary 7 has it: the two wheels, a brew time, milk, and no grams.
    static func wheelParameters() throws -> API.BrewParameters {
        API.BrewParameters(
            method: try machineMethod(),
            brewTimeS: 35,
            milk: try StoreFixtures.first(Vocabulary.MilkType.self),
            machineStrength: .strong,
            machineAmount: .long
        )
    }

    /// A machine brew as vocabulary 6 and earlier have it: dose, water and coarseness in numbers.
    static func gramParameters() throws -> API.BrewParameters {
        API.BrewParameters(
            method: try machineMethod(),
            doseDg: 90,
            waterG: 120,
            waterTemperature: .celsius(92),
            brewTimeS: 35,
            grindNormalised: 3,
            milk: try StoreFixtures.first(Vocabulary.MilkType.self)
        )
    }

    /// A rating on the scale of vocabulary 6 and 7 (every score 4).
    static func rating() throws -> RatingValues {
        var scores: [String: Double] = [:]
        for criterion in Vocabulary.Criterion.allCases {
            scores[criterion.rawValue] = 4
        }
        return RatingValues(scores: scores, intensities: nil, flavourNotes: nil, buyAgain: true)
    }

    /// The keys of a request's JSON body.
    static func keys(of data: Data?, at path: String? = nil) throws -> Set<String> {
        var object = try XCTUnwrap(try JSONSerialization.jsonObject(with: XCTUnwrap(data)) as? [String: Any])
        if let path {
            object = try XCTUnwrap(object[path] as? [String: Any])
        }
        return Set(object.keys)
    }

    static let wheelKeys: Set<String> = [Vocabulary.BrewField.machineStrength.rawValue, Vocabulary.BrewField.machineAmount.rawValue]
}
