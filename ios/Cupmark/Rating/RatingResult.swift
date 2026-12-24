import SwiftUI

/// What the short card after a saved rating says (M14-T17): the overall score, how it stands against the person's own
/// average of the bag's other rated brews (computed on the phone) and which brew of the bag this is. The community line
/// is not part of it: the card shows the one the rating screen already holds, and asks for nothing.
struct RatingResult: Equatable, Sendable {
    enum Comparison: Equatable, Sendable {
        /// No other rated brew of the bag: nothing to compare with.
        case none
        case above(Double)
        case below(Double)
        case same
    }

    let overall: Double
    let comparison: Comparison
    /// The brew's place among the bag's brews on the phone, by the time brewed; nil without a bag.
    let brewNumber: Int?
    /// The dial-in changes for next time (M12-T22), change ids in order, at most two; empty when the rating shows no
    /// problem to fix. Whether the person may see them is the card's decision (the entitlement).
    var nextTime: [String] = []
    /// What "Explain this" would send for the changes above (ids and numbers only); nil when there is nothing to explain
    /// or the brew cannot be described to the coach. Nothing is sent until the person asks and has agreed.
    var coachRequest: API.CoachExplanationRequest?

    /// The two numbers are compared as they are shown, with one decimal.
    static func comparison(overall: Double, average: Double?) -> Comparison {
        guard let average else {
            return .none
        }
        let tenths = Int((overall * 10).rounded()) - Int((average * 10).rounded())
        if tenths == 0 {
            return .same
        }
        let difference = Double(abs(tenths)) / 10
        return tenths > 0 ? .above(difference) : .below(difference)
    }

    /// The result of the saved brew `localID`; nil when it is not stored with a rating.
    @MainActor
    static func of(brew localID: UUID, store: AccountStore) -> RatingResult? {
        guard let brew = try? store.brew(localID: localID), let overall = brew.rating.flatMap({ rating in RatingDraft(rating, madeWith: brew.vocabularyVersion).score(for: .overall) }) else {
            return nil
        }
        let others = RatingFormModel.averagesOfOthers(brewLocalID: localID, store: store)
        let average = others.rows.first { row in row.criterion == .overall }?.mean
        let number = brew.shelfEntry.map { entry in
            entry.liveBrewsNewestFirst.filter { other in
                other.brewedAtMilliseconds <= brew.brewedAtMilliseconds
            }.count
        }
        let changes = nextTimeChanges(for: brew, store: store)
        return RatingResult(
            overall: overall,
            comparison: comparison(overall: overall, average: average),
            brewNumber: number,
            nextTime: changes,
            coachRequest: CoachRequestBuilder.request(for: brew, changes: changes)
        )
    }

    /// The advisor's changes for `brew`, from its rating and the person's earlier brews of the same bean and method
    /// (the same bag when the bag has no bean). Read only: nothing is written to a brew and nothing leaves the phone.
    @MainActor
    static func nextTimeChanges(for brew: StoredBrew, store: AccountStore, advisor: DialInAdvisor = DialInAdvisor()) -> [String] {
        let bean = brew.shelfEntry?.bean?.localID
        let bag = brew.shelfEntry?.localID
        let all = (try? store.brewsNewestFirst()) ?? []
        let earlier = all.filter { other in
            guard other.localID != brew.localID, other.methodID == brew.methodID else { return false }
            if let bean {
                return other.shelfEntry?.bean?.localID == bean
            }
            return bag != nil && other.shelfEntry?.localID == bag
        }
        return advisor.changes(for: DialInBrew(brew), earlier: earlier.map { DialInBrew($0) })
    }

    /// The sentence of the comparison; nil without one.
    func comparisonText(locale: Locale = .current, bundle: Bundle = .main) -> String? {
        func shown(_ value: Double) -> String {
            value.formatted(StatisticsRules.meanStyle().locale(locale))
        }
        switch comparison {
        case .none: return nil
        case .above(let difference): return L10n.ratingResultAbove(shown(difference), bundle: bundle)
        case .below(let difference): return L10n.ratingResultBelow(shown(difference), bundle: bundle)
        case .same: return L10n.ratingResultSame(bundle: bundle)
        }
    }
}

/// When the card closes by itself (M14-T17): after five seconds, never with VoiceOver on.
enum RatingResultClosing {
    static let delay: Duration = .seconds(5)
    /// The card that carries the "Next time" advice stays a little longer, so it can be read (M12-T22).
    static let delayWithAdvice: Duration = .seconds(10)

    /// Debug-only launch argument for the accessibility audits: the card waits for Done, as with VoiceOver. An audit of the
    /// card takes longer than `delayWithAdvice`, and the card closed in the middle of it.
    static var isKeptForUITest: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("-CupmarkUITestKeepRatingResult")
        #else
        false
        #endif
    }

    static func automatic(voiceOver: Bool, withAdvice: Bool = false) -> Duration? {
        voiceOver ? nil : (withAdvice ? delayWithAdvice : delay)
    }

    /// Waits and closes. `sleep` is the clock; a cancelled wait (the screen left) closes nothing.
    @MainActor
    static func run(
        voiceOver: Bool,
        withAdvice: Bool = false,
        sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        close: @MainActor () -> Void
    ) async {
        guard let delay = automatic(voiceOver: voiceOver, withAdvice: withAdvice) else {
            return
        }
        do {
            try await sleep(delay)
        } catch {
            return
        }
        close()
    }

    /// The timer of the result card (M12-T22): reads the entitlement first (`onEntitlement` hands it to the card), and only
    /// then starts the wait, so a card that shows advice waits `delayWithAdvice` and one that does not waits `delay`.
    @MainActor
    static func runCard(
        changes: [String],
        loadEntitlement: () async -> Entitlement,
        onEntitlement: @MainActor (Entitlement) -> Void,
        voiceOver: Bool,
        phrase: (String) -> String? = { DialInPhrases.phrase(for: $0) },
        sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        close: @MainActor () -> Void
    ) async {
        let entitlement = await loadEntitlement()
        if Task.isCancelled { return }
        onEntitlement(entitlement)
        let advice = NextTimeState.state(changes: changes, entitlement: entitlement, phrase: phrase) != .hidden
        await run(voiceOver: voiceOver, withAdvice: advice, sleep: sleep, close: close)
    }

    /// With Reduce Motion the card only fades.
    static func slides(reduceMotion: Bool) -> Bool {
        !reduceMotion
    }
}

/// The card itself, over the rating screen. A tap anywhere, a swipe or "Done" closes it. No offer in the middle of logging:
/// the rating is saved, and the card adds no tap. "Next time" (M12-T22) is the one place a free person is offered the plans
/// from here: one line, after saving, never before. Identifiers: `rating-result`, `rating-result-done`,
/// `rating-next-time`, `rating-next-time-locked`.
struct RatingResultCard: View {
    let result: RatingResult
    let community: CommunityState
    let overallLabel: String
    /// The account's store, for the coach's consent ("Explain this" writes the person's own yes to the profile); nil
    /// where there is none, which leaves the coach out.
    var store: AccountStore?
    let close: @MainActor () -> Void
    @Environment(\.locale) private var locale
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var isClosed = false
    /// What the person may see of the advice: nil until the entitlement is known (nothing shows before that).
    @State private var entitlement: Entitlement?
    @State private var isShowingPaywall = false
    @Environment(\.entitlementProvider) private var entitlementProvider
    @Environment(\.subscriptionStore) private var subscriptionStore
    @Environment(\.apiClient) private var apiClient
    @Environment(\.coachService) private var coachService
    /// "Explain this" (ADR 0078): made once the entitlement is known, so a free person's card never asks anything.
    @State private var coach: CoachCardModel?

    private var nextTime: NextTimeState {
        NextTimeState.state(changes: result.nextTime, entitlement: entitlement)
    }

    var body: some View {
        ZStack {
            Color.clear
                .contentShape(Rectangle())
                .accessibilityHidden(true)
            ScrollView {
                card
                    .frame(maxWidth: ThemeBlockMetrics.readableWidth)
                    .padding(ThemeBlockMetrics.screenPadding)
                    .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            .defaultScrollAnchor(.center)
        }
        .background(.ultraThinMaterial)
        .onTapGesture { finish(unlessCoachIsInUse: true) }
        .gesture(DragGesture(minimumDistance: 24).onEnded { _ in finish(unlessCoachIsInUse: true) })
        .accessibilityAddTraits(.isModal)
        // Not while the paywall is open: it was opened from this card, and leaving would close the screen under it. The
        // wait starts only once the entitlement is known, so it knows whether advice shows.
        .task(id: isShowingPaywall) {
            guard !isShowingPaywall else { return }
            await RatingResultClosing.runCard(
                changes: result.nextTime,
                loadEntitlement: { await entitlementProvider?.current() ?? .free },
                onEntitlement: { entitlement = $0; startCoach(for: $0) },
                voiceOver: voiceOver || RatingResultClosing.isKeptForUITest
            ) { finish(unlessCoachIsInUse: true) }
        }
        .onDisappear { coach?.stop() }
        .sheet(isPresented: $isShowingPaywall) {
            PaywallSheet(store: subscriptionStore)
        }
    }

    private var card: some View {
        VStack(spacing: ThemeBlockMetrics.messageSpacing) {
            VStack(spacing: 6) {
                Text(verbatim: overallLabel)
                    .font(.headline)
                    .foregroundStyle(Theme.textPrimary)
                Text(verbatim: RatingFormat.score(result.overall, locale: locale))
                    .font(Theme.titleFont(.largeTitle))
                    .monospacedDigit()
                    .accentText()
                if let comparison = result.comparisonText(locale: locale) {
                    Text(verbatim: comparison)
                        .foregroundStyle(Theme.textPrimary)
                }
                if let number = result.brewNumber {
                    Text(verbatim: L10n.ratingResultBrewNumber(number.formatted(.number.locale(locale))))
                        .secondaryText()
                }
                if case .numbers = community {
                    CommunityOverallLine(state: community, identifier: "rating-result-community")
                }
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("rating-result")
            NextTimeView(state: nextTime, openPaywall: { isShowingPaywall = true })
            if case .changes = nextTime, let coach {
                CoachCardView(model: coach)
            }
            Button {
                finish()
            } label: {
                ThemePillLabel(kind: .amber, title: L10n.ratingResultDone)
            }
            .buttonStyle(.titlePill(.amber))
            .accessibilityIdentifier("rating-result-done")
        }
        .themeCardPanel()
    }

    /// Makes the coach part for a person with paid access and asks for its status; a free person gets nothing.
    private func startCoach(for entitlement: Entitlement) {
        guard coach == nil, let store, result.coachRequest != nil, entitlement.canAddOrEditPaidContent() else {
            return
        }
        let model = CoachCardModel(service: coachService ?? apiClient, store: store, request: result.coachRequest)
        coach = model
        Task { await model.loadStatus(hasPaidAccess: true) }
    }

    /// Closes the card. The timer, a tap on the background and a swipe leave it open once the person uses the coach (the
    /// consent, a request, an answer or a sentence): Done closes it then.
    private func finish(unlessCoachIsInUse: Bool = false) {
        if unlessCoachIsInUse, coach?.isEngaged == true {
            return
        }
        guard !isClosed else {
            return
        }
        isClosed = true
        close()
    }
}
