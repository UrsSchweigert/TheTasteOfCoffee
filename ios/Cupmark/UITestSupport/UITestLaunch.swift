#if DEBUG
import Foundation
import UIKit

/// The launch argument of the UI tests (M2-T33): `-CupmarkUITestScreen <screen>` starts the app
/// on one screen with an in-memory store, fixture data and a stub API (`UITestHarness`). No
/// network, no Keychain, no Cognito and no real sign-in are used.
///
/// Debug builds only: every file of `UITestSupport/` is inside `#if DEBUG`, and so is the one
/// place in `CupmarkApp` that reads this, so a Release build has neither the argument nor the
/// code it starts (`scripts/ios-scripts.test.mjs` checks both). Without the argument a Debug
/// build runs exactly the app's own start.
struct UITestLaunch: Equatable, Sendable {
    /// The argument's name. The next argument is the screen's raw value.
    static let argument = "-CupmarkUITestScreen"
    /// Optional second argument (M2-T54): no animations in this launch. Transitions, sheets and
    /// the system's own animations then end at once, so the UI test waits for no animation to
    /// settle before the next query. Without it the app animates as always.
    static let disableAnimationsArgument = "-CupmarkUITestDisableAnimations"

    /// Optional third argument (M2-T73b): `-CupmarkUITestNearby <mode>` shows the nearby section with a fixed
    /// position and a fixed search (`UITestNearbyMode`). Without it the section is switched off, so every other
    /// UI test sees the title screen as it was.
    static let nearbyArgument = "-CupmarkUITestNearby"

    /// Optional argument (M4-T18): `-CupmarkUITestEntitlement <state>` with a state of the contract
    /// (`API.EntitlementState`) gives the launch a fixed entitlement (`FixedEntitlementProvider`).
    /// Without it, or with an unknown state, the launch is `free`, as an account without a profile.
    static let entitlementArgument = "-CupmarkUITestEntitlement"

    /// Optional argument (M4-T44): `-CupmarkUITestTrialDaysLeft <n>` gives a `trial` entitlement the end date that
    /// leaves `n` days (today counts), so the trial banner shows (without an end date it shows nothing). The banner's
    /// remembered choices are forgotten at every UI-test launch, so a test never sees the one before it.
    static let trialDaysLeftArgument = "-CupmarkUITestTrialDaysLeft"

    /// The screens the UI tests audit (M2-T33 acceptance) and the other start states.
    enum Screen: String, CaseIterable, Sendable {
        /// Signed out: the sign-in screen, through `RootView` and `AuthGate`.
        case signIn = "sign-in"
        /// The stage configuration is missing: the "not configured" screen.
        case notConfigured = "not-configured"
        /// Signed in, with a store without a profile: onboarding, through `RootView`.
        case onboarding
        /// Signed in, with a profile: the shelf, through `RootView`.
        case shelf
        /// The scan flow on a device that cannot scan (the simulator): the scanner's fallback.
        case scannerFallback = "scanner-fallback"
        /// The lookup of the fixture barcode, answered by the stub API with a catalogue bean.
        case lookupResult = "lookup-result"
        /// The pick-list bean entry for the fixture barcode.
        case beanEntry = "bean-entry"
        /// The catalogue bean on its own (`BeanDetailView`), which the app shows where no bag is added: the one place
        /// that still draws the reference's roast scale (M2-T163).
        case beanDetail = "bean-detail"
        /// The brew form of the fixture bag.
        case brewForm = "brew-form"
        /// The brew form as a repeat of the last brew, prefilled, with the timer ready.
        case timer
        /// The rating of the fixture bag's unrated brew.
        case rating
        /// The note row of that brew on its own, with the paywall access of the rating opened from the
        /// brew list (`RatingScreen.Mode.later.paywallAccess`): where a locked note opens the paywall
        /// (M4-T22). On its own because on the rating it sits below a long run of bean rows that a UI
        /// test cannot reliably scroll past.
        case noteRowLater = "note-row-later"
        /// The same row with the access of the rating straight after a brew
        /// (`RatingScreen.Mode.afterBrew.paywallAccess`), the logging flow: plain text, no paywall.
        case noteRowAfterBrew = "note-row-after-brew"
        /// The rating of the fixture bag's unrated brew straight after a brew (`.afterBrew`, the logging
        /// flow), started scrolled to its note row (`uiTestRatingStartsAtNote`), so the row is reached
        /// without dragging past the bean rows.
        case ratingAtNote = "rating-at-note"
        /// The rating of the same brew opened from the brew list (`.later`), where a locked community value is a
        /// button to the paywall (M4-T23).
        case ratingLater = "rating-later"
        /// Every recipe of the fixture bag.
        case recipes
        /// The personal statistics of the fixture data.
        case statistics
        /// Settings.
        case settings
        /// The bean rating control on its own (M2-T139), in a screen that scrolls: no screen uses it before M2-T140.
        case beanRating = "bean-rating"
        /// Explore (M4-T25) with the fixture's coffees; its answers come from `UITestFixtures.rankingsArgument` and
        /// `UITestFixtures.communityArgument`.
        case explore
    }

    let screen: Screen
    /// Whether the launch asked for no animations (`disableAnimationsArgument`).
    let animationsDisabled: Bool
    /// The nearby mode of the launch (`nearbyArgument`), nil for none.
    let nearby: UITestNearbyMode?
    /// The fixed entitlement of the launch (`entitlementArgument`).
    let entitlement: Entitlement

    /// The launch of `arguments` (`ProcessInfo.processInfo.arguments`), nil without the
    /// argument or with a value that names no screen; the app then starts as it always does.
    init?(arguments: [String]) {
        guard let index = arguments.firstIndex(of: UITestLaunch.argument) else {
            return nil
        }
        let valueIndex = arguments.index(after: index)
        guard valueIndex < arguments.endIndex, let screen = Screen(rawValue: arguments[valueIndex]) else {
            return nil
        }
        self.screen = screen
        self.animationsDisabled = arguments.contains(UITestLaunch.disableAnimationsArgument)
        if let nearbyIndex = arguments.firstIndex(of: UITestLaunch.nearbyArgument), nearbyIndex + 1 < arguments.endIndex {
            self.nearby = UITestNearbyMode(rawValue: arguments[nearbyIndex + 1])
        } else {
            self.nearby = nil
        }
        if let entitlementIndex = arguments.firstIndex(of: UITestLaunch.entitlementArgument),
           entitlementIndex + 1 < arguments.endIndex,
           let state = API.EntitlementState(rawValue: arguments[entitlementIndex + 1]) {
            var trialEndsOn: API.CalendarDate?
            if state == .trial,
               let daysIndex = arguments.firstIndex(of: UITestLaunch.trialDaysLeftArgument),
               daysIndex + 1 < arguments.endIndex,
               let daysLeft = Int(arguments[daysIndex + 1]),
               daysLeft >= 1 {
                // Whole UTC days: 24-hour steps, so a daylight saving change of the device cannot shift the end.
                trialEndsOn = API.CalendarDate.utcDay(of: Date().addingTimeInterval(Double(daysLeft - 1) * 86_400))
            }
            self.entitlement = Entitlement(state: state, trialEndsOn: trialEndsOn)
        } else {
            self.entitlement = .free
        }
    }

    /// The entitlement provider of the launch: fixed, never a request.
    var entitlementProvider: FixedEntitlementProvider {
        FixedEntitlementProvider(entitlement)
    }

    /// The entitlement that decides whether CoffeeDB may be asked (ADR 0093 point 4), apart from the launch's entitlement
    /// so the many tests that run a catalogue as a paid person do not change what the other paid screens show: subscribed,
    /// except in the pick mode `locked`, which is a free person's (and the stub answers 403).
    var coffeeDBProvider: FixedEntitlementProvider {
        let arguments = ProcessInfo.processInfo.arguments
        if let index = arguments.firstIndex(of: UITestFixtures.cataloguePickArgument), index + 1 < arguments.endIndex,
           arguments[index + 1] == UITestCataloguePickMode.locked.rawValue {
            return FixedEntitlementProvider(.free)
        }
        return FixedEntitlementProvider(Entitlement(state: .subscribed))
    }

    /// A UI-test launch starts with no entitlement kept from an earlier launch, and with it none of the trial
    /// banner's choices. Called by the root view beside `applyAnimationSetting()`, before the screen is made.
    @MainActor
    func forgetCachedEntitlement() {
        ServerEntitlementProvider.forgetCachedEntitlement()
        DealsHomeModel.forget()
        OfferCoffeesList.shared.forget()
    }

    /// Turns the UIKit animations off when the launch asked for it (the SwiftUI ones are turned
    /// off by `UITestRootView`). Called once, on the main actor, from the root view's `.task` (after the first frame, before the screen is made).
    @MainActor
    func applyAnimationSetting() {
        if animationsDisabled {
            UIView.setAnimationsEnabled(false)
        }
    }
}
#endif
