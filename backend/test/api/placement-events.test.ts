// POST /placement_events (M4-T16, ADR 0043): validation, the registry, silent
// drops of unregistered ids, the daily cap, nothing returned to an app user.
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLACEMENT_DAILY_CAP, placementCapFromEnv } from '../../src/api/placement-events.ts';
import type { PlacementStore } from '../../src/api/placement-events.ts';
import { CorruptItemError, WriteConflictError } from '../../src/repository/index.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';

class FakePlacements implements PlacementStore {
  public registry = new Set(['roaster_shelf', 'affiliate_card']);
  public readonly writes: { user: string; counts: Record<string, Record<string, number>> }[] = [];
  public readonly used = new Map<string, number>();
  public registryReads = 0;

  public registeredPlacementIds(): Promise<ReadonlySet<string>> {
    this.registryReads += 1;
    return Promise.resolve(this.registry);
  }

  public addPlacementEvents(user: { value: string }, counts: ReadonlyMap<string, Readonly<Record<string, number | undefined>>>, cap: number): Promise<'stored' | 'cap'> {
    const total = [...counts.values()].reduce((sum, events) => sum + Object.values(events).reduce<number>((a, n) => a + (n ?? 0), 0), 0);
    const used = this.used.get(user.value) ?? 0;
    if (used + total > cap) return Promise.resolve('cap');
    this.used.set(user.value, used + total);
    this.writes.push({ user: user.value, counts: Object.fromEntries([...counts].map(([id, events]) => [id, Object.fromEntries(Object.entries(events).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])))])) });
    return Promise.resolve('stored');
  }
}

const item = (placement_id: string, event = 'shown'): Record<string, string> => ({ placement_id, event });
const body = (items: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({ vocabulary_version: 5, items, ...extra });

function setup(config?: { dailyCap: number | undefined }): { h: ReturnType<typeof harness>; placements: FakePlacements } {
  const placements = new FakePlacements();
  return { h: harness({ placements, ...(config === undefined ? {} : { placementConfig: config }) }), placements };
}

describe('POST /placement_events', () => {
  it('counts a batch per placement and event; 204 with no body', async () => {
    const { h, placements } = setup();
    const response = await h.call('POST', '/placement_events', { json: body([item('roaster_shelf'), item('roaster_shelf'), item('roaster_shelf', 'tapped'), item('affiliate_card', 'opened_in_store')]) });
    expect(response.status).toBe(204);
    expect(response.result.body).toBeUndefined();
    expect(placements.writes).toEqual([{ user: ALICE_SUB, counts: { roaster_shelf: { shown: 2, tapped: 1 }, affiliate_card: { opened_in_store: 1 } } }]);
    expect(h.logs.at(-1)).toEqual({ operation: 'postPlacementEvents', status: 204, request_id: 'request-1' });
  });

  it('unregistered placement ids are accepted silently with no write', async () => {
    const { h, placements } = setup();
    expect((await h.call('POST', '/placement_events', { json: body([item('not_registered_x')]) })).status).toBe(204);
    expect(placements.writes).toEqual([]);
    expect((await h.call('POST', '/placement_events', { json: body([item('not_registered_x'), item('roaster_shelf')]) })).status).toBe(204);
    expect(placements.writes).toEqual([{ user: ALICE_SUB, counts: { roaster_shelf: { shown: 1 } } }]);
  });

  it('an empty registry accepts and writes nothing', async () => {
    const { h, placements } = setup();
    placements.registry = new Set();
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) })).status).toBe(204);
    expect(placements.writes).toEqual([]);
  });

  it('20 items pass, 21 and 0 are 400 and read nothing', async () => {
    const { h, placements } = setup();
    expect((await h.call('POST', '/placement_events', { json: body(Array.from({ length: 20 }, () => item('roaster_shelf'))) })).status).toBe(204);
    placements.registryReads = 0;
    expect((await h.call('POST', '/placement_events', { json: body(Array.from({ length: 21 }, () => item('roaster_shelf'))) })).status).toBe(400);
    expect((await h.call('POST', '/placement_events', { json: body([]) })).status).toBe(400);
    expect(placements.registryReads).toBe(0);
  });

  it.each([
    ['an unknown event id', body([item('roaster_shelf', 'clicked')])],
    ['an upper-case placement id', body([item('Roaster_Shelf')])],
    ['a placement id that is too short', body([item('ab')])],
    ['a placement id with a dash', body([item('roaster-shelf')])],
    ['a count in the item', body([{ ...item('roaster_shelf'), count: 5 }])],
    ['a user id in the item', body([{ ...item('roaster_shelf'), user_id: ALICE_SUB }])],
    ['a user id in the body', body([item('roaster_shelf')], { user_id: ALICE_SUB })],
    ['a timestamp in the body', body([item('roaster_shelf')], { at: '2026-11-25T10:00:00.000Z' })],
    ['no vocabulary version', { items: [item('roaster_shelf')] }],
    ['items that are not an array', body('roaster_shelf' as unknown as unknown[])],
  ])('%s is 400 and writes nothing', async (_name, json) => {
    const { h, placements } = setup();
    expect((await h.call('POST', '/placement_events', { json })).status).toBe(400);
    expect(placements.writes).toEqual([]);
  });

  it('a query string, no body, a wrong content type and bad JSON are 400', async () => {
    const { h } = setup();
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]), query: 'a=1' })).status).toBe(400);
    expect((await h.call('POST', '/placement_events', {})).status).toBe(400);
    expect((await h.call('POST', '/placement_events', { body: '{', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect((await h.call('POST', '/placement_events', { body: JSON.stringify(body([item('roaster_shelf')])), headers: { 'content-type': 'text/plain' } })).status).toBe(400);
  });

  it('no token is 401; the user is the token subject, never the body or a header', async () => {
    const { h, placements } = setup();
    expect((await h.call('POST', '/placement_events', { sub: null, json: body([item('roaster_shelf')]) })).status).toBe(401);
    expect(placements.writes).toEqual([]);
    await h.call('POST', '/placement_events', { sub: BOB_SUB, json: body([item('roaster_shelf')]), headers: { 'x-user-id': ALICE_SUB } });
    expect(placements.writes.map((write) => write.user)).toEqual([BOB_SUB]);
  });

  it('no route returns counters: the other methods are 404', async () => {
    const { h } = setup();
    await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) });
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) expect((await h.call(method, '/placement_events')).status).toBe(404);
    expect((await h.call('GET', '/placement_events/roaster_shelf')).status).toBe(404);
  });
});

describe('the daily cap', () => {
  it('at the cap: the batch that fits is 204, the next is 429 with retry-after and nothing written', async () => {
    const { h, placements } = setup({ dailyCap: 3 });
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf'), item('roaster_shelf'), item('roaster_shelf')]) })).status).toBe(204);
    const over = await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) });
    expect(over.status).toBe(429);
    expect(over.result.body).toBeUndefined();
    expect(Number(over.result.headers?.['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(placements.writes).toHaveLength(1);
    expect(h.logs.at(-1)).toEqual({ operation: 'postPlacementEvents', status: 429, request_id: 'request-1', error: 'PlacementCapReached' });
    // Another user has their own cap.
    expect((await h.call('POST', '/placement_events', { sub: BOB_SUB, json: body([item('roaster_shelf')]) })).status).toBe(204);
  });

  it('retry-after is the whole seconds to the next UTC midnight (injected clock)', async () => {
    const placements = new FakePlacements();
    const h = harness({ placements, placementConfig: { dailyCap: 0 }, now: () => new Date('2026-11-25T23:59:58.000Z') });
    const response = await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) });
    expect(response.status).toBe(429);
    expect(response.result.headers?.['retry-after']).toBe('2');
  });

  it('an invalid cap setting fails closed with 503 and nothing is read or written', async () => {
    const { h, placements } = setup({ dailyCap: undefined });
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) })).status).toBe(503);
    expect(placements.writes).toEqual([]);
    expect(placements.registryReads).toBe(0);
  });

  it('the setting: default, a plain integer, anything else invalid', () => {
    expect(placementCapFromEnv(undefined)).toBe(DEFAULT_PLACEMENT_DAILY_CAP);
    expect(placementCapFromEnv(' ')).toBe(DEFAULT_PLACEMENT_DAILY_CAP);
    expect(placementCapFromEnv('0')).toBe(0);
    expect(placementCapFromEnv('250')).toBe(250);
    for (const bad of ['-1', '1.5', '01', 'abc', '10001', '1e3']) expect(placementCapFromEnv(bad)).toBeUndefined();
  });
});

describe('a corrupt registry', () => {
  it('is 500 with the error class in the log and nothing written', async () => {
    const placements = new FakePlacements();
    placements.registeredPlacementIds = () => Promise.reject(new CorruptItemError('stored placement registry is invalid'));
    const h = harness({ placements });
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) })).status).toBe(500);
    expect(h.logs.at(-1)).toEqual({ operation: 'postPlacementEvents', status: 500, request_id: 'request-1', error: 'CorruptItemError', fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) });
    expect(placements.writes).toEqual([]);
  });
});

describe('without the placement store', () => {
  it('answers 500 with a fixed code', async () => {
    const h = harness();
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) })).status).toBe(500);
    expect(h.logs.at(-1)?.error).toBe('PlacementsUnavailable');
  });
});

describe('a counter write that keeps racing (M19-T24)', () => {
  it('is 503 with the error class, never 500, and the router does not repeat it again', async () => {
    const placements = new FakePlacements();
    let calls = 0;
    placements.addPlacementEvents = () => {
      calls += 1;
      return Promise.reject(new WriteConflictError('a concurrent transaction wrote the same item'));
    };
    const h = harness({ placements, retryDelayMs: () => 0 });
    expect((await h.call('POST', '/placement_events', { json: body([item('roaster_shelf')]) })).status).toBe(503);
    expect(calls).toBe(1);
    expect(h.logs.at(-1)).toEqual({ operation: 'postPlacementEvents', status: 503, request_id: 'request-1', error: 'WriteConflictError' });
  });
});
