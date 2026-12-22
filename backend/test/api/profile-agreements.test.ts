// PUT and GET /profile: the three sharing answers, the offers answer, the AI-terms answer, their versions and the
// server-set dates (ADR 0112, 0113, 0114), against the in-memory store with a fixed clock.
import { describe, expect, it } from 'vitest';
import { ProfileSchema } from '../../src/generated/contract.ts';
import { userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';

const ALICE = verifiedUserId(ALICE_SUB);
const START = new Date('2026-12-22T09:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number): string => new Date(START.getTime() + ms).toISOString();

function world(on = true) {
  const store = new FakeStore();
  store.now = new Date(START);
  const h = harness({ store, now: () => new Date(store.now), sharingOn: () => Promise.resolve(on) });
  return Object.assign(h, {
    at(ms: number) {
      store.now = new Date(START.getTime() + ms);
    },
    stored: () => store.profiles.get(userPk(ALICE))?.consent,
  });
}

const consent = (extra: Record<string, unknown> = {}): { locale: string; consent: Record<string, unknown> } => ({ locale: 'en', consent: { contribute_to_aggregates: false, ...extra } });
const ALL = { contribute_to_aggregates: true, contribute_shelf_statistics: true, contribute_roaster_talks: true, offers: true, ai_coach: true, agreements_version: 3, ai_terms_version: 2 };

describe('switch on: the answers and the dates', () => {
  it('a first write stores the answers and versions, the server sets both dates and the answer carries the agreements object', async () => {
    const w = world();
    const put = await w.call('PUT', '/profile', { json: consent(ALL) });
    expect(put.status).toBe(200);
    expect(ProfileSchema.parse(put.body)).toMatchObject({
      consent: ALL,
      agreements: { answered_at: iso(0), ai_terms_at: iso(0), agreements_version: 3, ai_terms_version: 2 },
    });
    const got = ProfileSchema.parse((await w.call('GET', '/profile')).body);
    expect(got.agreements).toEqual({ answered_at: iso(0), ai_terms_at: iso(0), agreements_version: 3, ai_terms_version: 2 });
  });

  it('answers that are left out are false: roaster talks, offers and the shelf answer, and no version is stored', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: consent(ALL) });
    w.at(HOUR);
    const put = await w.call('PUT', '/profile', { json: consent() });
    expect(ProfileSchema.parse(put.body).consent).toEqual({
      contribute_to_aggregates: false,
      contribute_shelf_statistics: false,
      contribute_roaster_talks: false,
      offers: false,
      // The AI-terms answer and its version go together and are kept when left out (an older build).
      ai_coach: true,
      ai_terms_version: 2,
    });
    expect(w.stored()).toMatchObject({ contribute_roaster_talks: false, offers: false, contribute_shelf_statistics: false });
    expect(w.stored()).not.toHaveProperty('agreements_version');
  });

  it('a first write that leaves every answer out stores false for each and dates nothing', async () => {
    const w = world();
    const put = await w.call('PUT', '/profile', { json: consent() });
    expect(ProfileSchema.parse(put.body)).toMatchObject({ consent: { contribute_roaster_talks: false, offers: false }, agreements: {} });
  });

  it('a first answer of no to everything with a text version still counts as an answer and is dated', async () => {
    const w = world();
    const put = await w.call('PUT', '/profile', { json: consent({ agreements_version: 1 }) });
    expect(ProfileSchema.parse(put.body).agreements).toEqual({ answered_at: iso(0), agreements_version: 1 });
  });

  it('changing one answer moves answered_at and leaves ai_terms_at; changing ai_coach does the reverse', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: consent(ALL) });
    w.at(HOUR);
    const roaster = await w.call('PUT', '/profile', { json: consent({ ...ALL, contribute_roaster_talks: false }) });
    expect(ProfileSchema.parse(roaster.body).agreements).toMatchObject({ answered_at: iso(HOUR), ai_terms_at: iso(0) });
    w.at(2 * HOUR);
    const ai = await w.call('PUT', '/profile', { json: consent({ ...ALL, contribute_roaster_talks: false, ai_coach: false }) });
    expect(ProfileSchema.parse(ai.body).agreements).toMatchObject({ answered_at: iso(HOUR), ai_terms_at: iso(2 * HOUR) });
    w.at(3 * HOUR);
    const version = await w.call('PUT', '/profile', { json: consent({ ...ALL, contribute_roaster_talks: false, ai_coach: false, ai_terms_version: 4, agreements_version: 5 }) });
    expect(ProfileSchema.parse(version.body).agreements).toEqual({ answered_at: iso(3 * HOUR), ai_terms_at: iso(3 * HOUR), agreements_version: 5, ai_terms_version: 4 });
  });

  it('each of the four answers moves answered_at on its own', async () => {
    for (const flag of ['contribute_to_aggregates', 'contribute_shelf_statistics', 'contribute_roaster_talks', 'offers']) {
      const w = world();
      await w.call('PUT', '/profile', { json: consent({ ...ALL, [flag]: false }) });
      w.at(HOUR);
      const put = await w.call('PUT', '/profile', { json: consent({ ...ALL, [flag]: true }) });
      expect(ProfileSchema.parse(put.body).agreements?.answered_at, flag).toBe(iso(HOUR));
    }
  });

  it('a replayed PUT and a locale change keep both dates', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: consent(ALL) });
    w.at(5 * HOUR);
    const replay = await w.call('PUT', '/profile', { json: consent(ALL) });
    expect(ProfileSchema.parse(replay.body).agreements).toMatchObject({ answered_at: iso(0), ai_terms_at: iso(0) });
    const locale = await w.call('PUT', '/profile', { json: { ...consent(ALL), locale: 'de' } });
    expect(ProfileSchema.parse(locale.body).agreements).toMatchObject({ answered_at: iso(0), ai_terms_at: iso(0) });
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).agreements).toMatchObject({ answered_at: iso(0), ai_terms_at: iso(0) });
  });

  it('the answer of a PUT and a later GET agree', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: consent(ALL) });
    w.at(HOUR);
    const put = ProfileSchema.parse((await w.call('PUT', '/profile', { json: consent({ ...ALL, offers: false }) })).body);
    const got = ProfileSchema.parse((await w.call('GET', '/profile')).body);
    expect(got.agreements).toEqual(put.agreements);
    expect(got.consent).toEqual(put.consent);
  });
});

describe('the dates and the user id are never taken from the request', () => {
  it.each([
    ['an agreements object at the top level', { ...consent(), agreements: { answered_at: '2020-01-01T00:00:00.000Z' } }],
    ['an empty agreements object', { ...consent(), agreements: {} }],
    ['answered_at at the top level', { ...consent(), answered_at: '2020-01-01T00:00:00.000Z' }],
    ['ai_terms_at at the top level', { ...consent(), ai_terms_at: '2020-01-01T00:00:00.000Z' }],
    ['answered_at inside consent', consent({ answered_at: '2020-01-01T00:00:00.000Z' })],
    ['ai_terms_at inside consent', consent({ ai_terms_at: '2020-01-01T00:00:00.000Z' })],
    ['agreements inside consent', consent({ agreements: { answered_at: '2020-01-01T00:00:00.000Z' } })],
    ['a user id at the top level', { ...consent(), user_id: BOB_SUB }],
    ['a sub at the top level', { ...consent(), sub: BOB_SUB }],
    ['a user id inside consent', consent({ user_id: BOB_SUB })],
  ])('%s is 400 and stores nothing', async (_name, json) => {
    for (const on of [true, false]) {
      const w = world(on);
      const put = await w.call('PUT', '/profile', { json });
      expect(put.status).toBe(400);
      expect(await w.store.getProfileRecord(ALICE)).toBeUndefined();
    }
  });

  it.each([
    ['0', 0],
    ['1001', 1001],
    ['1.5', 1.5],
    ['a string', '3'],
    ['null', null],
    ['true', true],
  ])('a version of %s is 400', async (_name, version) => {
    const w = world();
    expect((await w.call('PUT', '/profile', { json: consent({ agreements_version: version }) })).status).toBe(400);
    expect((await w.call('PUT', '/profile', { json: consent({ ai_terms_version: version }) })).status).toBe(400);
    expect(await w.store.getProfileRecord(ALICE)).toBeUndefined();
  });

  it.each(['contribute_roaster_talks', 'offers'])('%s that is not a boolean is 400', async (flag) => {
    const w = world();
    for (const bad of ['yes', 1, null]) expect((await w.call('PUT', '/profile', { json: consent({ [flag]: bad }) })).status).toBe(400);
  });

  it('the dates and answers belong to the token: another user sees nothing of them', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: consent(ALL) });
    expect((await w.call('GET', '/profile', { sub: BOB_SUB })).status).toBe(404);
    const bob = await w.call('PUT', '/profile', { sub: BOB_SUB, json: consent() });
    expect(ProfileSchema.parse(bob.body).agreements).toEqual({});
    expect(ProfileSchema.parse((await w.call('GET', '/profile')).body).agreements).toMatchObject({ answered_at: iso(0) });
  });
});

describe('switch off (or absent): the route is as before', () => {
  it.each([false, undefined])('no agreements object in the answer of PUT or GET (switch %s)', async (state) => {
    const w = state === undefined ? Object.assign(harness({ store: new FakeStore() }), { stored: () => undefined }) : world(false);
    const put = await w.call('PUT', '/profile', { json: consent(ALL) });
    expect(put.status).toBe(200);
    expect(put.body).not.toHaveProperty('agreements');
    expect(put.body).not.toHaveProperty('sharing');
    const got = (await w.call('GET', '/profile')).body as Record<string, unknown>;
    expect(got).not.toHaveProperty('agreements');
    expect(ProfileSchema.parse(got).consent).toMatchObject(ALL);
  });

  it('a body of the old shape (contribute_to_aggregates only) answers as before, with the two new answers false', async () => {
    const w = world(false);
    const put = await w.call('PUT', '/profile', { json: { locale: 'en', consent: { contribute_to_aggregates: true } } });
    expect(put.body).toEqual({ locale: 'en', consent: { contribute_to_aggregates: true, contribute_shelf_statistics: false, contribute_roaster_talks: false, offers: false } });
  });
});

describe('account deletion', () => {
  it('removes the answers, the versions and both dates with the profile', async () => {
    const w = world();
    await w.call('PUT', '/profile', { json: consent(ALL) });
    expect(w.store.profileMeta.get(userPk(ALICE))).toMatchObject({ answeredAt: iso(0), aiTermsAt: iso(0) });
    await w.store.deleteUserPartition(ALICE);
    expect(w.store.profiles.has(userPk(ALICE))).toBe(false);
    expect(w.store.profileMeta.has(userPk(ALICE))).toBe(false);
    expect(await w.store.getProfileRecord(ALICE)).toBeUndefined();
  });
});
