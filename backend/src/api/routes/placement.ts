// The anonymous placement counters (ADR 0043). Write-only: nothing here returns a counter.
import { WriteConflictError } from '../../repository/index.ts';
import { empty } from '../http.ts';
import { currentDealIds } from '../offers.ts';
import { DEFAULT_PLACEMENT_DAILY_CAP, parsePlacementEvents, postPlacementEvents } from '../placement-events.ts';
import { BAD_REQUEST, defaultNow, outcomeOf } from './kit.ts';
import type { RouteDef } from './kit.ts';

/** The anonymous placement counters (M4-T16, ADR 0043). Write-only: nothing here returns a counter. */
const placementRoutesTable: RouteDef[] = [
  {
    method: 'POST',
    path: '/placement_events',
    parameters: {},
    operation: 'postPlacementEvents',
    guard: 'no_query',
    rateLimited: true,
    handle: async ({ event, user, deps }) => {
      const input = parsePlacementEvents(event);
      if (input === undefined) return BAD_REQUEST;
      if (deps.placements === undefined) return { result: empty(500), error: 'PlacementsUnavailable' };
      const store = deps.placements;
      const config = deps.placementConfig ?? { dailyCap: DEFAULT_PLACEMENT_DAILY_CAP };
      const now = (deps.now ?? defaultNow)();
      const offers = deps.offers;
      try {
        // No `attempt` here (M19-T24): the repository repeats the counter write itself (12 transactions, about 1.5 s of waits at most).
        return await postPlacementEvents(store, config, user, input, now, offers === undefined ? undefined : () => currentDealIds(offers, now));
      } catch (error) {
        // Still racing after that, the event is dropped with 503, never 500.
        if (error instanceof WriteConflictError) return { result: empty(503), error: 'WriteConflictError' };
        return outcomeOf(error);
      }
    },
  },
];

export function placementRoutes(): readonly RouteDef[] {
  return placementRoutesTable;
}
