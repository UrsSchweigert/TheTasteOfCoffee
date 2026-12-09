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
        return RatingResult(overall: overall, comparison: comparison(overall: overall, average: average), brewNumber: number)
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

    static func automatic(voiceOver: Bool) -> Duration? {
        voiceOver ? nil : delay
    }

    /// Waits and closes. `sleep` is the clock; a cancelled wait (the screen left) closes nothing.
    @MainActor
    static func run(
        voiceOver: Bool,
        sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        close: @MainActor () -> Void
    ) async {
        guard let delay = automatic(voiceOver: voiceOver) else {
            return
        }
        do {
            try await sleep(delay)
        } catch {
            return
        }
        close()
    }

    /// With Reduce Motion the card only fades.
    static func slides(reduceMotion: Bool) -> Bool {
        !reduceMotion
    }
}

/// The card itself, over the rating screen. A tap anywhere, a swipe or "Done" closes it. No offer and no purchase prompt:
/// this is the logging flow. Identifiers: `rating-result`, `rating-result-done`.
struct RatingResultCard: View {
    let result: RatingResult
    let community: CommunityState
    let overallLabel: String
    let close: @MainActor () -> Void
    @Environment(\.locale) private var locale
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var isClosed = false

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
        .onTapGesture { finish() }
        .gesture(DragGesture(minimumDistance: 24).onEnded { _ in finish() })
        .accessibilityAddTraits(.isModal)
        .task {
            await RatingResultClosing.run(voiceOver: voiceOver) { finish() }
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

    private func finish() {
        guard !isClosed else {
            return
        }
        isClosed = true
        close()
    }
}
