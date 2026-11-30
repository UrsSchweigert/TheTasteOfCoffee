import Foundation
import Observation

/// The nearby section's choices (M2-T73b), per device, in `UserDefaults` (privacy manifest reason
/// `CA92.1`): two vocabulary ids (`roaster_radii`, `coffee_shop_radii`), a switch and one flag.
/// Nothing is typed, synced or sent.
struct NearbySettings: @unchecked Sendable {
    static let roasterKey = "nearbyRoasterRadius"
    static let coffeeShopKey = "nearbyCoffeeShopRadius"
    static let hiddenKey = "nearbyHidden"
    static let askedKey = "nearbyAskedForLocation"

    static let standard = NearbySettings(defaults: .standard)

    private let defaults: UserDefaults

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    /// The kept roaster radius; an id the vocabulary does not know, or none, gives the default.
    var roasterRadius: Vocabulary.RoasterRadius {
        get {
            defaults.string(forKey: NearbySettings.roasterKey).flatMap(Vocabulary.RoasterRadius.init(rawValue:))
                ?? Vocabulary.RoasterRadius.defaultValue
        }
        nonmutating set { defaults.set(newValue.rawValue, forKey: NearbySettings.roasterKey) }
    }

    var coffeeShopRadius: Vocabulary.CoffeeShopRadius {
        get {
            defaults.string(forKey: NearbySettings.coffeeShopKey).flatMap(Vocabulary.CoffeeShopRadius.init(rawValue:))
                ?? Vocabulary.CoffeeShopRadius.defaultValue
        }
        nonmutating set { defaults.set(newValue.rawValue, forKey: NearbySettings.coffeeShopKey) }
    }

    /// Whether the section is shown: on until the user turns it off.
    var isShown: Bool {
        get { !defaults.bool(forKey: NearbySettings.hiddenKey) }
        nonmutating set { defaults.set(!newValue, forKey: NearbySettings.hiddenKey) }
    }

    /// Whether the app has asked for the position once (iOS asks only once anyway).
    var hasAskedForLocation: Bool {
        get { defaults.bool(forKey: NearbySettings.askedKey) }
        nonmutating set { defaults.set(newValue, forKey: NearbySettings.askedKey) }
    }
}

extension Vocabulary.RoasterRadius {
    /// The entry with `is_default` (the first when none, which the contract forbids).
    static var defaultValue: Vocabulary.RoasterRadius {
        allCases.first(where: \.isDefault) ?? allCases[0]
    }
}

extension Vocabulary.CoffeeShopRadius {
    static var defaultValue: Vocabulary.CoffeeShopRadius {
        allCases.first(where: \.isDefault) ?? allCases[0]
    }
}

/// The choices as observable state, shared by the Settings pickers and the title screen's section.
@MainActor
@Observable
final class NearbySettingsModel {
    private(set) var roasterRadius: Vocabulary.RoasterRadius
    private(set) var coffeeShopRadius: Vocabulary.CoffeeShopRadius
    private(set) var isShown: Bool

    @ObservationIgnored private let settings: NearbySettings

    init(settings: NearbySettings = .standard) {
        self.settings = settings
        roasterRadius = settings.roasterRadius
        coffeeShopRadius = settings.coffeeShopRadius
        isShown = settings.isShown
    }

    func selectRoasterRadius(_ radius: Vocabulary.RoasterRadius) {
        settings.roasterRadius = radius
        roasterRadius = radius
    }

    func selectCoffeeShopRadius(_ radius: Vocabulary.CoffeeShopRadius) {
        settings.coffeeShopRadius = radius
        coffeeShopRadius = radius
    }

    func setShown(_ value: Bool) {
        settings.isShown = value
        isShown = value
    }

    /// The prompt flag, read and written by `NearbyModel`.
    var hasAskedForLocation: Bool {
        get { settings.hasAskedForLocation }
        set { settings.hasAskedForLocation = newValue }
    }
}
