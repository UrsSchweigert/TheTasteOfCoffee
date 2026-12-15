import Foundation

/// The decisions of the title screen that need no view (M19-T70): which offer may open now, whether a row stands above
/// the scene, when a held section is shown and what the Highlight reported last. `ShelfScreen` holds the `@State`; these
/// are the rules it asks, moved out unchanged so a unit test pins them.
struct HomeOfferGate: Equatable {
    var isOnScreen: Bool
    var isWelcoming: Bool
    var isConfirmingBeans: Bool
    var isShowingWhatsNew: Bool
    /// The brew sheet of a shelf entry is open.
    var isBrewing: Bool
    var isScanning: Bool
    var isCapturing: Bool
    var isSelecting: Bool

    /// A brew, the scanner or the Brew Shot is in front.
    private var isCovered: Bool {
        isBrewing || isScanning || isCapturing || isSelecting
    }

    /// The welcome: only on the bare title screen of a known account.
    func mayOfferWelcome(hasAccount: Bool) -> Bool {
        isOnScreen && !isWelcoming && !isConfirmingBeans && !isCovered && hasAccount
    }

    /// "What's new": like the welcome, and not while it is open itself.
    func mayOfferWhatsNew(hasAccount: Bool) -> Bool {
        isOnScreen && hasAccount && !isShowingWhatsNew && !isWelcoming && !isConfirmingBeans && !isCovered
    }

    /// The confirmation of pending beans: once per opening of the app.
    func mayAskForConfirmation(alreadyAsked: Bool) -> Bool {
        isOnScreen && !alreadyAsked && !isConfirmingBeans && !isWelcoming && !isCovered
    }
}

enum ShelfScreenLogic {
    /// Whether a row stands above the scene: the sync issues, the pending beans or the trial banner.
    static func hasRowAboveScene(issueCount: Int, questionCount: Int, bannerShown: Bool) -> Bool {
        issueCount > 0 || questionCount > 0 || bannerShown
    }

    /// Whether the rows of a held section are on screen: with the group, or, for a section that came after the time
    /// limit, once it has faded into its placeholder.
    static func isRevealed(groupRevealed: Bool, isLate: Bool, lateRevealed: Bool) -> Bool {
        groupRevealed && (!isLate || lateRevealed)
    }

    /// What the Highlight reports once per change: its state, its cards and the count of look candidates.
    static func highlightSignature(state: String, cardIDs: [String], candidateCount: Int) -> String {
        "\(state)|" + cardIDs.joined(separator: ",") + "|\(candidateCount)"
    }
}
