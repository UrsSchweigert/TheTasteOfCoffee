import SwiftUI
import Observation

/// The "Next time" card on the screen of a brew that is already rated (ADR 0078): the advisor's changes in words and the
/// same "Explain this" coach card as the short card after saving. Both places use `NextTimeState`, `CoachCardModel` and
/// `CoachCardView`; this only reads the saved rating again and decides whether the card shows.
///
/// - It shows for paid or trial access when the saved rating has at least one change. A free person sees nothing here:
///   the paywall line belongs to the moment after rating.
/// - The button shows under the coach's own rules (`CoachCardModel.showsButton`: `GET /coach/status` says available).
/// - An answer is never stored (nothing is kept), so every visit starts without one and every ask is a new request, with
///   the consent sheet and the credits as before.
@MainActor
@Observable
final class RatedBrewNextTimeModel {
    private(set) var state: NextTimeState = .hidden
    private(set) var coach: CoachCardModel?

    @ObservationIgnored private let brewLocalID: UUID
    @ObservationIgnored private let store: AccountStore

    init(brew localID: UUID, store: AccountStore) {
        self.brewLocalID = localID
        self.store = store
    }

    /// The card shows: paid or trial access and a change to say. Only the changes, never the paywall line.
    var showsCard: Bool {
        if case .changes = state {
            return true
        }
        return false
    }

    /// Reads the saved rating and builds the coach part for a person with paid access; asks the coach's status.
    /// Nothing is asked of the coach for a brew without changes or for a free person.
    func load(entitlement: Entitlement, service: (any CoachService)?) async {
        guard let result = RatingResult.of(brew: brewLocalID, store: store) else {
            state = .hidden
            coach = nil
            return
        }
        state = NextTimeState.state(changes: result.nextTime, entitlement: entitlement)
        guard showsCard, result.coachRequest != nil, coach == nil else {
            return
        }
        let model = CoachCardModel(service: service, store: store, request: result.coachRequest)
        coach = model
        await model.loadStatus(hasPaidAccess: true)
    }

    func stop() {
        coach?.stop()
    }
}

/// The rated brew's "Next time" rows: the changes, then the coach card.
struct RatedBrewNextTimeSection: View {
    let model: RatedBrewNextTimeModel

    var body: some View {
        Section {
            NextTimeView(state: model.state, openPaywall: {})
            if let coach = model.coach {
                CoachCardView(model: coach)
            }
        }
        .surfaceRow()
    }
}
