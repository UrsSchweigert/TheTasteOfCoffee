// Entitlement on the profile routes and the paid-route guard (M4-T8, ADR 0046
// points 1 and 6), against the in-memory store with a fixed clock.
import { describe, expect, it } from 'vitest';
import { requirePaid } from '../../src/api/paid.ts';
import { userIdFromEvent } from '../../src/auth/user-id.ts';
import { EntitlementSchema, ProfileSchema } from '../../src/generated/contract.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, apiEvent, harness } from './helpers.ts';

const ALICE = verifiedUserId(ALICE_SUB);
const BOB = verifiedUserId(BOB_SUB);
const PROFILE = { locale: 'en', consent: { contribute_to_aggregates: true } } as const;
const START = new Date('2026-11-25T12:00:00.000Z');
const DAY = 86_400_000;
const SUBSCRIPTION: StoredSubscription = { product_id: 'explore_annual', expires_at: '2027-11-25T12:00:00.000Z', source: 'apple_transaction', environment: 'production' };

/** A harness whose clock (store.now and the entitlement clock) is `clock.now`. */
function world() {
  const store = new FakeStore();
  store.now = new Date(START);
  const h = harness({ store, now: () => new Date(store.now) });
  return Object.assign(h, {
    at(ms: number) {
      store.now = new Date(START.getTime() + ms);
    },
  });
}

describe('GET /profile', () => {
  it('returns the computed entitlement, which starts at the first PUT', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: PROFILE });
    w.at(29 * DAY + 23 * 3_600_000);
    const trial = ProfileSchema.parse((await w.call('GET', '/profile')).body);
    expect(trial.entitlement).toEqual({ state: 'trial', trial_ends_on: '2026-12-25' });
    w.at(30 * DAY);
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).entitlement?.state).toBe('free');
  });

  it('shows a subscription and lets it win over the trial', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: PROFILE });
    w.store.profileMeta.set(userPk(ALICE), { ...w.store.profileMeta.get(userPk(ALICE)), subscription: SUBSCRIPTION });
    const entitlement = EntitlementSchema.parse(((await w.call('GET', '/profile')).body as { entitlement: unknown }).entitlement);
    expect(entitlement).toEqual({ state: 'subscribed', trial_ends_on: '2026-12-25', expires_on: '2027-11-25', subscription: SUBSCRIPTION });
  });

  it('is the caller’s own: Bob’s subscription is not Alice’s entitlement', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: PROFILE });
    await w.call('PUT', '/profile', { sub: BOB_SUB, json: PROFILE });
    w.store.profileMeta.set(userPk(BOB), { ...w.store.profileMeta.get(userPk(BOB)), subscription: SUBSCRIPTION });
    w.at(60 * DAY);
    const alice = ProfileSchema.parse((await w.call('GET', '/profile')).body);
    const bob = ProfileSchema.parse((await w.call('GET', '/profile', { sub: BOB_SUB })).body);
    expect(alice.entitlement?.state).toBe('free');
    expect(bob.entitlement?.state).toBe('subscribed');
  });
});

describe('PUT /profile', () => {
  it('keeps the subscription fields and the creation time of a profile with an active subscription', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: PROFILE });
    const created = w.store.profileMeta.get(userPk(ALICE))?.createdAt;
    expect(created).toBe(START.toISOString());
    w.store.profileMeta.set(userPk(ALICE), { createdAt: created, subscription: SUBSCRIPTION });
    w.at(5 * DAY);
    const replaced = { locale: 'de', consent: { contribute_to_aggregates: false } };
    const put = await w.call('PUT', '/profile', { json: replaced });
    expect(put.body).toEqual({ ...replaced, consent: { ...replaced.consent, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
    // The answer of the sharing text changed (true to false), so the server dated it; the subscription and creation time are untouched.
    expect(w.store.profileMeta.get(userPk(ALICE))).toEqual({ createdAt: created, subscription: SUBSCRIPTION, answeredAt: new Date(START.getTime() + 5 * DAY).toISOString() });
    const got = ProfileSchema.parse((await w.call('GET', '/profile')).body);
    expect(got).toMatchObject({ ...replaced, entitlement: { state: 'subscribed', subscription: SUBSCRIPTION } });
  });

  it('does not restart the trial: the creation time is set once', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: PROFILE });
    w.at(20 * DAY);
    await w.call('PUT', '/profile', { json: PROFILE });
    w.at(31 * DAY);
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).entitlement?.state).toBe('free');
  });

  it('refuses a creation time, a subscription and an entitlement in the body', async () => {
    const w = world();
    for (const extra of [{ createdAt: '2020-01-01T00:00:00.000Z' }, { created_at: '2020-01-01T00:00:00.000Z' }, { subscription: SUBSCRIPTION }, { entitlement: { state: 'subscribed' } }]) {
      expect((await w.call('PUT', '/profile', { json: { ...PROFILE, ...extra } })).status).toBe(400);
    }
    expect(w.store.profiles.size).toBe(0);
    expect(w.store.profileMeta.size).toBe(0);
  });
});

describe('requirePaid', () => {
  const NOW = new Date('2026-12-20T00:00:00.000Z');

  function store(): FakeStore {
    const s = new FakeStore();
    s.now = new Date('2026-11-25T12:00:00.000Z');
    return s;
  }

  async function register(s: FakeStore, user: typeof ALICE): Promise<void> {
    await s.putProfile(user, PROFILE);
  }

  it('lets trial and subscribed through', async () => {
    const s = store();
    await register(s, ALICE);
    expect(await requirePaid(s, ALICE, NOW)).toBeUndefined();
    await register(s, BOB);
    s.profileMeta.set(userPk(BOB), { createdAt: '2025-01-01T00:00:00.000Z', subscription: SUBSCRIPTION });
    expect(await requirePaid(s, BOB, NOW)).toBeUndefined();
  });

  it('answers 403 entitlement_required with no body for free and expired', async () => {
    const s = store();
    await register(s, ALICE);
    const late = new Date('2027-01-01T00:00:00.000Z');
    const free = await requirePaid(s, ALICE, late);
    expect(free?.result.statusCode).toBe(403);
    expect(free?.result.body).toBeUndefined();
    expect(free?.error).toBe('entitlement_required');
    s.profileMeta.set(userPk(ALICE), { createdAt: s.now.toISOString(), subscription: { ...SUBSCRIPTION, expires_at: '2026-12-05T00:00:00.000Z' } });
    const expired = await requirePaid(s, ALICE, late);
    expect(expired?.result).toEqual(free?.result);
    // A revoked record with a future expiry is not paid either.
    s.profileMeta.set(userPk(ALICE), { createdAt: s.now.toISOString(), subscription: { ...SUBSCRIPTION, revoked_at: '2026-12-01T00:00:00.000Z' } });
    expect((await requirePaid(s, ALICE, late))?.result.statusCode).toBe(403);
  });

  it('answers 403 for a user with no profile', async () => {
    expect((await requirePaid(store(), ALICE, NOW))?.result.statusCode).toBe(403);
  });

  it('judges the token’s user only: a body or query user id changes nothing', async () => {
    const s = store();
    await register(s, ALICE);
    s.profileMeta.set(userPk(ALICE), { createdAt: s.now.toISOString(), subscription: SUBSCRIPTION });
    // Bob's token, Alice's sub in the body and in the query: the guard sees Bob only.
    const event = apiEvent('POST', '/paid', { sub: BOB_SUB, json: { sub: ALICE_SUB, user_id: ALICE_SUB }, query: `sub=${ALICE_SUB}&user_id=${ALICE_SUB}` });
    const user = userIdFromEvent(event);
    expect(user).toBeDefined();
    if (user === undefined) return;
    expect((await requirePaid(s, user, NOW))?.result.statusCode).toBe(403);
    // And Alice's token is judged as Alice even if the body names Bob.
    const own = userIdFromEvent(apiEvent('POST', '/paid', { sub: ALICE_SUB, json: { sub: BOB_SUB } }));
    if (own === undefined) throw new Error('no user');
    expect(await requirePaid(s, own, NOW)).toBeUndefined();
  });

  it('lets a store failure propagate (the router answers 500, never a free pass)', async () => {
    const failing = { getProfileRecord: () => Promise.reject(new Error('down')) };
    await expect(requirePaid(failing, ALICE, NOW)).rejects.toThrow('down');
  });
});
