// POST /placement_events (M4-T16; ADR 0043): anonymous placement counters.
//
// The body is a batch of at most 20 {placement_id, event} items (contract
// schema, strict). The route needs the token only to rate-limit: the counter
// items hold the placement id, the UTC day and one counter per event id, and
// nothing else (no user id, no device id, no finer time). A placement id the
// operator has not registered (one configuration item, read through
// Repository.registeredPlacementIds) is dropped silently, so a client cannot
// create items. Nothing returns a counter to an app user.
//
// Answers: 204 accepted (also when every item was unregistered; then nothing
// is written), 400 bad input, 401 (no token, or a deleted account), 429 when
// the batch would take the caller past the daily cap (nothing written, with
// `retry-after` to the next UTC midnight), 503 when the cap setting is
// invalid (fail closed, nothing written), 500 when the registry is corrupt.
import type { UserId } from '../auth/user-id.ts';
import { PlacementEventsRequestSchema } from '../generated/contract.ts';
import type { PlacementEvent, PlacementEventsRequest } from '../generated/contract.ts';
import type { Repository } from '../repository/index.ts';
import { empty, parseBody } from './http.ts';
import type { ApiEvent, ApiResult } from './http.ts';

export type PlacementStore = Pick<Repository, 'addPlacementEvents' | 'registeredPlacementIds'>;

export interface PlacementConfig {
  /** Events per user and UTC day; undefined (an invalid setting) makes the route 503 before it writes. */
  readonly dailyCap: number | undefined;
}

/** Events per user and UTC day when PLACEMENT_DAILY_CAP is not set: the app sends one batch of at most 20 a day. */
export const DEFAULT_PLACEMENT_DAILY_CAP = 100;
export const MAX_PLACEMENT_DAILY_CAP = 10_000;

/** PLACEMENT_DAILY_CAP: absent or empty is the default; otherwise a plain integer from 0 to the maximum; anything else is undefined (503). */
export function placementCapFromEnv(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return DEFAULT_PLACEMENT_DAILY_CAP;
  const trimmed = value.trim();
  if (!/^(?:0|[1-9][0-9]{0,4})$/.test(trimmed)) return undefined;
  const cap = Number(trimmed);
  return cap <= MAX_PLACEMENT_DAILY_CAP ? cap : undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Seconds to the next UTC midnight, rounded up, at least 1 (Retry-After, RFC 9110 10.2.3). */
export function retryAfterSeconds(now: Date): number {
  return Math.max(1, Math.ceil((DAY_MS - (now.getTime() % DAY_MS)) / 1000));
}

export function parsePlacementEvents(event: ApiEvent): PlacementEventsRequest | undefined {
  return parseBody(event, PlacementEventsRequestSchema, 'PlacementEventsRequest');
}

export interface PlacementOutcome {
  readonly result: ApiResult;
  readonly error?: string;
}

export async function postPlacementEvents(
  store: PlacementStore,
  config: PlacementConfig,
  user: UserId,
  input: PlacementEventsRequest,
  now: Date,
): Promise<PlacementOutcome> {
  if (config.dailyCap === undefined) return { result: empty(503), error: 'PlacementCapUnavailable' };
  const registered = await store.registeredPlacementIds();
  const counts = new Map<string, Partial<Record<PlacementEvent, number>>>();
  for (const item of input.items) {
    if (!registered.has(item.placement_id)) continue;
    const events = counts.get(item.placement_id) ?? {};
    events[item.event] = (events[item.event] ?? 0) + 1;
    counts.set(item.placement_id, events);
  }
  if (counts.size === 0) return { result: empty(204) };
  if ((await store.addPlacementEvents(user, counts, config.dailyCap)) === 'cap') {
    const result = empty(429);
    return { result: { ...result, headers: { ...result.headers, 'retry-after': String(retryAfterSeconds(now)) } }, error: 'PlacementCapReached' };
  }
  return { result: empty(204) };
}
