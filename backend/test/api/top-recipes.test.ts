// GET /beans/{bean_id}/recipes/top (M4-T13; ADR 0047; ADR 0046; CLAUDE.md
// invariants 3 and 4). The router and the route on the in-memory store, with
// the real AggregateRepository on an in-memory table, and a fixed clock.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_AGE_DAYS, MIN_RATERS } from '../../src/aggregation/config.ts';
import type { TopItem } from '../../src/aggregation/rebuild/types.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { MethodSchema, TopRecipesSchema } from '../../src/generated/contract.ts';
import type { TopRecipes } from '../../src/generated/contract.ts';
import { AggregateRepository, aggregateTopKey, userPk } from '../../src/repository/index.ts';
import type { BeanRecord } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { BEAN, OTHER_BEAN, RUN_DAY, aggItem, storedAggregate, storedTop, ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, brewBody, harness, shelfBody } from './helpers.ts';
import type { Harness, RequestOptions, Response } from './helpers.ts';

const NOW = new Date(`${RUN_DAY}T12:00:00.000Z`);
const DAY = 86_400_000;
const L = 2520;
const PATH = `/beans/${BEAN}/recipes/top`;
const UNKNOWN = ulid(900);
const OLD = new Date(NOW.getTime() - 90 * DAY).toISOString();

type Entitlement = 'none' | 'free' | 'trial' | 'subscribed' | 'expired';

const LIVE: StoredSubscription = { product_id: 'explore_annual', expires_at: '2027-11-27T12:00:00.000Z', source: 'apple_transaction', environment: 'production' };
const LAPSED: StoredSubscription = { ...LIVE, expires_at: new Date(NOW.getTime() - 10 * DAY).toISOString() };

interface World extends Harness {
  readonly table: FakeTable;
  entitle(state: Entitlement, sub?: string): void;
  put(item: TopItem): void;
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
    entitle(state: Entitlement, sub = ALICE_SUB) {
      const pk = userPk(verifiedUserId(sub));
      if (state === 'none') {
        store.profiles.delete(pk);
        store.profileMeta.delete(pk);
        return;
      }
      store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: true } });
      const createdAt = state === 'trial' ? new Date(NOW.getTime() - 5 * DAY).toISOString() : OLD;
      const subscription = state === 'subscribed' ? LIVE : state === 'expired' ? LAPSED : undefined;
      store.profileMeta.set(pk, { createdAt, ...(subscription === undefined ? {} : { subscription }) });
    },
    put(item: TopItem) {
      table.put(storedTop(item));
    },
    get(requestOptions: RequestOptions = {}, path = `${PATH}?method=v60`) {
      // A path may carry its raw query string; the harness takes it as an option.
      const [route = PATH, query] = path.split('?');
      return h.call('GET', route, query === undefined ? requestOptions : { ...requestOptions, query });
    },
  });
}

const counts = (votes: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(votes).map(([id, n]) => [id, n * L]));

/** A top item of v60 with a ratio part (140 to 160 range, 150 as the middle) and a temperature part, each with its own rater count. */
function top(raters: number, parts: { ratio?: number; temp?: number }, over: Partial<TopItem> = {}): TopItem {
  return {
    bean_id: BEAN,
    method: 'v60',
    run_day: RUN_DAY,
    weight_denominator: L,
    raters,
    histograms: {
      ratio: counts({ ratio_filter_from_140: 5, ratio_filter_from_150: 10, ratio_filter_from_160: 5 }),
      water_temp_c: counts({ water_temp_c_hot_from_92: 8, water_temp_c_hot_from_94: 12 }),
    },
    raters_by_part: { histograms: { ...(parts.ratio === undefined ? {} : { ratio: parts.ratio }), ...(parts.temp === undefined ? {} : { water_temp_c: parts.temp }) } },
    cut_overall: 18,
    ...over,
  };
}

const recipes = (response: Response): TopRecipes => TopRecipesSchema.parse(response.body);

/** Words that would name a count, a rater number, the cut score or a bucket id; none may appear in any body. */
const FORBIDDEN = /raters|cut|count|weighted|bucket|_from_|histogram|run_day|denominator|overall/i;

// ---------------------------------------------------------------------------

describe('the status and the parts', () => {
  it('ok with every part: each range is low and high in the scaled unit, and nothing else', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(30, { ratio: 12, temp: 12 }));
    const response = await w.get();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', ratio: { low: 140, high: 160 }, water_temp_c: { low: 92, high: 96 } });
    expect(recipes(response).status).toBe('ok');
    expect(response.result.body).not.toMatch(FORBIDDEN);
  });

  it('a part is served at MIN_RATERS and above raters of its own and withheld below, whatever the others and the group hold', async () => {
    for (const [raters, expected] of [
      [MIN_RATERS - 1, undefined],
      [MIN_RATERS, { low: 140, high: 160 }],
      [MIN_RATERS + 1, { low: 140, high: 160 }],
    ] as const) {
      const w = world();
      w.entitle('trial');
      w.put(top(40, { ratio: raters, temp: 40 }));
      const body = (await w.get()).body as TopRecipes;
      expect(body.ratio, `ratio at ${String(raters)}`).toEqual(expected);
      // The temperature part has its own count and stays.
      expect(body.water_temp_c).toEqual({ low: 92, high: 96 });
      expect(body.status).toBe('ok');
    }
  });

  it('the group needs MIN_RATERS raters too: one short gives not_enough_ratings even when every part claims 40', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(MIN_RATERS - 1, { ratio: 40, temp: 40 }));
    const response = await w.get();
    expect(response.body).toEqual({ status: 'not_enough_ratings' });
    expect(response.result.body).toBe('{"status":"not_enough_ratings"}');
  });

  it('every part below MIN_RATERS is not_enough_ratings, with no field', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(40, { ratio: MIN_RATERS - 1, temp: 1 }));
    expect((await w.get()).body).toEqual({ status: 'not_enough_ratings' });
  });

  it('no item at all (never written, below 20 raters of the method, or a tie swallowed the quarter) is the same answer', async () => {
    const w = world();
    w.entitle('trial');
    expect((await w.get()).body).toEqual({ status: 'not_enough_ratings' });
  });

  it('the stored numbers older than MAX_AGE_DAYS are not_available, with no field', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(30, { ratio: 12, temp: 12 }, { run_day: new Date(NOW.getTime() - (MAX_AGE_DAYS + 1) * DAY).toISOString().slice(0, 10) }));
    expect((await w.get()).body).toEqual({ status: 'not_available' });
    w.put(top(30, { ratio: 12, temp: 12 }, { run_day: new Date(NOW.getTime() - MAX_AGE_DAYS * DAY).toISOString().slice(0, 10) }));
    expect((await w.get()).body).toMatchObject({ status: 'ok' });
  });

  it('reads the method that was asked for: another method has its own item', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(30, { ratio: 12, temp: 12 }));
    expect((await w.get({}, `${PATH}?method=chemex`)).body).toEqual({ status: 'not_enough_ratings' });
    expect((await w.get({}, `${PATH}?method=v60`)).body).toMatchObject({ status: 'ok' });
  });

  it('items written before this change (aggregates without a top item) still read: the top route says not_enough_ratings, the community route still serves', async () => {
    const w = world();
    w.entitle('trial');
    w.table.put(storedAggregate(aggItem({ raters: 9 })));
    w.table.put(storedAggregate(aggItem({ method: 'v60', raters: 9 })));
    expect((await w.get()).body).toEqual({ status: 'not_enough_ratings' });
    expect((await w.call('GET', `/beans/${BEAN}/community`)).status).toBe(200);
  });

  it('a part missing from the stored item is withheld, not an error', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(30, { ratio: 12, temp: 12 }, { histograms: { water_temp_c: counts({ water_temp_c_hot_from_92: 8 }) } }));
    expect((await w.get()).body).toEqual({ status: 'ok', water_temp_c: { low: 92, high: 94 } });
  });
});

describe('the query (400 before any aggregate is read)', () => {
  it.each([
    ['no method', PATH],
    ['an empty method', `${PATH}?method=`],
    ['an unknown method', `${PATH}?method=pour_over`],
    ['a method in capitals', `${PATH}?method=V60`],
    ['an id of another list', `${PATH}?method=fruity`],
    ['a repeated method', `${PATH}?method=v60&method=chemex`],
    ['another query name next to it', `${PATH}?method=v60&limit=10`],
    ['a user id', `${PATH}?method=v60&user=${ALICE_SUB}`],
    ['a cut score', `${PATH}?method=v60&cut=16`],
  ])('%s is 400 with no body', async (_name, path) => {
    const w = world();
    w.entitle('trial');
    w.put(top(30, { ratio: 12, temp: 12 }));
    const response = await w.get({}, path);
    expect(response.status).toBe(400);
    expect(response.result.body).toBeUndefined();
    expect(w.table.getCalls).toBe(0);
    // Only the bean (404 check) and the central paid check have read anything.
    expect(w.store.calls).toEqual(['getBean', 'getProfileRecord']);
  });

  it('a body is 400, and a malformed bean id is 400', async () => {
    const w = world();
    w.entitle('trial');
    expect((await w.get({ json: { method: 'v60' } })).status).toBe(400);
    expect((await w.get({}, '/beans/not-an-id/recipes/top?method=v60')).status).toBe(400);
    expect(w.table.getCalls).toBe(0);
  });

  it('every method of the vocabulary is accepted', async () => {
    const w = world();
    w.entitle('trial');
    for (const method of MethodSchema.options) expect((await w.get({}, `${PATH}?method=${method}`)).status, method).toBe(200);
  });
});

describe('entitlement: paid only, no give-to-get (ADR 0046, ADR 0047 point 10)', () => {
  async function outcome(state: Entitlement, setup: (w: World) => Promise<void> = () => Promise.resolve()): Promise<{ w: World; response: Response }> {
    const w = world();
    w.entitle(state);
    await setup(w);
    w.put(top(30, { ratio: 12, temp: 12 }));
    w.table.getCalls = 0;
    return { w, response: await w.get() };
  }

  it.each<[Entitlement, number]>([
    ['trial', 200],
    ['subscribed', 200],
    ['free', 403],
    ['expired', 403],
    ['none', 403],
  ])('%s gets %s', async (state, status) => {
    const { w, response } = await outcome(state);
    expect(response.status).toBe(status);
    if (status === 403) {
      expect(response.result.body).toBeUndefined();
      // Refused before any aggregate is read.
      expect(w.table.getCalls).toBe(0);
      expect(w.logs.at(-1)).toEqual({ operation: 'getBeanTopRecipes', status: 403, request_id: 'request-1', error: 'entitlement_required' });
    } else {
      // The top item, then the moderation check of a served bean (M4-T37).
      expect(w.table.getCalls).toBe(2);
    }
  });

  it('a free user who rated this bean (give-to-get on the community route) still gets 403 here', async () => {
    const { response } = await outcome('free', async (w) => {
      const shelf = await w.call('POST', '/shelf', { json: shelfBody({ bean_id: BEAN }) });
      const entry = (shelf.body as { shelf_entry_id: string }).shelf_entry_id;
      expect((await w.call('POST', '/brews', { json: brewBody(entry) })).status).toBe(201);
      expect((await w.call('GET', `/beans/${BEAN}/community`)).status).toBe(200);
    });
    expect(response.status).toBe(403);
  });

  it('Bob’s subscription does not entitle Alice: the user is the token’s subject', async () => {
    const w = world();
    w.entitle('free');
    w.entitle('subscribed', BOB_SUB);
    w.put(top(30, { ratio: 12, temp: 12 }));
    expect((await w.get()).status).toBe(403);
    expect((await w.get({ sub: BOB_SUB })).status).toBe(200);
  });

  it('a header or a query claiming an entitlement changes nothing', async () => {
    const w = world();
    w.entitle('free');
    w.put(top(30, { ratio: 12, temp: 12 }));
    expect((await w.get({ headers: { 'x-entitlement': 'subscribed' } })).status).toBe(403);
    // The central paid check runs first (M19-T18): a free caller never gets as far as the query check.
    expect((await w.get({}, `${PATH}?method=v60&entitlement=subscribed`)).status).toBe(403);
  });

  it('the 403 is the same whatever the bean holds (no item, one rater short, 40 raters, a stale item)', async () => {
    const results = new Set<string>();
    for (const item of [undefined, top(MIN_RATERS - 1, { ratio: MIN_RATERS - 1 }), top(40, { ratio: 40 }), top(40, { ratio: 40 }, { run_day: '2026-10-01' })]) {
      const w = world();
      w.entitle('free');
      if (item !== undefined) w.put(item);
      const response = await w.get();
      results.add(JSON.stringify([response.result, w.store.calls, w.table.getCalls, w.logs]));
    }
    expect(results.size).toBe(1);
  });

  it('a profile that is read fresh each time: losing the entitlement locks the route at once', async () => {
    const w = world();
    w.entitle('subscribed');
    w.put(top(30, { ratio: 12, temp: 12 }));
    expect((await w.get()).status).toBe(200);
    w.entitle('expired');
    expect((await w.get()).status).toBe(403);
  });
});

describe('404 before the entitlement', () => {
  it.each<[string, () => World, string]>([
    ['an unknown bean', () => world(), `/beans/${UNKNOWN}/recipes/top?method=v60`],
    ['a rejected bean', () => world({ status: 'rejected' }), `${PATH}?method=v60`],
  ])('%s is 404 with no body for a paid and a free caller, before the profile or any aggregate is read', async (_name, make, path) => {
    for (const state of ['trial', 'free'] as const) {
      const w = make();
      w.entitle(state);
      w.put(top(30, { ratio: 12, temp: 12 }));
      const response = await w.get({}, path);
      expect(response.status).toBe(404);
      expect(response.result.body).toBeUndefined();
      expect(w.store.calls).toEqual(['getBean']);
      expect(w.table.getCalls).toBe(0);
    }
  });
});

describe('failures', () => {
  it.each<[string, (w: World) => void]>([
    ['an item that does not decode', (w) => w.table.put({ ...aggregateTopKey(BEAN, 'v60'), type: 'AGGREGATE', raters: 'many' })],
    ['another weight denominator', (w) => { w.put(top(30, { ratio: 12 }, { weight_denominator: 7 })); }],
    ['a bucket of another set', (w) => { w.put(top(30, { ratio: 12 }, { histograms: { ratio: counts({ ratio_espresso_from_10: 3 }) } })); }],
  ])('%s: a generic 500 that carries nothing about the bean', async (_name, corrupt) => {
    const w = world();
    w.entitle('trial');
    corrupt(w);
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
    expect(w.logs).toEqual([{ operation: 'getBeanTopRecipes', status: 500, request_id: 'request-1', error: 'CorruptItemError', fingerprint: (expect.stringMatching(/^[0-9a-f]{8}$/) as string) }]);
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
  const code = readFileSync(join(SRC, 'api', 'top-recipes.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const imports = [...code.matchAll(/^import (type )?[^;]*? from '([^']+)';$/gms)].map((m) => `${m[1] ?? ''}${m[2] ?? ''}`);

  it('top-recipes.ts imports no table client, no key builder and no aggregate file: only the reader it is given', () => {
    expect(imports.length).toBeGreaterThan(5);
    for (const specifier of imports) expect(specifier).not.toMatch(/@aws-sdk|repository\/(keys|table|repository|aggregate-|scan|existing-aggregates)|aggregation\//);
    expect(code).not.toMatch(/AGG#|aggregateTopKey|GetCommand|QueryCommand|DynamoDB|tableName|decodeStored/);
    expect(code.match(/\.readTopRecipes\(/g)).toHaveLength(1);
  });

  it('the paid check is the router’s: a free user gets 403 before the aggregate or any other read (behaviour, M19-T18)', async () => {
    const w = world();
    w.entitle('free');
    w.put(top(30, { ratio: 12, temp: 12 }));
    const response = await w.get();
    expect(response.status).toBe(403);
    expect(response.result.body).toBeUndefined();
    expect(w.store.calls).toEqual(['getBean', 'getProfileRecord']);
    expect(w.table.getCalls).toBe(0);
    expect(code).not.toMatch(/requirePaid/);
  });

  it('the body is checked against the contract schema before it leaves', () => {
    expect(code).toMatch(/TopRecipesSchema\.safeParse/);
  });
});

describe('the wheel steps of a machine method (M9-T3, ADR 0071 point 6.3)', () => {
  const machine = (method: 'pod_machine' | 'fully_automatic', raters: number, parts: { strength?: number; amount?: number; temp?: number }): TopItem => ({
    bean_id: BEAN,
    method,
    run_day: RUN_DAY,
    weight_denominator: L,
    raters,
    histograms: {
      machine_strength: counts({ machine_strength_mild: 2, machine_strength_strong: 2, machine_strength_extra_strong: 1 }),
      machine_amount: counts({ machine_amount_ristretto: 1, machine_amount_long: 4 }),
      ...(parts.temp === undefined ? {} : { water_temp_c: counts({ water_temp_c_hot_from_92: 8, water_temp_c_hot_from_94: 12 }) }),
    },
    raters_by_part: {
      histograms: {
        ...(parts.strength === undefined ? {} : { machine_strength: parts.strength }),
        ...(parts.amount === undefined ? {} : { machine_amount: parts.amount }),
        ...(parts.temp === undefined ? {} : { water_temp_c: parts.temp }),
      },
    },
    cut_overall: 18,
  });

  it('serves the step ids and nothing else; a tie goes to the smaller order', async () => {
    const w = world();
    w.entitle('trial');
    w.put(machine('pod_machine', 12, { strength: 12, amount: 12 }));
    const response = await w.get({}, `${PATH}?method=pod_machine`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', machine_strength: 'mild', machine_amount: 'long' });
    expect(recipes(response).machine_strength).toBe('mild');
    expect(response.result.body).not.toMatch(FORBIDDEN);
  });

  it('a wheel is served at MIN_RATERS and above raters of its own and withheld below; the other stays', async () => {
    for (const [strength, expected] of [
      [MIN_RATERS - 1, undefined],
      [MIN_RATERS, 'mild'],
      [MIN_RATERS + 1, 'mild'],
    ] as const) {
      const w = world();
      w.entitle('trial');
      w.put(machine('pod_machine', 40, { strength, amount: 40 }));
      const body = (await w.get({}, `${PATH}?method=pod_machine`)).body as TopRecipes;
      expect(body.machine_strength, `strength at ${String(strength)}`).toBe(expected);
      expect(body.machine_amount).toBe('long');
    }
  });

  it('one rater short in the group, or no item, or both wheels below MIN_RATERS, give not_enough_ratings with no field', async () => {
    for (const item of [machine('pod_machine', MIN_RATERS - 1, { strength: 40, amount: 40 }), machine('pod_machine', 40, { strength: MIN_RATERS - 1, amount: MIN_RATERS - 1 })]) {
      const w = world();
      w.entitle('trial');
      w.put(item);
      expect((await w.get({}, `${PATH}?method=pod_machine`)).result.body).toBe('{"status":"not_enough_ratings"}');
    }
    const empty = world();
    empty.entitle('trial');
    expect((await empty.get({}, `${PATH}?method=pod_machine`)).result.body).toBe('{"status":"not_enough_ratings"}');
  });

  it('a fully_automatic bean with old gram cups answers its gram part next to the step', async () => {
    const w = world();
    w.entitle('trial');
    w.put(machine('fully_automatic', 30, { strength: 30, temp: 30 }));
    expect((await w.get({}, `${PATH}?method=fully_automatic`)).body).toEqual({ status: 'ok', water_temp_c: { low: 92, high: 96 }, machine_strength: 'mild' });
  });

  it('a method that is not a machine method never carries a step: a v60 request answers only its own parts', async () => {
    const w = world();
    w.entitle('trial');
    w.put(top(30, { ratio: 12, temp: 12 }));
    w.put(machine('pod_machine', 30, { strength: 30, amount: 30 }));
    const body = (await w.get()).body as TopRecipes;
    expect(body.machine_strength).toBeUndefined();
    expect(body.machine_amount).toBeUndefined();
  });

  it('is still paid: a free user gets 403 and no body', async () => {
    const w = world();
    w.entitle('free');
    w.put(machine('pod_machine', 30, { strength: 30, amount: 30 }));
    const response = await w.get({}, `${PATH}?method=pod_machine`);
    expect(response.status).toBe(403);
    expect(response.result.body).toBeUndefined();
  });
});
