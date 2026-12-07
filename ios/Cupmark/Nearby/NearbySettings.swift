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
    static let nearMeKey = "nearbyNearMeDistance"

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

    /// The distance of "Roasters near me" (M7-T105): 50 km (the standard) or 100 km, two entries of `roaster_radii`. Any
    /// other id, or none, gives 50 km. Kept on this phone only.
    var nearMeDistance: Vocabulary.RoasterRadius {
        get {
            let kept = defaults.string(forKey: NearbySettings.nearMeKey).flatMap(Vocabulary.RoasterRadius.init(rawValue:))
            if let kept, Vocabulary.RoasterRadius.nearMeChoices.contains(kept) {
                return kept
            }
            return Vocabulary.RoasterRadius.nearMeDefault
        }
        nonmutating set {
            guard Vocabulary.RoasterRadius.nearMeChoices.contains(newValue) else { return }
            defaults.set(newValue.rawValue, forKey: NearbySettings.nearMeKey)
        }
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

extension Vocabulary.RoasterRadius {
    /// The two distances "Roasters near me" offers (M7-T105): the 50 and the 100 km entries of `roaster_radii`, by their
    /// metres, so the labels and the metres come from the vocabulary. 100 km is also the most the lists are read for.
    static var nearMeChoices: [Vocabulary.RoasterRadius] {
        allCases.filter { radius in radius.meters == 50_000 || radius.meters == 100_000 }
    }

    /// 50 km.
    static var nearMeDefault: Vocabulary.RoasterRadius {
        nearMeChoices.first(where: { radius in radius.meters == 50_000 }) ?? defaultValue
    }

    /// The most of the two choices: the lists of the countries are read for it, whichever is on.
    static var nearMeLargest: Vocabulary.RoasterRadius {
        nearMeChoices.max(by: { left, right in left.meters < right.meters }) ?? defaultValue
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
    private(set) var nearMeDistance: Vocabulary.RoasterRadius
    private(set) var isShown: Bool

    @ObservationIgnored private let settings: NearbySettings

    init(settings: NearbySettings = .standard) {
        self.settings = settings
        roasterRadius = settings.roasterRadius
        coffeeShopRadius = settings.coffeeShopRadius
        nearMeDistance = settings.nearMeDistance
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

    func selectNearMeDistance(_ distance: Vocabulary.RoasterRadius) {
        settings.nearMeDistance = distance
        nearMeDistance = settings.nearMeDistance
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
