// GET /shelf_community (ADR 0098; ADR 0079; CLAUDE.md invariants 3 and 4). The router and the route on the in-memory store,
// with the real AggregateRepository (readAggregates) on an in-memory table, and a fixed clock.
import { describe, expect, it } from 'vitest';
import { MAX_AGE_DAYS, MIN_RATERS } from '../../src/aggregation/config.ts';
import type { AggregateItem } from '../../src/aggregation/rebuild/types.ts';
import { ShelfCommunitySchema } from '../../src/generated/contract.ts';
import type { ShelfCommunity, ShelfCommunityItem } from '../../src/generated/contract.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { AggregateRepository, userPk } from '../../src/repository/index.ts';
import { verifiedUserId } from '../events.ts';
import { RUN_DAY, aggItem, beanItem, storedAggregate, ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, brewBody, harness, shelfBody, withField } from './helpers.ts';
import type { Harness, Response } from './helpers.ts';

const NOW = new Date(`${RUN_DAY}T12:00:00.000Z`);
const DAY = 86_400_000;
const PATH = '/shelf_community';
const OLD = new Date(NOW.getTime() - 90 * DAY).toISOString();
const LIVE: StoredSubscription = { product_id: 'explore_annual', expires_at: '2027-11-27T12:00:00.000Z', source: 'apple_transaction', environment: 'production' };
const LAPSED: StoredSubscription = { ...LIVE, expires_at: new Date(NOW.getTime() - 10 * DAY).toISOString() };
const bean = (n: number): string => ulid(300 + n);

type Entitlement = 'none' | 'free' | 'trial' | 'subscribed' | 'expired';

interface World extends Harness {
  readonly table: FakeTable;
  entitle(state: Entitlement, sub?: string): void;
  /** A catalogue bean with an all-methods item of `raters` raters (none: no item). */
  bean(n: number, raters?: number, over?: Partial<AggregateItem>, status?: string): string;
  put(item: AggregateItem): void;
  shelf(n: number, extra?: Record<string, unknown>, sub?: string): Promise<string>;
  brew(shelfEntryId: string, rated?: boolean, sub?: string): Promise<void>;
  get(options?: { sub?: string | null; query?: string }): Promise<Response>;
}

function world(options: { withAggregates?: boolean } = {}): World {
  const store = new FakeStore();
  store.now = new Date(NOW);
  const table = new FakeTable();
  const aggregates = new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(NOW), sleep: () => Promise.resolve() });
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
    bean(n: number, raters?: number, over: Partial<AggregateItem> = {}, status = 'verified') {
      store.beans.add(bean(n));
      table.put({ ...beanItem(bean(n)), status });
      if (raters !== undefined) table.put(storedAggregate(aggItem({ bean: bean(n), raters, over })));
      return bean(n);
    },
    put(item: AggregateItem) {
      table.put(storedAggregate(item));
    },
    async shelf(n: number, extra: Record<string, unknown> = {}, sub = ALICE_SUB) {
      store.beans.add(bean(n));
      const response = await h.call('POST', '/shelf', { sub, json: shelfBody({ bean_id: bean(n), ...extra }) });
      expect(response.status).toBe(201);
      return (response.body as { shelf_entry_id: string }).shelf_entry_id;
    },
    async brew(shelfEntryId: string, rated = true, sub = ALICE_SUB) {
      const body = rated ? brewBody(shelfEntryId) : withField(brewBody(shelfEntryId), 'rating', undefined);
      expect((await h.call('POST', '/brews', { sub, json: body })).status).toBe(201);
    },
    get(requestOptions = {}) {
      return h.call('GET', PATH, requestOptions);
    },
  });
}

const parsed = (response: Response): ShelfCommunity => ShelfCommunitySchema.parse(response.body);
const keysOf = (item: ShelfCommunityItem): string[] => Object.keys(item).sort();
const byBean = (response: Response): Map<string, ShelfCommunityItem> => new Map(parsed(response).items.map((item) => [item.bean_id, item]));
/** An item of `raters` with every optional part at `part` raters, four notes and a buy-again vote. */
const FULL = (part: number): Partial<AggregateItem> => ({
  buy_again: { yes: 2 * 2520, no: 2520 },
  notes: { berry: 4 * 2520, honey: 3 * 2520, jasmine: 2 * 2520, cocoa: 2520 },
  raters_by_part: { buy_again: part, notes: part, intensities: {}, histograms: {} },
});

describe('a paid caller (trial or subscribed)', () => {
  it.each<Entitlement>(['trial', 'subscribed'])('%s: ok with the overall, raters, verified, buy-again share and at most three notes, most picked first', async (state) => {
    const w = world();
    w.entitle(state);
    w.bean(1, 6, FULL(5), 'unverified');
    await w.shelf(1);
    const response = await w.get();
    expect(response.status).toBe(200);
    expect(response.result.headers?.['cache-control']).toBe('private, no-store');
    expect(parsed(response).items).toEqual([{ bean_id: bean(1), status: 'ok', verified: false, overall: 4, raters: 6, buy_again_share: 0.67, flavour_notes: ['berry', 'honey', 'jasmine'] }]);
  });

  it('a part below MIN_RATERS raters is absent and the rest stays; the response does not say which part or why', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 6, { ...FULL(0), raters_by_part: { buy_again: MIN_RATERS - 1, notes: MIN_RATERS, intensities: {}, histograms: {} } });
    w.bean(2, 6, { ...FULL(0), raters_by_part: { buy_again: MIN_RATERS, notes: MIN_RATERS - 1, intensities: {}, histograms: {} } });
    w.bean(3, 6, FULL(MIN_RATERS - 1));
    for (const n of [1, 2, 3]) await w.shelf(n);
    const items = byBean(await w.get());
    expect(keysOf(items.get(bean(1)) ?? { bean_id: '', status: 'ok' })).toEqual(['bean_id', 'flavour_notes', 'overall', 'raters', 'status', 'verified']);
    expect(keysOf(items.get(bean(2)) ?? { bean_id: '', status: 'ok' })).toEqual(['bean_id', 'buy_again_share', 'overall', 'raters', 'status', 'verified']);
    expect(keysOf(items.get(bean(3)) ?? { bean_id: '', status: 'ok' })).toEqual(['bean_id', 'overall', 'raters', 'status', 'verified']);
  });

  it('no item and MIN_RATERS - 1 raters are not_enough_ratings with bean_id and status only; MIN_RATERS are ok', async () => {
    const w = world();
    w.entitle('subscribed');
    w.bean(1);
    w.bean(2, MIN_RATERS - 1, FULL(MIN_RATERS));
    w.bean(3, MIN_RATERS);
    for (const n of [1, 2, 3]) await w.shelf(n);
    const items = byBean(await w.get());
    expect(items.get(bean(1))).toEqual({ bean_id: bean(1), status: 'not_enough_ratings' });
    expect(items.get(bean(2))).toEqual({ bean_id: bean(2), status: 'not_enough_ratings' });
    expect(items.get(bean(3))).toMatchObject({ status: 'ok', raters: MIN_RATERS });
    expect(response3(items)).not.toMatch(new RegExp(`"raters":(${String(MIN_RATERS - 1)}|0)\\b`));
  });

  it('too old is not_available with bean_id and status only', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 5, { run_day: new Date(NOW.getTime() - (MAX_AGE_DAYS + 1) * DAY).toISOString().slice(0, 10) });
    await w.shelf(1);
    expect(parsed(await w.get()).items).toEqual([{ bean_id: bean(1), status: 'not_available' }]);
  });

  it('a hidden or blocked bean is not_available', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 5);
    w.table.put({ pk: 'MODERATED_BEANS', sk: bean(1), state: 'hidden' });
    await w.shelf(1);
    expect(parsed(await w.get()).items).toEqual([{ bean_id: bean(1), status: 'not_available' }]);
  });

  it('an expired subscription is not paid', async () => {
    const w = world();
    w.entitle('expired');
    w.bean(1, 5);
    await w.shelf(1);
    expect(parsed(await w.get()).items).toEqual([{ bean_id: bean(1), status: 'locked' }]);
  });
});

/** The whole body text of a set of items, for a search for numbers that must not be there. */
const response3 = (items: Map<string, ShelfCommunityItem>): string => JSON.stringify([...items.values()]);

describe('a free caller (give-to-get)', () => {
  it.each<Entitlement>(['free', 'none', 'expired'])('%s: a rated bean is overall_only, an unrated one is locked and its aggregate is not read', async (state) => {
    const w = world();
    w.entitle(state);
    w.bean(1, 6, FULL(6));
    w.bean(2, 6, FULL(6));
    w.bean(3, 6, FULL(6));
    await w.brew(await w.shelf(1), true);
    await w.brew(await w.shelf(2), false);
    await w.shelf(3);
    const response = await w.get();
    expect(response.status).toBe(200);
    const items = byBean(response);
    expect(items.get(bean(1))).toEqual({ bean_id: bean(1), status: 'overall_only', verified: true, overall: 4, raters: 6 });
    expect(items.get(bean(2))).toEqual({ bean_id: bean(2), status: 'locked' });
    expect(items.get(bean(3))).toEqual({ bean_id: bean(3), status: 'locked' });
    // One batch of two keys (the bean and its item): only the rated bean was asked for.
    expect(w.table.batchGets[0]).toBe(2);
  });

  it('with no rated bean nothing of the aggregates is read, and every bean is locked', async () => {
    const w = world();
    w.bean(1, 6);
    w.bean(2, 6);
    await w.shelf(1);
    await w.shelf(2);
    expect(parsed(await w.get()).items).toEqual([
      { bean_id: bean(1), status: 'locked' },
      { bean_id: bean(2), status: 'locked' },
    ]);
    expect(w.table.batchGets).toEqual([]);
    expect(w.table.getCalls).toBe(0);
  });

  it('a locked bean looks the same whether or not data exists', async () => {
    const w = world();
    w.bean(1, 9, FULL(9));
    w.bean(2);
    w.bean(3, 1);
    for (const n of [1, 2, 3]) await w.shelf(n);
    for (const item of parsed(await w.get()).items) expect(item).toEqual({ bean_id: item.bean_id, status: 'locked' });
  });

  it('the MIN_RATERS rule holds for the rated bean: one short is not_enough_ratings, too old is not_available, parts never appear', async () => {
    const w = world();
    w.bean(1, MIN_RATERS - 1, FULL(MIN_RATERS));
    w.bean(2, MIN_RATERS, { run_day: new Date(NOW.getTime() - (MAX_AGE_DAYS + 1) * DAY).toISOString().slice(0, 10) });
    w.bean(3, MIN_RATERS, FULL(MIN_RATERS));
    for (const n of [1, 2, 3]) await w.brew(await w.shelf(n), true);
    const items = byBean(await w.get());
    expect(items.get(bean(1))).toEqual({ bean_id: bean(1), status: 'not_enough_ratings' });
    expect(items.get(bean(2))).toEqual({ bean_id: bean(2), status: 'not_available' });
    expect(keysOf(items.get(bean(3)) ?? { bean_id: '', status: 'ok' })).toEqual(['bean_id', 'overall', 'raters', 'status', 'verified']);
  });

  it('a rated brew on a finished bag unlocks a current bag of the same bean', async () => {
    const w = world();
    w.bean(1, MIN_RATERS);
    await w.brew(await w.shelf(1, { finished: true }), true);
    await w.shelf(1);
    expect(parsed(await w.get()).items).toEqual([{ bean_id: bean(1), status: 'overall_only', verified: true, overall: 4, raters: MIN_RATERS }]);
  });
});

describe('which beans, in which order', () => {
  it('finished bags are left out; a bean on two bags is answered once; the order is the shelf order', async () => {
    const w = world();
    w.entitle('trial');
    for (const n of [1, 2, 3, 4]) w.bean(n, 5);
    await w.shelf(1);
    await w.shelf(2, { position: 1 });
    await w.shelf(3, { finished: true });
    await w.shelf(2);
    await w.shelf(4, { position: 0 });
    expect(parsed(await w.get()).items.map((item) => item.bean_id)).toEqual([bean(4), bean(2), bean(1)]);
  });

  it('a bean no longer in the catalogue or rejected is left out; an empty shelf is an empty list', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 5);
    w.bean(2, 5, {}, 'rejected');
    w.bean(3, 5);
    await w.shelf(1);
    await w.shelf(2);
    await w.shelf(3);
    w.table.remove(`BEAN#${bean(3)}`, 'META');
    expect(parsed(await w.get()).items.map((item) => item.bean_id)).toEqual([bean(1)]);
    expect(parsed(await world().get()).items).toEqual([]);
  });

  it('51 beans give 50, the first 50 of the shelf', async () => {
    const w = world();
    w.entitle('trial');
    for (let n = 0; n < 51; n += 1) {
      w.bean(n, 5);
      await w.shelf(n);
    }
    const items = parsed(await w.get()).items;
    expect(items).toHaveLength(50);
    expect(items.map((item) => item.bean_id)).not.toContain(bean(50));
    // 50 beans are one batch of 100 keys.
    expect(w.table.batchGets[0]).toBe(100);
  });
});

describe('the caller comes from the token only (invariant 3)', () => {
  it("another user's shelf and ratings are unreachable: Bob's rated brew does not unlock Alice's bean, and Alice sees nothing of Bob's beans", async () => {
    const w = world();
    w.bean(1, 5);
    w.bean(2, 5);
    await w.shelf(1);
    await w.brew(await w.shelf(1, {}, BOB_SUB), true, BOB_SUB);
    await w.shelf(2, {}, BOB_SUB);
    const alice = parsed(await w.get());
    expect(alice.items).toEqual([{ bean_id: bean(1), status: 'locked' }]);
    const bob = parsed(await w.get({ sub: BOB_SUB }));
    expect(bob.items.map((item) => item.bean_id)).toEqual([bean(1), bean(2)]);
    expect(bob.items.find((item) => item.bean_id === bean(1))?.status).toBe('overall_only');
  });

  it("a user id in the query is refused and nothing is read; the profile read is the token's own", async () => {
    const w = world();
    w.entitle('trial', BOB_SUB);
    w.bean(1, 5);
    await w.shelf(1);
    const response = await w.get({ query: `user=${BOB_SUB}&sub=${BOB_SUB}` });
    expect(response.status).toBe(400);
    expect(response.result.body).toBeUndefined();
    expect(w.table.batchGets).toEqual([]);
    expect(w.store.calls).not.toContain('shelfCommunityScope');
  });

  it('401 without a token subject', async () => {
    const w = world();
    expect((await w.get({ sub: null })).status).toBe(401);
  });

  it('never 403, whatever the entitlement', async () => {
    for (const state of ['none', 'free', 'expired', 'trial', 'subscribed'] as const) {
      const w = world();
      w.entitle(state);
      expect((await w.get()).status).toBe(200);
    }
  });
});

describe('what the answer holds and what is logged', () => {
  it('no raw total, spread, run stamp or per-part count in any body, and every body fits the contract', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 7, FULL(5));
    await w.shelf(1);
    const text = (await w.get()).result.body ?? '';
    expect(text).not.toMatch(/sum|weighted|count|cups|run_day|histogram|raters_by_part|percent|tenths|denominator|spread|criteria|user/i);
    expect(ShelfCommunitySchema.safeParse(JSON.parse(text)).success).toBe(true);
  });

  it('logs the operation and the status only (ids, outcomes)', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 7);
    await w.shelf(1);
    await w.get();
    const entry = w.logs.at(-1);
    expect(entry).toMatchObject({ operation: 'getShelfCommunity', status: 200 });
    expect(Object.keys(entry ?? {}).sort()).toEqual(expect.not.arrayContaining(['body', 'user', 'sub', 'bean_id']));
  });

  it('without the aggregate store the route fails closed: 500 with no body', async () => {
    const w = world({ withAggregates: false });
    w.entitle('trial');
    await w.shelf(1);
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
  });

  it('a stored aggregate that does not decode is a 500 with no body, not a partial answer', async () => {
    const w = world();
    w.entitle('trial');
    w.bean(1, 5);
    w.table.put({ ...storedAggregate(aggItem({ bean: bean(1), raters: 5 })), raters: 'many' });
    await w.shelf(1);
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
  });
});
