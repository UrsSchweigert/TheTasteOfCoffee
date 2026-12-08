import Foundation
import Observation

// Which methods the brew form's picker offers (M9-T5, ADR 0071 points 1 and 2).
//
// The vocabulary gives every method a `tier` (`basic` or `advanced`) and an `order` (the order of likelihood). The
// picker lists the basic methods, then the advanced ones the person switched on in Settings > Brewing methods (all of
// them with the master switch, or single ones), always by `order`, never by label. The tier, the order and the ids
// are the generated ones; nothing here lists a method.
//
// The choice is a setting of this phone: `UserDefaults` only, never sent, synced or exported, and it changes what
// the picker offers, nothing else. A brew, a recipe, statistics and every list that is not this picker show a method
// wherever data of it exists.

/// The tiers of the vocabulary's methods (`tier` in brew.json, from vocabulary 7 on).
enum BrewMethodTier: String, Sendable {
    case basic
    case advanced
}

extension Vocabulary.Method {
    /// Whether the method is offered only after it was switched on in Settings: its `tier` is `advanced`. Any other
    /// tier (a later vocabulary might add one) reads as basic, so a method is never hidden without a switch for it.
    var isAdvanced: Bool {
        tier == BrewMethodTier.advanced.rawValue
    }

    /// Every method by its `order`, lowest first: the basic ones, then the advanced ones.
    static var byOrder: [Vocabulary.Method] {
        allCases.sorted { first, second in first.order < second.order }
    }

    /// The advanced methods by their `order`: the rows of Settings > Brewing methods.
    static var advancedByOrder: [Vocabulary.Method] {
        byOrder.filter { method in method.isAdvanced }
    }
}

/// The rule of the picker.
enum BrewMethodChoices {
    /// The methods the picker offers, by `order`: every basic method; an advanced method when `allAdvanced` is on,
    /// when it is in `enabled`, or when it is in `always` (the method the brew or recipe being logged, repeated or
    /// shown already has, which is listed whatever the switches say).
    static func offered(
        allAdvanced: Bool,
        enabled: Set<Vocabulary.Method>,
        always: [Vocabulary.Method?] = []
    ) -> [Vocabulary.Method] {
        Vocabulary.Method.byOrder.filter { method in
            !method.isAdvanced || allAdvanced || enabled.contains(method) || always.contains(method)
        }
    }
}

/// The kept choice of Settings > Brewing methods. Per device, in `UserDefaults` (the privacy manifest declares the
/// access, `CA92.1`): one flag and a list of method ids, never anything typed, and never synced or sent.
struct BrewMethodSettings: @unchecked Sendable {
    // `UserDefaults` is thread-safe; the values are a flag and a list of ids.
    static let allAdvancedKey = "brewMethodsAllAdvanced"
    static let enabledKey = "brewMethodsEnabled"

    /// The device's setting.
    static let standard: BrewMethodSettings = {
        #if DEBUG
        // A UI-test launch has a throwaway one instead (`UITestBrewMethods`), so a test starts with the basic list
        // and the device's real choice is never read or written.
        if let settings = UITestBrewMethods.settings() {
            return settings
        }
        #endif
        return BrewMethodSettings(defaults: .standard)
    }()

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    /// "Advanced brewing techniques": every advanced method is offered. Off until the person turns it on.
    var allAdvanced: Bool {
        get { defaults.bool(forKey: BrewMethodSettings.allAdvancedKey) }
        nonmutating set { defaults.set(newValue, forKey: BrewMethodSettings.allAdvancedKey) }
    }

    /// The advanced methods switched on alone. An id the bundled vocabulary does not know, and a method that is not
    /// advanced, are left out when read.
    var enabled: Set<Vocabulary.Method> {
        get {
            let ids = defaults.stringArray(forKey: BrewMethodSettings.enabledKey) ?? []
            return Set(ids.compactMap { id in Vocabulary.Method(rawValue: id) }.filter { method in method.isAdvanced })
        }
        nonmutating set {
            let ids = Vocabulary.Method.advancedByOrder.filter { method in newValue.contains(method) }.map(\.rawValue)
            defaults.set(ids, forKey: BrewMethodSettings.enabledKey)
        }
    }

    /// The methods the picker offers now (`BrewMethodChoices.offered`).
    func offered(always: [Vocabulary.Method?] = []) -> [Vocabulary.Method] {
        BrewMethodChoices.offered(allAdvanced: allAdvanced, enabled: enabled, always: always)
    }
}

/// The state of Settings > Brewing methods: the master switch and one switch per advanced method.
@MainActor
@Observable
final class BrewMethodSettingsModel {
    private(set) var allAdvanced: Bool
    private(set) var enabled: Set<Vocabulary.Method>

    @ObservationIgnored private let settings: BrewMethodSettings

    init(settings: BrewMethodSettings = .standard) {
        self.settings = settings
        allAdvanced = settings.allAdvanced
        enabled = settings.enabled
    }

    /// The rows: the advanced methods by their `order`.
    var methods: [Vocabulary.Method] {
        Vocabulary.Method.advancedByOrder
    }

    /// Whether the picker offers `method`: the master switch is on, or its own row is.
    func isOffered(_ method: Vocabulary.Method) -> Bool {
        allAdvanced || enabled.contains(method)
    }

    /// Whether the row of `method` is on by its own switch. The master switch does not change the rows' own
    /// choices: turning it off again leaves the methods that were switched on alone.
    func isEnabled(_ method: Vocabulary.Method) -> Bool {
        enabled.contains(method)
    }

    func setAllAdvanced(_ value: Bool) {
        settings.allAdvanced = value
        allAdvanced = settings.allAdvanced
    }

    func setEnabled(_ value: Bool, for method: Vocabulary.Method) {
        var methods = settings.enabled
        if value {
            methods.insert(method)
        } else {
            methods.remove(method)
        }
        settings.enabled = methods
        enabled = settings.enabled
    }
}
