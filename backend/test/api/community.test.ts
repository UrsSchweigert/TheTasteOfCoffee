// GET /beans/{bean_id}/community (M4-T11; docs/04 F4; ADR 0046 points 3 to 6;
// ADR 0035 point 10; CLAUDE.md invariants 3 and 4). The router and the route on
// the in-memory store, with the real AggregateRepository and readAggregate on an
// in-memory table, and a fixed clock.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_AGE_DAYS, MIN_RATERS } from '../../src/aggregation/config.ts';
import type { AggregateItem } from '../../src/aggregation/rebuild/types.ts';
import { MAX_NOTES } from '../../src/api/community.ts';
import { CommunitySchema, FlavourNoteSchema, MethodSchema } from '../../src/generated/contract.ts';
import type { Community, Method } from '../../src/generated/contract.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { AggregateRepository, aggregateAllKey, userPk } from '../../src/repository/index.ts';
import type { BeanRecord } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { BEAN, BREWED_MS, OTHER_BEAN, RUN_DAY, aggItem, brewItem, profileItem, runNight, shelfItem, storedAggregate, sub, ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, brewBody, harness, shelfBody, withField } from './helpers.ts';
import type { Harness, RequestOptions, Response } from './helpers.ts';

const NOW = new Date(`${RUN_DAY}T12:00:00.000Z`);
const DAY = 86_400_000;
const PATH = `/beans/${BEAN}/community`;
const UNKNOWN = ulid(900);
const ALICE = verifiedUserId(ALICE_SUB);
const BOB = verifiedUserId(BOB_SUB);
const OLD = new Date(NOW.getTime() - 90 * DAY).toISOString();

type Entitlement = 'none' | 'free' | 'trial' | 'subscribed' | 'expired';

const LIVE: StoredSubscription = { product_id: 'explore_annual', expires_at: '2027-11-27T12:00:00.000Z', source: 'apple_transaction', environment: 'production' };
const LAPSED: StoredSubscription = { ...LIVE, expires_at: new Date(NOW.getTime() - 10 * DAY).toISOString() };

interface World extends Harness {
  readonly table: FakeTable;
  /** Sets the caller's profile for an entitlement state ('none': no profile at all). */
  entitle(state: Entitlement, sub?: string, consent?: boolean): void;
  /** Puts an aggregate item (all methods, or one method) into the table. */
  put(item: AggregateItem): void;
  /** A shelf entry of the bean for the caller, through the API. */
  shelf(beanId?: string, sub?: string): Promise<string>;
  /** A brew on a shelf entry, through the API; rated unless `rated` is false. */
  brew(shelfEntryId: string, rated?: boolean, sub?: string): Promise<string>;
  get(options?: RequestOptions, path?: string): Promise<Response>;
}

function beanRecord(beanId: string, status: BeanRecord['status']): BeanRecord {
  return {
    bean: { bean_id: beanId, vocabulary_version: 1, verified: status === 'verified', open_food_facts_match: false, picked_attributes: {}, operator_attributes: {} },
    status,
    createdAt: '2026-11-01T00:00:00.000Z',
  };
}

function world(options: { status?: BeanRecord['status']; withAggregates?: boolean } = {}): World {
  const store = new FakeStore();
  store.now = new Date(NOW);
  for (const bean of [BEAN, OTHER_BEAN]) {
    store.beans.add(bean);
    store.catalogue.set(bean, beanRecord(bean, bean === BEAN ? (options.status ?? 'verified') : 'verified'));
  }
  const table = new FakeTable();
  const aggregates = new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(NOW) });
  const h = harness({ store, now: () => new Date(NOW), ...(options.withAggregates === false ? {} : { aggregates }) });
  return Object.assign(h, {
    table,
    entitle(state: Entitlement, sub = ALICE_SUB, consent = true) {
      const pk = userPk(verifiedUserId(sub));
      if (state === 'none') {
        store.profiles.delete(pk);
        store.profileMeta.delete(pk);
        return;
      }
      store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: consent } });
      const createdAt = state === 'trial' ? new Date(NOW.getTime() - 5 * DAY).toISOString() : OLD;
      const subscription = state === 'subscribed' ? LIVE : state === 'expired' ? LAPSED : undefined;
      store.profileMeta.set(pk, { createdAt, ...(subscription === undefined ? {} : { subscription }) });
    },
    put(item: AggregateItem) {
      table.put(storedAggregate(item));
    },
    async shelf(beanId = BEAN, sub = ALICE_SUB) {
      const response = await h.call('POST', '/shelf', { sub, json: shelfBody({ bean_id: beanId }) });
      expect(response.status).toBe(201);
      return (response.body as { shelf_entry_id: string }).shelf_entry_id;
    },
    async brew(shelfEntryId: string, rated = true, sub = ALICE_SUB) {
      const body = rated ? brewBody(shelfEntryId) : withField(brewBody(shelfEntryId), 'rating', undefined);
      const response = await h.call('POST', '/brews', { sub, json: body });
      expect(response.status).toBe(201);
      return (response.body as { brew_id: string }).brew_id;
    },
    get(requestOptions: RequestOptions = {}, path = PATH) {
      return h.call('GET', path, requestOptions);
    },
  });
}

/** An all-methods item with `raters` overall and the given part rater counts (every part has data). */
function withParts(raters: number, parts: { buyAgain?: number; notes?: number; acidity?: number; body?: number; bitterness?: number }): AggregateItem {
  return aggItem({
    raters,
    over: {
      buy_again: { yes: 2 * 2520, no: 1 * 2520 },
      intensities: { acidity: { low: 2520, high: 2 * 2520 }, body: { medium: 3 * 2520 }, bitterness: { low: 2520, medium: 2520, high: 2520 } },
      notes: { berry: 3 * 2520, honey: 2520 },
      raters_by_part: {
        buy_again: parts.buyAgain ?? 0,
        notes: parts.notes ?? 0,
        intensities: { acidity: parts.acidity ?? 0, body: parts.body ?? 0, bitterness: parts.bitterness ?? 0 },
        histograms: {},
      },
    },
  });
}

const sortedKeys = (body: unknown): string[] => Object.keys(body as Record<string, unknown>).sort();
const community = (response: Response): Community => CommunitySchema.parse(response.body);

/** Words that would name a raw total, a count of cups, a run stamp or a part's rater count; none may appear in any body. */
const RAW = /sum|weighted|count|cups|run_day|histogram|raters_by_part|percent|tenths|denominator/i;

// ---------------------------------------------------------------------------

describe('the exact key set of each status (invariant 4: no field leaks below the threshold)', () => {
  it('ok, with every part served', async () => {
    const w = world();
    w.entitle('trial');
    w.put(withParts(9, { buyAgain: 5, notes: 5, acidity: 5, body: 5, bitterness: 5 }));
    w.put(aggItem({ method: 'v60', raters: MIN_RATERS }));
    const response = await w.get();
    expect(response.status).toBe(200);
    expect(sortedKeys(response.body)).toEqual(['buy_again_share', 'criteria', 'flavour_notes', 'intensities', 'methods', 'overall', 'raters', 'status', 'verified']);
    expect(community(response).status).toBe('ok');
    expect(response.result.body).not.toMatch(RAW);
  });

  it('ok, with every optional part withheld', async () => {
    const w = world();
    w.entitle('subscribed');
    w.put(withParts(5, {}));
    const response = await w.get();
    expect(sortedKeys(response.body)).toEqual(['criteria', 'overall', 'raters', 'status', 'verified']);
    expect(community(response).status).toBe('ok');
    expect(response.result.body).not.toMatch(RAW);
  });

  it('overall_only', async () => {
    const w = world();
    w.entitle('free');
    await w.brew(await w.shelf());
    w.put(withParts(7, { buyAgain: 7, notes: 7, acidity: 7, body: 7, bitterness: 7 }));
    w.put(aggItem({ method: 'v60', raters: 7 }));
    const response = await w.get();
    expect(response.body).toEqual({ status: 'overall_only', verified: true, overall: 4, raters: 7 });
    expect(sortedKeys(response.body)).toEqual(['overall', 'raters', 'status', 'verified']);
  });

  it.each<[string, Entitlement]>([
    ['trial', 'trial'],
    ['free with a rated brew', 'free'],
  ])('not_enough_ratings and not_available hold the status only (%s)', async (_name, state) => {
    const w = world();
    w.entitle(state);
    await w.brew(await w.shelf());
    w.put(withParts(MIN_RATERS - 1, { buyAgain: MIN_RATERS - 1, notes: MIN_RATERS - 1, acidity: MIN_RATERS - 1 }));
    const few = await w.get();
    expect(few.body).toEqual({ status: 'not_enough_ratings' });
    w.put({ ...withParts(9, { buyAgain: 9, notes: 9, acidity: 9 }), run_day: '2026-11-01' });
    const stale = await w.get();
    expect(stale.body).toEqual({ status: 'not_available' });
    for (const response of [few, stale]) {
      expect(sortedKeys(response.body)).toEqual(['status']);
      expect(response.result.body).not.toMatch(/\d/);
    }
  });
});

describe('boundaries at MIN_RATERS - 1, MIN_RATERS and MIN_RATERS + 1 raters', () => {
  it.each<[Entitlement, number, string]>([
    ['trial', MIN_RATERS - 1, 'not_enough_ratings'],
    ['trial', MIN_RATERS, 'ok'],
    ['trial', MIN_RATERS + 1, 'ok'],
    ['free', MIN_RATERS - 1, 'not_enough_ratings'],
    ['free', MIN_RATERS, 'overall_only'],
    ['free', MIN_RATERS + 1, 'overall_only'],
  ])('%s, %i distinct raters overall: %s', async (state, raters, status) => {
    const w = world();
    w.entitle(state);
    await w.brew(await w.shelf());
    w.put(aggItem({ raters }));
    const response = await w.get();
    expect(response.status).toBe(200);
    const body = community(response);
    expect(body.status).toBe(status);
    if (raters < MIN_RATERS) {
      expect(body).toEqual({ status: 'not_enough_ratings' });
    } else {
      expect(body.raters).toBe(raters);
      expect(body.overall).toBe(4);
    }
  });

  /** A part's own rater count, as the name of the part and the counts one short of the minimum and at it. */
  const PARTS = [
    ['buy_again_share', 'buyAgain'],
    ['flavour_notes', 'notes'],
    ['intensities.acidity', 'acidity'],
    ['intensities.body', 'body'],
    ['intensities.bitterness', 'bitterness'],
  ] as const;

  it.each(PARTS)('%s: withheld below MIN_RATERS raters of the part, served at and above it', async (part, field) => {
    const has = (body: Community): boolean => {
      const [top, sub] = part.split('.') as [keyof Community, string | undefined];
      const value = body[top];
      if (sub === undefined) return value !== undefined;
      return value !== undefined && typeof value === 'object' && sub in value;
    };
    for (const [count, served] of [[1, false], [MIN_RATERS - 1, false], [MIN_RATERS, true], [MIN_RATERS + 1, true]] as const) {
      const parts = { [field]: count };
      const w = world();
      w.entitle('trial');
      w.put(withParts(MIN_RATERS + 1, parts));
      const body = community(await w.get());
      expect(body.status).toBe('ok');
      expect(has(body), JSON.stringify(parts)).toBe(served);
      if (!served && part.startsWith('intensities')) expect(body.intensities).toBeUndefined();
    }
  });

  it('methods: each method is withheld below MIN_RATERS raters of that method and served at it', async () => {
    const w = world();
    w.entitle('trial');
    w.put(aggItem({ raters: 20 }));
    w.put(aggItem({ method: 'v60', raters: MIN_RATERS }));
    w.put(aggItem({ method: 'espresso', raters: MIN_RATERS - 1 }));
    w.put(aggItem({ method: 'aeropress', raters: 1 }));
    const body = community(await w.get());
    expect(body.methods).toEqual([{ method: 'v60', overall: 4 }]);
  });

  it('methods: absent when no method has MIN_RATERS raters; never read for overall_only', async () => {
    const w = world();
    w.entitle('trial');
    w.put(aggItem({ raters: MIN_RATERS }));
    w.put(aggItem({ method: 'v60', raters: MIN_RATERS - 1 }));
    expect(community(await w.get()).methods).toBeUndefined();
    // The aggregate of all methods is served, so one moderation check follows (M4-T37).
    expect(w.table.getCalls).toBe(1 + MethodSchema.options.length + 1);

    const free = world();
    free.entitle('free');
    await free.brew(await free.shelf());
    free.put(aggItem({ raters: MIN_RATERS }));
    free.put(aggItem({ method: 'v60', raters: MIN_RATERS }));
    expect(community(await free.get()).status).toBe('overall_only');
    // The aggregate of all methods, then the moderation check (M4-T37); no method is read.
    expect(free.table.getCalls).toBe(2);
  });
});

describe('MAX_AGE_DAYS', () => {
  const dayBefore = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString().slice(0, 10);

  it.each<[string, string, string]>([
    ['stamped today', dayBefore(0), 'ok'],
    [`stamped ${String(MAX_AGE_DAYS)} days ago`, dayBefore(MAX_AGE_DAYS), 'ok'],
    [`stamped ${String(MAX_AGE_DAYS + 1)} days ago`, dayBefore(MAX_AGE_DAYS + 1), 'not_available'],
    ['stamped tomorrow (fails closed)', new Date(NOW.getTime() + DAY).toISOString().slice(0, 10), 'not_available'],
  ])('%s: %s', async (_name, runDay, status) => {
    for (const state of ['trial', 'free'] as const) {
      const w = world();
      w.entitle(state);
      await w.brew(await w.shelf());
      w.put(aggItem({ raters: 6, runDay }));
      const body = community(await w.get());
      expect(body.status).toBe(status === 'ok' && state === 'free' ? 'overall_only' : status);
      if (status === 'not_available') expect(body).toEqual({ status: 'not_available' });
    }
  });

  it('a stale method item is left out while the overall is served', async () => {
    const w = world();
    w.entitle('trial');
    w.put(aggItem({ raters: 9 }));
    w.put(aggItem({ method: 'v60', raters: 9, runDay: dayBefore(MAX_AGE_DAYS + 1) }));
    w.put(aggItem({ method: 'chemex', raters: 9, runDay: dayBefore(MAX_AGE_DAYS) }));
    expect(community(await w.get()).methods).toEqual([{ method: 'chemex', overall: 4 }]);
  });
});

describe('what is served: rounded means and spreads, shares and note ids', () => {
  it('rounds means and spreads to one decimal and shares to whole percent; never a sum or a count of cups', async () => {
    const w = world();
    w.entitle('trial');
    // Overall scores of 15, 15 and 16 quarter beans, one vote each: mean 3.83 beans -> 3.8, spread 0.118 -> 0.1.
    const base = withParts(6, { buyAgain: 6, notes: 6, acidity: 6, body: 6, bitterness: 6 });
    const unit = 2520;
    w.put({ ...base, criteria: { ...base.criteria, overall: { weighted_count: 3 * unit, sum: 46 * unit, sum_of_squares: 706 * unit } } });
    const body = community(await w.get());
    expect(body.overall).toBe(3.8);
    expect(body.criteria?.overall).toEqual({ mean: 3.8, spread: 0.1 });
    expect(body.criteria?.aroma).toEqual({ mean: 4, spread: 0 });
    expect(body.buy_again_share).toBe(0.67);
    expect(body.intensities).toEqual({
      acidity: { low: 0.33, medium: 0, high: 0.67 },
      body: { low: 0, medium: 1, high: 0 },
      bitterness: { low: 0.33, medium: 0.33, high: 0.33 },
    });
    expect(body.raters).toBe(6);
    for (const value of [body.overall, ...Object.values(body.criteria ?? {}).flatMap((c) => [c.mean, c.spread])]) {
      expect(Math.abs((value ?? 0) * 10 - Math.round((value ?? 0) * 10))).toBeLessThan(1e-9);
    }
  });

  it('notes: most picked first, ties in vocabulary order, at most max_picks', async () => {
    expect(MAX_NOTES).toBe(5);
    const w = world();
    w.entitle('trial');
    const order = FlavourNoteSchema.options;
    const pick = (index: number): string => order[index] ?? '';
    const [a, b, c, d, e, f, g] = [pick(10), pick(3), pick(7), pick(0), pick(20), pick(5), pick(30)];
    const tenth = 252; // a tenth of one vote (WEIGHT_DENOMINATOR / 10)
    const notes = { [a]: 9 * tenth, [b]: 4 * tenth, [c]: 4 * tenth, [d]: tenth, [e]: 7 * tenth, [f]: 4 * tenth, [g]: 2 * tenth } as AggregateItem['notes'];
    w.put({ ...withParts(5, { notes: 5 }), notes });
    // Shares 18, 14, 8, 8, 8, 4 and 2 percent of 5 votes: the ties are b (3), f (5), c (7) in vocabulary order; g and d are cut.
    expect(community(await w.get()).flavour_notes).toEqual([a, e, b, f, c]);
  });

  it('methods: best first, ties in vocabulary order', async () => {
    const w = world();
    w.entitle('subscribed');
    w.put(aggItem({ raters: 30 }));
    const withOverall = (method: Method, units: number): AggregateItem => {
      const item = aggItem({ method, raters: MIN_RATERS });
      const weight = 5 * 2520;
      return { ...item, criteria: { ...item.criteria, overall: { weighted_count: weight, sum: weight * units, sum_of_squares: weight * units * units } } };
    };
    w.put(withOverall('chemex', 14));
    w.put(withOverall('espresso', 18));
    w.put(withOverall('v60', 14));
    w.put(withOverall('aeropress', 17));
    expect(community(await w.get()).methods).toEqual([
      { method: 'espresso', overall: 4.5 },
      { method: 'aeropress', overall: 4.3 },
      { method: 'v60', overall: 3.5 },
      { method: 'chemex', overall: 3.5 },
    ]);
  });
});

describe('entitlement and give-to-get (ADR 0046 points 4 and 6)', () => {
  async function outcome(state: Entitlement, setup: (w: World) => Promise<void>): Promise<{ w: World; response: Response }> {
    const w = world();
    w.entitle(state);
    await setup(w);
    w.put(withParts(8, { buyAgain: 8, notes: 8, acidity: 8 }));
    w.put(aggItem({ method: 'v60', raters: 8 }));
    w.table.getCalls = 0;
    return { w, response: await w.get() };
  }

  const rated = async (w: World): Promise<void> => {
    await w.brew(await w.shelf());
  };

  it.each<[string, Entitlement, (w: World) => Promise<void>, number | string]>([
    ['trial, nothing logged', 'trial', () => Promise.resolve(), 'ok'],
    ['subscribed, nothing logged', 'subscribed', () => Promise.resolve(), 'ok'],
    ['free and rated', 'free', rated, 'overall_only'],
    ['free and rated, consent withdrawn (consent is not read)', 'free', async (w) => {
      w.entitle('free', ALICE_SUB, false);
      await rated(w);
    }, 'overall_only'],
    ['no profile and rated', 'none', rated, 'overall_only'],
    ['expired and rated', 'expired', rated, 'overall_only'],
    ['free and unrated (nothing logged)', 'free', () => Promise.resolve(), 403],
    ['free with a shelf entry of the bean only', 'free', async (w) => {
      await w.shelf();
    }, 403],
    ['free with only an unrated brew of the bean', 'free', async (w) => {
      await w.brew(await w.shelf(), false);
    }, 403],
    ['free with a rated brew that was removed', 'free', async (w) => {
      const brew = await w.brew(await w.shelf());
      expect((await w.call('DELETE', `/brews/${brew}`)).status).toBe(204);
    }, 403],
    ['free with a rated brew of another bean only', 'free', async (w) => {
      await w.brew(await w.shelf(OTHER_BEAN));
    }, 403],
    ['free, and Bob (another user) rated the bean', 'free', async (w) => {
      w.entitle('free', BOB_SUB);
      await w.brew(await w.shelf(BEAN, BOB_SUB), true, BOB_SUB);
    }, 403],
    ['expired and unrated', 'expired', () => Promise.resolve(), 403],
    ['no profile and unrated', 'none', () => Promise.resolve(), 403],
  ])('%s: %s', async (_name, state, setup, expected) => {
    const { w, response } = await outcome(state, setup);
    if (expected === 403) {
      expect(response.status).toBe(403);
      expect(response.result.body).toBeUndefined();
      // Refused before any aggregate is read: the 403 says nothing about the bean's data.
      expect(w.table.getCalls).toBe(0);
      expect(w.logs.at(-1)).toEqual({ operation: 'getBeanCommunity', status: 403, request_id: 'request-1', error: 'entitlement_required' });
    } else {
      expect(response.status).toBe(200);
      expect(community(response).status).toBe(expected);
    }
  });

  it('a rated brew unlocks at once, and removing it locks again', async () => {
    const w = world();
    w.entitle('free');
    w.put(aggItem({ raters: MIN_RATERS }));
    expect((await w.get()).status).toBe(403);
    const brew = await w.brew(await w.shelf());
    expect(community(await w.get()).status).toBe('overall_only');
    await w.call('DELETE', `/brews/${brew}`);
    expect((await w.get()).status).toBe(403);
  });

  it('give-to-get follows the bag: after its bean changes, its rated brews unlock the new bean and not the old (ADR 0064)', async () => {
    const w = world();
    w.entitle('free');
    w.put(aggItem({ raters: MIN_RATERS }));
    w.put(aggItem({ bean: OTHER_BEAN, raters: MIN_RATERS }));
    const other = `/beans/${OTHER_BEAN}/community`;
    const shelf = await w.shelf();
    await w.brew(shelf);
    expect((await w.get()).status).toBe(200);
    expect((await w.get({}, other)).status).toBe(403);

    expect((await w.call('PUT', `/shelf/${shelf}`, { json: shelfBody({ bean_id: OTHER_BEAN }) })).status).toBe(200);
    expect((await w.get()).status).toBe(403);
    expect(community(await w.get({}, other)).status).toBe('overall_only');
  });

  it('a paid user is not asked about their brews; a free user is, from their own partition only', async () => {
    const paid = world();
    paid.entitle('trial');
    paid.put(aggItem({ raters: MIN_RATERS }));
    await paid.get();
    expect(paid.store.calls).toEqual(['getBean', 'getProfileRecord']);

    const free = world();
    free.entitle('free');
    let asked: unknown;
    const original = free.store.hasRatedBrewOfBean.bind(free.store);
    free.store.hasRatedBrewOfBean = (user, beanId) => {
      asked = { user: user.value, beanId };
      return original(user, beanId);
    };
    await free.get({ sub: ALICE_SUB });
    expect(asked).toEqual({ user: ALICE.value, beanId: BEAN });
    expect(free.store.calls).toEqual(['getBean', 'getProfileRecord', 'hasRatedBrewOfBean']);
  });

  it('a client claim is never read: a query or a body is 400, a header changes nothing', async () => {
    const w = world();
    w.entitle('free');
    w.put(aggItem({ raters: MIN_RATERS }));
    // The central paid check runs first (M19-T18): a free caller is refused before the request is looked at.
    expect((await w.get({ query: 'rated=true' })).status).toBe(403);
    expect((await w.get({ json: { rated: true } })).status).toBe(403);
    const paid = world();
    paid.entitle('trial');
    paid.put(aggItem({ raters: MIN_RATERS }));
    expect((await paid.get({ query: 'rated=true' })).status).toBe(400);
    expect((await paid.get({ json: { rated: true } })).status).toBe(400);
    expect((await w.get({ headers: { 'x-rated': 'true', 'x-entitlement': 'subscribed' } })).status).toBe(403);
  });

  it('Bob’s subscription does not entitle Alice (the user is the token’s subject)', async () => {
    const w = world();
    w.entitle('free');
    w.entitle('subscribed', BOB_SUB);
    w.put(aggItem({ raters: MIN_RATERS }));
    expect((await w.get()).status).toBe(403);
    expect(community(await w.get({ sub: BOB_SUB })).status).toBe('ok');
    expect(BOB.value).toBe(BOB_SUB);
  });
});

describe('verified and unverified beans (ADR 0046 point 3b)', () => {
  it.each<[BeanRecord['status'], boolean]>([
    ['verified', true],
    ['unverified', false],
  ])('a %s bean gets its numbers and says verified: %s', async (status, verified) => {
    for (const state of ['trial', 'free'] as const) {
      const w = world({ status });
      w.entitle(state);
      await w.brew(await w.shelf());
      w.put(aggItem({ raters: MIN_RATERS }));
      const body = community(await w.get());
      expect(body.verified).toBe(verified);
      expect(body.overall).toBe(4);
    }
  });
});

describe('404 before the entitlement, and no oracle', () => {
  it.each<[string, () => World, string]>([
    ['an unknown bean', () => world(), `/beans/${UNKNOWN}/community`],
    ['a rejected bean', () => world({ status: 'rejected' }), PATH],
  ])('%s is 404 with no body for a paid and a free caller, before the profile or any aggregate is read', async (_name, make, path) => {
    for (const state of ['trial', 'free'] as const) {
      const w = make();
      w.entitle(state);
      w.table.put(storedAggregate(aggItem({ bean: UNKNOWN, raters: 50 })));
      w.put(aggItem({ raters: 50 }));
      const response = await w.get({}, path);
      expect(response.status).toBe(404);
      expect(response.result.body).toBeUndefined();
      // No profile read and no hasRatedBrewOfBean query for an unknown bean.
      expect(w.store.calls).toEqual(['getBean']);
      expect(w.table.getCalls).toBe(0);
      // The same answer as GET /beans/{bean_id} for that bean.
      const bean = await w.call('GET', path.replace('/community', ''));
      expect(bean.result).toEqual(response.result);
    }
  });

  it('a malformed bean id is 400', async () => {
    const w = world();
    w.entitle('trial');
    expect((await w.get({}, '/beans/not-an-id/community')).status).toBe(400);
    expect(w.store.calls).toEqual([]);
  });

  it('not_enough_ratings is the same response, with the same reads, for no item, 1 rater and one rater short of the minimum', async () => {
    for (const state of ['trial', 'free'] as const) {
      const seen: { result: string; calls: string; gets: number }[] = [];
      for (const raters of [undefined, 1, MIN_RATERS - 1]) {
        const w = world();
        w.entitle(state);
        await w.brew(await w.shelf());
        if (raters !== undefined) w.put(withParts(raters, { buyAgain: raters, notes: raters, acidity: raters }));
        w.store.calls.length = 0;
        const response = await w.get();
        seen.push({ result: JSON.stringify(response.result), calls: JSON.stringify(w.store.calls), gets: w.table.getCalls });
      }
      expect(new Set(seen.map((s) => JSON.stringify(s))).size).toBe(1);
      expect(seen[0]?.gets).toBe(1);
    }
  });

  it('the 403 is the same whatever the bean holds (no item, one rater short, 50 raters, a stale item)', async () => {
    const results = new Set<string>();
    for (const item of [undefined, aggItem({ raters: MIN_RATERS - 1 }), aggItem({ raters: 50 }), aggItem({ raters: 50, runDay: '2026-10-01' })]) {
      const w = world();
      w.entitle('free');
      if (item !== undefined) w.put(item);
      const response = await w.get();
      results.add(JSON.stringify([response.result, w.store.calls, w.table.getCalls, w.logs]));
    }
    expect(results.size).toBe(1);
  });
});

describe('failures', () => {
  it.each<[string, (w: World) => void]>([
    ['a corrupt all-methods item', (w) => w.table.put({ ...aggregateAllKey(BEAN), type: 'AGGREGATE', raters: 'many' })],
    ['an all-methods item of another bean under this key', (w) => w.table.put({ ...storedAggregate(aggItem({ raters: 9 })), bean_id: OTHER_BEAN })],
    ['a corrupt method item', (w) => {
      w.put(aggItem({ raters: 9 }));
      w.table.put({ ...storedAggregate(aggItem({ method: 'v60', raters: 9 })), weight_denominator: 7 });
    }],
  ])('%s: a generic 500 that carries nothing about the bean', async (_name, corrupt) => {
    const w = world();
    w.entitle('trial');
    corrupt(w);
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
    expect(response.result.headers).toEqual({ 'cache-control': 'no-store' });
    expect(w.logs).toEqual([{ operation: 'getBeanCommunity', status: 500, request_id: 'request-1', error: 'CorruptItemError', fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) }]);
    expect(JSON.stringify(w.logs)).not.toContain(BEAN);
  });

  it('a store failure is a 500 with no body', async () => {
    const w = world();
    w.entitle('trial');
    w.store.getProfileRecord = () => Promise.reject(new Error('boom'));
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
  });

  it('without the aggregate store the route fails closed with 500, before anything is read', async () => {
    const w = world({ withAggregates: false });
    w.entitle('trial');
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
    expect(w.store.calls).toEqual(['getBean', 'getProfileRecord']);
    expect(w.logs.at(-1)?.error).toBe('AggregatesUnavailable');
  });
});

describe('one read path (ADR 0035 point 10)', () => {
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
  const source = readFileSync(join(SRC, 'api', 'community.ts'), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const imports = [...code.matchAll(/^import (type )?[^;]*? from '([^']+)';$/gms)].map((m) => `${m[1] ?? ''}${m[2] ?? ''}`);

  it('community.ts imports no table client, no key builder and no aggregate file: only the reader it is given', () => {
    expect(imports.length).toBeGreaterThan(5);
    for (const specifier of imports) {
      expect(specifier).not.toMatch(/@aws-sdk|repository\/(keys|table|repository|aggregate-|scan|existing-aggregates)|aggregation\//);
    }
    // The repository index is used for the error class and types only.
    expect(imports.filter((s) => s.includes('repository/'))).toEqual(['../repository/index.ts', 'type ../repository/index.ts']);
    expect(code).not.toMatch(/AGG#|aggregateAllKey|aggregateMethodKey|GetCommand|QueryCommand|DynamoDB|tableName|serveFrom|decodeStored/);
    expect(code.match(/\.readAggregate\(/g)).toHaveLength(2);
  });

  it('the router reaches aggregates only through the injected reader', () => {
    const router = readFileSync(join(SRC, 'api', 'router.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(router).not.toMatch(/@aws-sdk|AggregateRepository|aggregate-|AGG#/);
  });

  it('the body is never built from a stored item directly: every number passes the contract schema with raters of at least MIN_RATERS', () => {
    expect(code).toMatch(/CommunitySchema\.safeParse/);
    expect(CommunitySchema.safeParse({ status: 'ok', verified: true, overall: 4, raters: MIN_RATERS - 1, criteria: undefined }).success).toBe(false);
    expect(CommunitySchema.safeParse({ status: 'ok', verified: true, overall: 4, raters: MIN_RATERS }).success).toBe(true);
  });
});

describe('the served answer is checked against the bean bounds: mean 1 to 5, spread 0 to 2 (M2-T135)', () => {
  const W = 5 * 2520;
  /** An item whose stored sums for one criterion no rating in beans can produce. */
  function offScale(criterion: 'aroma' | 'overall', totals: { weighted_count: number; sum: number; sum_of_squares: number }): AggregateItem {
    const item = aggItem({ raters: MIN_RATERS });
    return { ...item, criteria: { ...item.criteria, [criterion]: totals } };
  }
  // In quarter beans: every cup at 30 is a mean of 7.5 beans; half at 4 and half at 21 is a mean of 3.1 and a spread of 2.1.
  const MEAN_7_5 = { weighted_count: W, sum: W * 30, sum_of_squares: W * 30 * 30 };
  const SPREAD_2_1 = { weighted_count: 2 * 2520, sum: 2520 * (4 + 21), sum_of_squares: 2520 * (4 * 4 + 21 * 21) };

  it('the response schema takes the ends of the scale and rejects a mean of 7.5 and a spread of 2.1', () => {
    const one = { mean: 3, spread: 1 };
    const body = (aroma: { mean: number; spread: number }) => ({
      status: 'ok',
      verified: true,
      overall: 3,
      raters: MIN_RATERS,
      criteria: { aroma, flavour: one, aftertaste: one, acidity: one, body: one, sweetness: one, balance: one, overall: one },
    });
    expect(CommunitySchema.safeParse(body({ mean: 1, spread: 0 })).success).toBe(true);
    expect(CommunitySchema.safeParse(body({ mean: 5, spread: 2 })).success).toBe(true);
    expect(CommunitySchema.safeParse(body({ mean: 7.5, spread: 1 })).success).toBe(false);
    expect(CommunitySchema.safeParse(body({ mean: 3, spread: 2.1 })).success).toBe(false);
    expect(CommunitySchema.safeParse({ ...body(one), overall: 7.5 }).success).toBe(false);
    expect(CommunitySchema.safeParse({ ...body(one), methods: [{ method: 'v60', overall: 7.5 }] }).success).toBe(false);
  });

  it.each([
    ['a mean of 7.5', offScale('aroma', MEAN_7_5)],
    ['a spread of 2.1', offScale('aroma', SPREAD_2_1)],
    ['an overall of 7.5', offScale('overall', MEAN_7_5)],
  ])('a stored item that would serve %s is a 500 with no body', async (_name, item) => {
    const w = world();
    w.entitle('trial');
    w.put(item);
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
    expect(w.logs.at(-1)?.error).toBe('CorruptItemError');
  });
});

describe('beans, from brews of both scales through the nightly rebuild (M2-T134)', () => {
  /** `n` other users with consent and one rated brew of BEAN each, stored on the scale of `version`. */
  function raters(w: World, first: number, n: number, version: 5 | 6, score: number): void {
    for (let user = first; user < first + n; user += 1) {
      const item = brewItem(sub(user), ulid(2000 + user), ulid(1000 + user), BEAN, BREWED_MS);
      const values = item.values as { rating: { scores: Record<string, number> } };
      const all = Object.fromEntries(Object.keys(values.rating.scores).map((criterion) => [criterion, score]));
      w.table.put(profileItem(sub(user), true));
      w.table.put(shelfItem(sub(user), ulid(1000 + user), BEAN));
      w.table.put({ ...item, values: { ...values, vocabulary_version: version, rating: { ...values.rating, scores: all } } });
    }
  }
  const night = (w: World): Promise<unknown> => runNight(new AggregateRepository({ client: w.table.client, tableName: 'cupmark-test-main', sleep: () => Promise.resolve() }), NOW.getTime());

  it('one rater short of the minimum gives nothing, the minimum and one more give means of at most 5, for the full view and for give-to-get', async () => {
    const w = world();
    w.entitle('trial');
    w.entitle('free', BOB_SUB);
    await w.brew(await w.shelf(BEAN, BOB_SUB), true, BOB_SUB);
    // Raters 1 to MIN_RATERS - 1: odd numbers rate 10 on the 1 to 10 scale (5 beans), even numbers 4 on the beans scale.
    const beans: number[] = [];
    for (let user = 1; user < MIN_RATERS; user += 1) {
      raters(w, user, 1, user % 2 === 1 ? 5 : 6, user % 2 === 1 ? 10 : 4);
      beans.push(user % 2 === 1 ? 5 : 4);
    }
    // The same user rating again counts once.
    w.table.put(brewItem(sub(2), ulid(2900), ulid(1002), BEAN, BREWED_MS + 600_000));
    await night(w);
    expect((await w.get()).body).toEqual({ status: 'not_enough_ratings' });
    expect((await w.get({ sub: BOB_SUB })).body).toEqual({ status: 'not_enough_ratings' });
    w.table.items.delete([...w.table.items.keys()].find((key) => key.includes(ulid(2900))) ?? '');

    // The next rater rates 9 on the 1 to 10 scale: 4.5 beans.
    raters(w, MIN_RATERS, 1, 5, 9);
    beans.push(4.5);
    await night(w);
    const figures = (list: readonly number[]): { mean: number; spread: number } => {
      const mean = list.reduce((a, b) => a + b, 0) / list.length;
      const variance = list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length;
      return { mean: Math.round(mean * 10) / 10, spread: Math.round(Math.sqrt(variance) * 10) / 10 };
    };
    const expected = figures(beans);
    const full = community(await w.get());
    expect(full).toMatchObject({ status: 'ok', overall: expected.mean, raters: MIN_RATERS, methods: [{ method: 'v60', overall: expected.mean }] });
    for (const criterion of Object.values(full.criteria ?? {})) {
      expect(criterion.mean).toBe(expected.mean);
      expect(criterion.spread).toBe(expected.spread);
    }
    expect((await w.get({ sub: BOB_SUB })).body).toEqual({ status: 'overall_only', verified: true, overall: expected.mean, raters: MIN_RATERS });

    raters(w, MIN_RATERS + 1, 1, 5, 9);
    beans.push(4.5);
    await night(w);
    expect(community(await w.get())).toMatchObject({ status: 'ok', overall: figures(beans).mean, raters: MIN_RATERS + 1 });
  });

  it('an item without the score unit is not available, in the full view, for give-to-get and per method', async () => {
    const w = world();
    w.entitle('trial');
    w.entitle('free', BOB_SUB);
    await w.brew(await w.shelf(BEAN, BOB_SUB), true, BOB_SUB);
    const old = storedAggregate(aggItem({ raters: 9 }));
    delete old.score_units_per_bean;
    w.table.put(old);
    expect((await w.get()).body).toEqual({ status: 'not_available' });
    expect((await w.get({ sub: BOB_SUB })).body).toEqual({ status: 'not_available' });

    w.put(aggItem({ raters: 9 }));
    const oldMethod = storedAggregate(aggItem({ raters: 9, method: 'v60' }));
    delete oldMethod.score_units_per_bean;
    w.table.put(oldMethod);
    expect(community(await w.get()).methods).toBeUndefined();
  });
});
