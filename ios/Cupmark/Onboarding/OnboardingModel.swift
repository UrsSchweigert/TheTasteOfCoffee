import Foundation
import Observation

/// The onboarding flow (M2-T29, docs/07 D1, ADR 0017): the intro pages, then the consent.
///
/// - The agree control starts off: not agreeing is the default.
/// - "Skip", on any page, finishes with `contribute_to_aggregates` false, whatever the control
///   says.
/// - Finishing writes the profile with `AccountStore.setProfile`, a write apart (`writeApart`),
///   which queues `PUT /profile` in the same save; the outbox sends it when online.
/// - With the sharing rule built in (`usesSharingScreen`, ADR 0102) the second page explains the sharing and has no
///   agree control, "Skip" on the first page goes on to it and the second page has no "Skip", so the explanation is
///   always seen. Nothing about the ratings is chosen: the profile says `false` and the server decides. The phone
///   records that the sharing notice was seen, because this page showed the same facts to a new person.
/// - If a profile reached the store meanwhile (a pull found the server's), nothing is written,
///   so the server's profile is never replaced by onboarding.
@MainActor
@Observable
final class OnboardingModel {
    let store: AccountStore
    private(set) var page: OnboardingPage = .intro
    /// The consent page's agree control. Off until the user turns it on.
    var agrees = false
    /// The separate shelf statistics switch on the second page (ADR 0086 point 4). Off until the user turns it on; it
    /// is independent of `agrees`. "Skip" finishes with it off.
    var countsShelf = false
    /// The coach review switch on the second page (ADR 0078 addendum, section 7). Off until the user turns it on; it is
    /// independent of every other choice. "Skip" finishes with it off. Off sends no value (the server keeps what it
    /// holds, and a person who never chose reads as off); on sends `consent.coach_review` true.
    var reviewsCoach = false
    /// True once the profile is stored (or one existed already).
    private(set) var finished = false
    /// True when the last attempt to store the choice failed; the screen says so.
    private(set) var saveFailed = false

    /// Whether the second page is the sharing explanation (the build switch is on) instead of the agree control.
    let usesSharingScreen: Bool

    @ObservationIgnored private let preferredLanguages: () -> [String]
    @ObservationIgnored private let marker: SharingNoticeMarker
    @ObservationIgnored private let choiceMarker: ShelfStatisticsChoiceMarker

    init(
        store: AccountStore,
        preferredLanguages: @escaping () -> [String] = { Locale.preferredLanguages },
        usesSharingScreen: Bool = false,
        marker: SharingNoticeMarker = .standard,
        choiceMarker: ShelfStatisticsChoiceMarker = .standard
    ) {
        self.store = store
        self.preferredLanguages = preferredLanguages
        self.usesSharingScreen = usesSharingScreen
        self.marker = marker
        self.choiceMarker = choiceMarker
    }

    /// Whether the page has a "Skip": with the sharing screen only the pages before it.
    var showsSkip: Bool {
        !(usesSharingScreen && page.isLast)
    }

    /// 1-based position, for "Step 1 of 2".
    var stepNumber: Int { page.rawValue + 1 }
    var stepCount: Int { OnboardingPage.allCases.count }

    /// Moves to the next page; on the consent page it finishes with the control's value.
    func next() {
        if let following = page.next {
            page = following
        } else {
            finish(agreed: usesSharingScreen ? false : agrees, shelfStatistics: countsShelf, coachReview: reviewsCoach)
        }
    }

    /// Ends onboarding without agreeing: sends false (D1).
    func skip() {
        finish(agreed: false, shelfStatistics: false)
    }

    /// What the "Skip" button does: with the sharing screen, a skip on a page before it goes on to that page, which
    /// cannot be skipped; otherwise it is `skip()`.
    func skipTapped() {
        if usesSharingScreen, let following = page.next {
            page = following
            return
        }
        skip()
    }

    private func finish(agreed: Bool, shelfStatistics: Bool, coachReview: Bool = false) {
        saveFailed = false
        do {
            if try store.profile() == nil {
                if usesSharingScreen {
                    // Before the save: the save opens the shelf at once, and its notice must already find the marker set.
                    marker.markSeen(SharingNotice.version, account: store.shared.accountID)
                }
                // The second page showed the shelf statistics choice, so the one-time sheet is not for this person. Set
                // before the save, which opens the shelf at once; a failed save leaves onboarding open, which shows it again.
                choiceMarker.markSeen(account: store.shared.accountID)
                try store.setProfile(OnboardingRules.profile(agreed: agreed, shelfStatistics: shelfStatistics, coachReview: coachReview, preferredLanguages: preferredLanguages()))
            }
            finished = true
        } catch {
            saveFailed = true
        }
    }
}

/// Decides between onboarding and the shelf for one account's store (M2-T29), from the local
/// profile and what `SyncHost`'s pulls said (`OnboardingRules.decision`).
@MainActor
@Observable
final class OnboardingGateModel {
    let store: AccountStore
    let onboarding: OnboardingModel
    private(set) var hasLocalProfile = false
    /// The store could not be read: the shelf shows (with its own error), never a flow that
    /// could not save.
    private(set) var readFailed = false
    /// Counts the reads of the store; `consentStep(server:)` depends on it, so a changed answer redraws the gate.
    private(set) var revision = 0
    /// Set once `OnboardingRules.serverWait` passed without an answer from the server.
    var waitedLongEnough = false

    /// True when the last attempt to store the consent screen's choice failed; the screen says so.
    private(set) var consentSaveFailed = false

    @ObservationIgnored private let preferredLanguages: () -> [String]
    @ObservationIgnored private let marker: SharingNoticeMarker
    @ObservationIgnored private let choiceMarker: ShelfStatisticsChoiceMarker
    @ObservationIgnored private let pendingConsent: PendingConsentStore

    init(
        store: AccountStore,
        preferredLanguages: @escaping () -> [String] = { Locale.preferredLanguages },
        usesSharingScreen: Bool = false,
        marker: SharingNoticeMarker = .standard,
        pendingConsent: PendingConsentStore = .standard
    ) {
        self.store = store
        self.preferredLanguages = preferredLanguages
        self.marker = marker
        self.choiceMarker = ShelfStatisticsChoiceMarker(defaults: .standard)
        self.pendingConsent = pendingConsent
        self.onboarding = OnboardingModel(store: store, preferredLanguages: preferredLanguages, usesSharingScreen: usesSharingScreen, marker: marker)
        reload()
    }

    /// Reads whether the store has a profile. Called after every save of the store, so a
    /// profile the pull stored, or onboarding's own, ends the flow.
    func reload() {
        // The consent step reads the stored answers, which the view does not observe: a new revision makes it read again.
        revision += 1
        do {
            hasLocalProfile = try store.profile() != nil
            readFailed = false
        } catch {
            readFailed = true
        }
    }

    /// What the consent screen does now, nil when it has nothing to do (the build switch is off, or the person answered
    /// the screen already, or the server's switch is off): then `decision(server:)` is the whole flow, as before the preview.
    func consentStep(server: ServerProfileAnswer) -> ConsentStep? {
        _ = revision
        if readFailed {
            return nil
        }
        let profile = try? store.profile()
        let agreements = store.shared.agreements
        let hasAnsweredScreen = profile?.hasAnsweredConsentScreen ?? false
        if hasAnsweredScreen {
            // The profile holds an answer to the screen: a choice kept from before sign-in is no longer waiting.
            pendingConsent.clearPending()
        }
        return ConsentFlowRules.step(
            previewSwitch: agreements.previewSwitch,
            hasLocalProfile: hasLocalProfile,
            hasAnsweredScreen: hasAnsweredScreen,
            pending: pendingConsent.pending,
            server: server,
            serverSwitch: agreements.serverSwitch,
            waitedLongEnough: waitedLongEnough
        )
    }

    /// Stores what the person chose: makes the profile with the answers on it, or puts them on the one that is there, in
    /// one save, and records that the older sharing notices are not for this person. A failed save keeps the screen open
    /// and says so; the choice kept from before sign-in stays until a save worked.
    func commit(_ choice: ConsentChoice) {
        consentSaveFailed = false
        do {
            // Before the save, which opens the shelf at once: the older notices of the sharing rule (ADR 0102) and the
            // shelf statistics sheet (ADR 0086) must already find their markers set; the screen asked the same questions.
            marker.markSeen(SharingNotice.version, account: store.shared.accountID)
            choiceMarker.markSeen(account: store.shared.accountID)
            if try store.profile() == nil {
                let values = OnboardingRules.profile(
                    agreed: choice.answers.communityNumbers,
                    shelfStatistics: choice.answers.shelfStatistics,
                    preferredLanguages: preferredLanguages()
                )
                try store.setProfile(values, answering: choice)
            } else {
                try store.setConsentChoice(choice)
            }
            pendingConsent.markLeft()
            pendingConsent.clearPending()
            reload()
        } catch {
            consentSaveFailed = true
        }
    }

    func decision(server: ServerProfileAnswer) -> OnboardingDecision {
        if readFailed {
            return .done
        }
        return OnboardingRules.decision(hasLocalProfile: hasLocalProfile, server: server, waitedLongEnough: waitedLongEnough)
    }
}
