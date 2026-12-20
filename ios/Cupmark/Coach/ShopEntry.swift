import Foundation
import Observation

/// Pushes "Help me choose".
struct ShopRoute: Hashable {}

/// Whether the Home row that opens "Help me choose" shows (ADR 0078 addendum of 2026-12-19): only for paid or trial access
/// while `GET /coach/status` says the coach is available. Anything else (a free person, not available, a failed read)
/// shows no row and no error. The answer is held in memory only. The screen itself works without the coach when a person
/// reaches it another way.
@MainActor
@Observable
final class ShopEntryModel {
    private(set) var isShown = false

    func load(hasPaidAccess: Bool, service: (any CoachService)?) async {
        guard hasPaidAccess, let service else {
            isShown = false
            return
        }
        do {
            let status = try await service.coachStatus()
            CoachAvailability.shared.set(status.available)
            isShown = status.available
        } catch is CancellationError {
            return
        } catch {
            isShown = false
        }
    }
}
