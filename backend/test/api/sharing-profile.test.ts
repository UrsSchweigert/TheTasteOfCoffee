// PUT and GET /profile under the sharing switch (ADR 0102), against the in-memory store with a fixed clock.
import { describe, expect, it } from 'vitest';
import { ProfileSchema } from '../../src/generated/contract.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';

const ALICE = verifiedUserId(ALICE_SUB);
const START = new Date('2026-11-25T12:00:00.000Z');
const DAY = 86_400_000;
const SUBSCRIPTION: StoredSubscription = { product_id: 'explore_annual', expires_at: '2027-11-25T12:00:00.000Z', source: 'apple_transaction', environment: 'production' };
const plain = { locale: 'en', consent: { contribute_to_aggregates: false } };
const optOut = { locale: 'en', consent: { contribute_to_aggregates: false, sharing_opt_out: true } };
const optIn = { locale: 'en', consent: { contribute_to_aggregates: false, sharing_opt_out: false } };

function world(on = true) {
  const store = new FakeStore();
  store.now = new Date(START);
  const h = harness({ store, now: () => new Date(store.now), sharingOn: () => Promise.resolve(on) });
  return Object.assign(h, {
    at(ms: number) {
      store.now = new Date(START.getTime() + ms);
    },
    subscribe(user = ALICE, subscription: StoredSubscription = SUBSCRIPTION) {
      store.profileMeta.set(userPk(user), { ...store.profileMeta.get(userPk(user)), subscription });
    },
    stored: () => store.profiles.get(userPk(ALICE))?.consent,
  });
}

describe('switch on: PUT /profile', () => {
  it('a subscribed person may opt out and the answer says so; the write touches the profile only', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    w.subscribe();
    const put = await w.call('PUT', '/profile', { json: optOut });
    expect(put.status).toBe(200);
    expect(ProfileSchema.parse(put.body)).toMatchObject({ consent: { sharing_opt_out: true }, sharing: { opt_out_available: true, counts_in_aggregates: false } });
    expect(w.stored()?.sharing_opt_out).toBe(true);
    // Aggregates are rebuilt by the nightly job only (see nightly-sharing.test.ts): the route reads and writes the profile.
    expect(w.store.calls.filter((call) => !['getProfileRecord', 'putProfile'].includes(call))).toEqual([]);
  });

  it('a failing read after the write cannot turn a stored opt-out into a 500: the one read is before the write', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    w.subscribe();
    let reads = 0;
    const read = w.store.getProfileRecord.bind(w.store);
    w.store.getProfileRecord = (user) => (++reads === 1 ? read(user) : Promise.reject(new Error('down')));
    const put = await w.call('PUT', '/profile', { json: optOut });
    expect(put.status).toBe(200);
    expect(ProfileSchema.parse(put.body).sharing).toEqual({ opt_out_available: true, counts_in_aggregates: false });
    expect(w.stored()?.sharing_opt_out).toBe(true);
    expect(reads).toBe(1);
  });

  it('answers 403 with no body for a true from a free, trial or expired person, and stores nothing', async () => {
    const w = world();
    // First write ever: the trial has just started, so the person is in the trial.
    const first = await w.call('PUT', '/profile', { json: optOut });
    expect(first.status).toBe(403);
    expect(first.result.body).toBeUndefined();
    expect(w.store.profiles.size).toBe(0);
    await w.call('PUT', '/profile', { json: plain });
    expect((await w.call('PUT', '/profile', { json: optOut })).status).toBe(403);
    expect(w.stored()?.sharing_opt_out).toBeUndefined();
    // Free after the trial.
    w.at(31 * DAY);
    expect((await w.call('PUT', '/profile', { json: optOut })).status).toBe(403);
    // Expired.
    w.subscribe(ALICE, { ...SUBSCRIPTION, expires_at: '2026-12-01T00:00:00.000Z' });
    expect((await w.call('PUT', '/profile', { json: optOut })).status).toBe(403);
    expect(w.stored()?.sharing_opt_out).toBeUndefined();
    expect(w.logs.at(-1)).toMatchObject({ operation: 'putProfile', status: 403, error: 'entitlement_required' });
  });

  it('a false is always accepted, also from a free person', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    w.at(31 * DAY);
    const put = await w.call('PUT', '/profile', { json: optIn });
    expect(put.status).toBe(200);
    expect(ProfileSchema.parse(put.body).sharing).toEqual({ opt_out_available: false, counts_in_aggregates: true });
    expect(w.stored()?.sharing_opt_out).toBe(false);
  });

  it('a write without the field keeps the stored value, and a replayed PUT answers the same', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    w.subscribe();
    await w.call('PUT', '/profile', { json: optOut });
    const first = await w.call('PUT', '/profile', { json: { locale: 'de', consent: { contribute_to_aggregates: true } } });
    expect(w.stored()).toMatchObject({ contribute_to_aggregates: true, sharing_opt_out: true });
    const again = await w.call('PUT', '/profile', { json: { locale: 'de', consent: { contribute_to_aggregates: true } } });
    expect(again.body).toEqual(first.body);
    expect(ProfileSchema.parse(again.body).sharing).toEqual({ opt_out_available: true, counts_in_aggregates: false });
    const replay = await w.call('PUT', '/profile', { json: optOut });
    expect(replay.status).toBe(200);
    expect(w.stored()?.sharing_opt_out).toBe(true);
  });

  it('a lapsed opted-out person counts again with no write, and the stored flag stays', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    w.subscribe(ALICE, { ...SUBSCRIPTION, expires_at: '2027-01-01T00:00:00.000Z' });
    await w.call('PUT', '/profile', { json: optOut });
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).sharing).toEqual({ opt_out_available: true, counts_in_aggregates: false });
    w.at(60 * DAY);
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).sharing).toEqual({ opt_out_available: false, counts_in_aggregates: true });
    expect(w.stored()?.sharing_opt_out).toBe(true);
    // A new opt-out is refused until the person subscribes again.
    expect((await w.call('PUT', '/profile', { json: optOut })).status).toBe(403);
  });

  it('a body with an entitlement or a sharing object is 400 and stores nothing', async () => {
    const w = world();
    expect((await w.call('PUT', '/profile', { json: { ...plain, entitlement: { state: 'subscribed' } } })).status).toBe(400);
    expect((await w.call('PUT', '/profile', { json: { ...plain, sharing: { counts_in_aggregates: false, opt_out_available: true } } })).status).toBe(400);
    expect(w.store.profiles.size).toBe(0);
  });

  it('the decision is the caller’s own: Bob’s subscription does not let Alice opt out', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    await w.call('PUT', '/profile', { sub: BOB_SUB, json: plain });
    w.subscribe(verifiedUserId(BOB_SUB));
    w.at(31 * DAY);
    expect((await w.call('PUT', '/profile', { json: optOut })).status).toBe(403);
    expect((await w.call('PUT', '/profile', { sub: BOB_SUB, json: optOut })).status).toBe(200);
    expect(w.stored()?.sharing_opt_out).toBeUndefined();
  });

  it('a failing store read on the opt-out check is 500 and stores nothing', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    w.store.getProfileRecord = () => Promise.reject(new Error('down'));
    expect((await w.call('PUT', '/profile', { json: optOut })).status).toBe(500);
    expect(w.stored()?.sharing_opt_out).toBeUndefined();
  });
});

describe('switch on: GET /profile', () => {
  it('carries the computed sharing object for every state', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: plain });
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).sharing).toEqual({ opt_out_available: false, counts_in_aggregates: true });
    w.subscribe();
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).sharing).toEqual({ opt_out_available: true, counts_in_aggregates: true });
  });
});

describe('switch off (or absent): as before', () => {
  it.each([false, undefined])('no sharing object, no refusal, the flag is stored and never used (switch %s)', async (state) => {
    const w = state === undefined ? Object.assign(harness({ store: new FakeStore() }), { stored: () => undefined }) : world(false);
    await w.call('PUT', '/profile', { json: plain });
    const put = await w.call('PUT', '/profile', { json: optOut });
    expect(put.status).toBe(200);
    expect(put.body).toEqual({ ...optOut, consent: { ...optOut.consent, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    const got = (await w.call('GET', '/profile')).body as Record<string, unknown>;
    expect(got).not.toHaveProperty('sharing');
    expect(got).toMatchObject({ consent: { sharing_opt_out: true } });
  });
});
