import SwiftUI
import UIKit

/// Whether the home screen may take a "Same again" request now: it is the visible screen and nothing is presented over
/// it, so the rating that follows the saved brew can open. Pure, so it is tested; `modalPresented` comes from
/// `UsualBrewModalProbe`.
enum UsualBrewGate {
    static func allows(offers: HomeOfferGate, isShowingSyncIssues: Bool, modalPresented: Bool) -> Bool {
        offers.isOnScreen
            && !offers.isWelcoming
            && !offers.isConfirmingBeans
            && !offers.isShowingWhatsNew
            && !offers.isBrewing
            && !offers.isScanning
            && !offers.isCapturing
            && !offers.isSelecting
            && !isShowingSyncIssues
            && !modalPresented
    }
}

/// Whether any sheet, cover, alert or dialog is presented over the app's window, whichever screen of the home screen's
/// tree made it (the trial banner's plans, the nearby tile, adding a bag): every SwiftUI presentation is one of UIKit's.
@MainActor
enum UsualBrewModalProbe {
    static var isPresented: Bool {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
        let root = windows.first(where: \.isKeyWindow)?.rootViewController
        return root?.presentedViewController != nil
    }
}

extension ShelfScreen {
    /// "Same again" for the bag with this local id: saves the usual brew and opens its rating in the brew sheet. The
    /// App Shortcut reaches this through `UsualBrewCoordinator`. Nothing is written while the home screen is covered:
    /// the answer is `.notReady`.
    @discardableResult
    func sameAgain(bag id: UUID) -> UsualBrew.Outcome {
        guard UsualBrewGate.allows(offers: offerGate, isShowingSyncIssues: isShowingSyncIssues, modalPresented: UsualBrewModalProbe.isPresented) else {
            return .notReady
        }
        let outcome = UsualBrew.save(bag: id, in: store)
        if case .saved(let saved) = outcome {
            brewing = BrewRoute(shelfEntryLocalID: id, start: .blank, saved: saved)
        }
        return outcome
    }

    /// Lets the App Shortcut ask this screen for the usual brew of the bag "Add Brew" is for, while this screen is shown.
    func registerUsualBrewShortcut() {
        UsualBrewCoordinator.shared.register(owner: usualBrewOwner) { [self] in
            guard let bag = brewBag else {
                return .noEarlierBrew
            }
            return sameAgain(bag: bag.id)
        }
    }

    /// Takes the registration back when this screen goes away (a pushed screen, a sign-out).
    func unregisterUsualBrewShortcut() {
        UsualBrewCoordinator.shared.unregister(owner: usualBrewOwner)
    }
}
