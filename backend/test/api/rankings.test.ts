// GET /rankings (M4-T12; docs/04 F4; ADR 0046 points 3 and 6; ADR 0035 points 10
// and 14; CLAUDE.md invariants 3 and 4). The router and the route on the
// in-memory store, with the real AggregateRepository on an in-memory table
// and a fixed clock.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_AGE_DAYS, MIN_RATERS } from '../../src/aggregation/config.ts';
import type { AggregateItem, RankFacet } from '../../src/aggregation/rebuild/types.ts';
import { RankingPageSchema } from '../../src/generated/contract.ts';
import type { RankingPage } from '../../src/generated/contract.ts';
import { AggregateRepository, userPk } from '../../src/repository/index.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { verifiedUserId } from '../events.ts';
import { RUN_DAY, aggItem, storedAggregate, storedRanking, ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { FakeStore } from './fake-store.ts';
import { ALICE_SUB, BOB_SUB, harness } from './helpers.ts';
import type { Harness, Response } from './helpers.ts';

const NOW = new Date(`${RUN_DAY}T12:00:00.000Z`);
const DAY = 86_400_000;
const OLD = new Date(NOW.getTime() - 90 * DAY).toISOString();
const LIVE: StoredSubscription = { product_id: 'explore_annual', expires_at: '2027-11-27T12:00:00.000Z', source: 'apple_transaction', environment: 'production' };
const LAPSED: StoredSubscription = { ...LIVE, expires_at: new Date(NOW.getTime() - 10 * DAY).toISOString() };
const bean = (n: number): string => ulid(100 + n);
const day = (offset: number): string => new Date(NOW.getTime() + offset * DAY).toISOString().slice(0, 10);

type Entitlement = 'none' | 'free' | 'trial' | 'subscribed' | 'expired';

interface World extends Harness {
  readonly table: FakeTable;
  entitle(state: Entitlement, sub?: string): void;
  /** A stored list (stamped `runDay`) and an all-methods aggregate of each bean with `raters`. */
  list(facet: RankFacet, beans: readonly string[], runDay?: string): void;
  agg(beanId: string, raters?: number, runDay?: string, overallSum?: number): void;
  get(query?: string, sub?: string): Promise<Response>;
}

function world(options: { withAggregates?: boolean } = {}): World {
  const store = new FakeStore();
  store.now = new Date(NOW);
  const table = new FakeTable();
  const aggregates = new AggregateRepository({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(NOW) });
  const h = harness({ store, now: () => new Date(NOW), ...(options.withAggregates === false ? {} : { aggregates }) });
  return Object.assign(h, {
    table,
    entitle(state: Entitlement, sub = ALICE_SUB) {
      const pk = userPk(verifiedUserId(sub));
      if (state === 'none') return;
      store.profiles.set(pk, { locale: 'en', consent: { contribute_to_aggregates: true } });
      const createdAt = state === 'trial' ? new Date(NOW.getTime() - 5 * DAY).toISOString() : OLD;
      const subscription = state === 'subscribed' ? LIVE : state === 'expired' ? LAPSED : undefined;
      store.profileMeta.set(pk, { createdAt, ...(subscription === undefined ? {} : { subscription }) });
    },
    list(facet: RankFacet, beans: readonly string[], runDay = RUN_DAY) {
      table.put(storedRanking({ facet, run_day: runDay, bean_ids: beans }));
    },
    agg(beanId: string, raters = MIN_RATERS, runDay = RUN_DAY, overallSum?: number) {
      const item: AggregateItem = aggItem({ bean: beanId, raters, runDay });
      if (overallSum === undefined) table.put(storedAggregate(item));
      else {
        const w = 2520 * raters;
        table.put(storedAggregate({ ...item, criteria: { ...item.criteria, overall: { weighted_count: w, sum: w * overallSum, sum_of_squares: w * overallSum * overallSum } } }));
      }
    },
    get(query = '', sub = ALICE_SUB) {
      return h.call('GET', '/rankings', { sub, ...(query === '' ? {} : { query }) });
    },
  });
}

const page = (response: Response): RankingPage => RankingPageSchema.parse(response.body);
const ids = (response: Response): string[] => page(response).items.map((i) => i.bean_id);

/** One facet per query filter, with the stored-list facet it reads. */
const FACETS: readonly { readonly name: string; readonly query: string; readonly facet: RankFacet }[] = [
  { name: 'all', query: '', facet: { kind: 'all' } },
  { name: 'origin (by country)', query: 'origin=ethiopia', facet: { kind: 'origin', value: 'ethiopia' } },
  { name: 'process', query: 'process=washed', facet: { kind: 'process', value: 'washed' } },
  { name: 'roast level', query: 'roast_level=light', facet: { kind: 'roast_level', value: 'light' } },
  { name: 'method', query: 'method=v60', facet: { kind: 'method', value: 'v60' } },
  { name: 'price band', query: 'price_band=from_15_to_30', facet: { kind: 'price_band', value: 'from_15_to_30' } },
];

describe('the entitlement (paid only, no give-to-get)', () => {
  it.each<Entitlement>(['none', 'free', 'expired'])('%s: 403 with no body, and nothing is read', async (state) => {
    const w = world();
    w.entitle(state);
    w.list({ kind: 'all' }, [bean(1)]);
    w.agg(bean(1));
    const response = await w.get();
    expect(response.status).toBe(403);
    expect(response.result.body ?? '').toBe('');
    expect(w.table.queryCalls).toBe(0);
    expect(w.table.getCalls).toBe(0);
    expect(w.logs.at(-1)?.error).toBe('entitlement_required');
  });

  it.each<Entitlement>(['trial', 'subscribed'])('%s: 200', async (state) => {
    const w = world();
    w.entitle(state);
    w.list({ kind: 'all' }, [bean(1)]);
    w.agg(bean(1), 5, RUN_DAY, 17);
    const response = await w.get();
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', items: [{ bean_id: bean(1), overall: 4.3, raters: MIN_RATERS }] });
  });

  it('the entitlement comes before the query check (M19-T18): a free caller gets 403, a paid one 400, and nothing is read from the table', async () => {
    const w = world();
    expect((await w.get('origin=atlantis')).status).toBe(403);
    w.entitle('trial');
    expect((await w.get('origin=atlantis')).status).toBe(400);
    expect(w.table.queryCalls).toBe(0);
  });
});

describe.each(FACETS)('facet $name: one short of the minimum, the minimum and one more', ({ query, facet }) => {
  it('lists a bean at MIN_RATERS or more raters and never one below', async () => {
    const w = world();
    w.entitle('trial');
    w.list(facet, [bean(1), bean(2), bean(3), bean(4)]);
    w.agg(bean(1), MIN_RATERS);
    w.agg(bean(2), MIN_RATERS - 1);
    w.agg(bean(4), MIN_RATERS + 1);
    // bean(3): no aggregate item at all
    const response = await w.get(query);
    expect(response.status).toBe(200);
    expect(page(response)).toEqual({ status: 'ok', items: [{ bean_id: bean(1), overall: 4, raters: MIN_RATERS }, { bean_id: bean(4), overall: 4, raters: MIN_RATERS + 1 }] });
  });

  it('an empty facet is an ok page with no items', async () => {
    const w = world();
    w.entitle('trial');
    const response = await w.get(query);
    expect(response.body).toEqual({ status: 'ok', items: [] });
  });

  it('a list of another facet is not read', async () => {
    const w = world();
    w.entitle('trial');
    const other = FACETS.find((f) => f.name !== 'all' && f.facet.kind !== facet.kind) ?? FACETS[1];
    if (other === undefined) throw new Error('no other facet');
    w.list(other.facet, [bean(1)]);
    w.agg(bean(1));
    expect(ids(await w.get(query))).toEqual([]);
  });
});

describe('the filters', () => {
  it('a vocabulary id that is not in the enum of its filter is 400, for every filter', async () => {
    const w = world();
    w.entitle('trial');
    for (const query of ['origin=atlantis', 'process=ethiopia', 'roast_level=burnt', 'method=washed', 'price_band=cheap', 'origin=', 'method=V60', 'process=washed%20']) {
      expect((await w.get(query)).status, query).toBe(400);
    }
  });

  it('two or more filters are 400, also the same one twice and an unknown parameter', async () => {
    const w = world();
    w.entitle('trial');
    for (const query of ['origin=ethiopia&process=washed', 'method=v60&price_band=under_15', 'method=v60&method=v60', 'country=ethiopia', 'limit=0', 'limit=101', 'limit=ten', 'cursor=!']) {
      expect((await w.get(query)).status, query).toBe(400);
    }
  });

  it('a body is 400', async () => {
    const w = world();
    w.entitle('trial');
    expect((await w.call('GET', '/rankings', { body: '{}' })).status).toBe(400);
  });

  it.each(['origin=blend', 'origin=other', 'origin=unknown', 'process=other', 'process=unknown'])('%s is never ranked: an ok page with no items, even with a list stored', async (query) => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, [bean(1)]);
    w.agg(bean(1));
    const response = await w.get(query);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', items: [] });
  });

  it.each(['sumatra', 'java', 'indonesia'])('origin=%s reads the list of its country (indonesia)', async (origin) => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'origin', value: 'indonesia' }, [bean(1)]);
    w.agg(bean(1));
    expect(ids(await w.get(`origin=${origin}`))).toEqual([bean(1)]);
  });

  it('an unranked value with a cursor is 400 and nothing is read', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, [bean(1), bean(2)]);
    w.agg(bean(1));
    w.agg(bean(2));
    const cursor = page(await w.get('limit=1')).next_cursor ?? '';
    expect(cursor).not.toBe('');
    const queries = w.table.queryCalls;
    const gets = w.table.getCalls;
    expect((await w.get(`origin=blend&cursor=${cursor}`)).status).toBe(400);
    expect(w.table.queryCalls).toBe(queries);
    expect(w.table.getCalls).toBe(gets);
  });

  it('a list that names a bean twice is corrupt: 500 with no body', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, [bean(1), bean(1)]);
    w.agg(bean(1));
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body ?? '').toBe('');
  });

  it('a list stored under a facet is read only for that value', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'process', value: 'washed' }, [bean(1)]);
    w.list({ kind: 'process', value: 'natural' }, [bean(2)]);
    w.agg(bean(1));
    w.agg(bean(2));
    expect(ids(await w.get('process=washed'))).toEqual([bean(1)]);
    expect(ids(await w.get('process=natural'))).toEqual([bean(2)]);
  });
});

describe('order and numbers', () => {
  it('follows the stored list, and overall is the all-methods mean in one decimal', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'method', value: 'v60' }, [bean(3), bean(1), bean(2)]);
    w.agg(bean(1), 5, RUN_DAY, 17);
    w.agg(bean(2), 6, RUN_DAY, 15);
    w.agg(bean(3), 7, RUN_DAY, 19);
    const response = await w.get('method=v60');
    expect(page(response).items).toEqual([
      { bean_id: bean(3), overall: 4.8, raters: 7 },
      { bean_id: bean(1), overall: 4.3, raters: MIN_RATERS },
      { bean_id: bean(2), overall: 3.8, raters: 6 },
    ]);
    // Only these three fields: the id, the overall and the distinct raters; no sum, spread or other number.
    for (const item of page(response).items) expect(Object.keys(item).sort()).toEqual(['bean_id', 'overall', 'raters']);
    expect(Object.keys(response.body as object).sort()).toEqual(['items', 'status']);
    expect(response.result.body).not.toMatch(/sum|weighted|run_day|count/i);
  });
});

describe('paging with the cursor', () => {
  const beans = [1, 2, 3, 4, 5].map(bean);

  async function walk(w: World, query: string): Promise<{ pages: string[][]; calls: number }> {
    const pages: string[][] = [];
    let cursor: string | undefined;
    let calls = 0;
    do {
      const response = await w.get([query, cursor === undefined ? '' : `cursor=${cursor}`].filter((q) => q !== '').join('&'));
      expect(response.status).toBe(200);
      const body = page(response);
      pages.push(body.items.map((i) => i.bean_id));
      cursor = body.next_cursor;
      calls += 1;
      expect(calls).toBeLessThan(10);
    } while (cursor !== undefined);
    return { pages, calls };
  }

  it('walks the whole list, in order, with no repeat and no gap, and the last page has no cursor', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, beans);
    for (const b of beans) w.agg(b);
    const { pages } = await walk(w, 'limit=2');
    expect(pages).toEqual([[beans[0], beans[1]], [beans[2], beans[3]], [beans[4]]]);
  });

  it('a page that ends exactly at the list end has no cursor', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, beans);
    for (const b of beans) w.agg(b);
    const response = await w.get('limit=5');
    expect(page(response).next_cursor).toBeUndefined();
    expect(ids(response)).toEqual(beans);
  });

  it('a bean below the minimum or stale in the middle is skipped, and paging goes on across it', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'method', value: 'v60' }, beans);
    w.agg(beans[0] ?? '', MIN_RATERS);
    w.agg(beans[1] ?? '', MIN_RATERS - 1);
    w.agg(beans[2] ?? '', MIN_RATERS, day(-MAX_AGE_DAYS - 1));
    w.agg(beans[3] ?? '', MIN_RATERS, day(-MAX_AGE_DAYS));
    w.agg(beans[4] ?? '', MIN_RATERS);
    const { pages } = await walk(w, 'method=v60&limit=2');
    expect(pages.flat()).toEqual([beans[0], beans[3], beans[4]]);
  });

  it('a list written before the minimum went up is served without the beans that had fewer raters than MIN_RATERS, whatever they held', async () => {
    const w = world();
    w.entitle('trial');
    const listed = Array.from({ length: MIN_RATERS }, (_, i) => bean(i + 1));
    w.list({ kind: 'all' }, listed);
    // Beans 1 to MIN_RATERS - 1 hold one rater fewer each time (including the 3 and 4 the old rule served); the last holds the minimum.
    for (const [i, id] of listed.entries()) w.agg(id, i + 1);
    const response = await w.get('limit=100');
    expect(ids(response)).toEqual([bean(MIN_RATERS)]);
    expect(page(response).items.map((item) => item.raters)).toEqual([MIN_RATERS]);
  });

  it('a page reads at most `limit` aggregates', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, beans);
    for (const b of beans) w.agg(b);
    const before = w.table.getCalls;
    await w.get('limit=2');
    // Two aggregates, each served and so followed by one moderation check (M4-T37).
    expect(w.table.getCalls - before).toBe(4);
  });

  it('a cursor is bound to the list, the caller and the server', async () => {
    const w = world();
    w.entitle('trial');
    w.entitle('trial', BOB_SUB);
    w.list({ kind: 'all' }, beans);
    w.list({ kind: 'method', value: 'v60' }, beans);
    for (const b of beans) w.agg(b);
    const cursor = page(await w.get('limit=2')).next_cursor ?? '';
    expect(cursor).not.toBe('');
    expect((await w.get(`limit=2&cursor=${cursor}`)).status).toBe(200);
    expect((await w.get(`method=v60&limit=2&cursor=${cursor}`)).status).toBe(400);
    expect((await w.get(`limit=2&cursor=${cursor}`, BOB_SUB)).status).toBe(400);
    expect((await w.get(`limit=2&cursor=${cursor.slice(0, -1)}A`)).status).toBe(400);
    expect((await w.get(`limit=2&cursor=${'A'.repeat(60)}`)).status).toBe(400);
  });

  it('a cursor whose bean left the list in the meantime is 400, not a wrong page', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, beans);
    for (const b of beans) w.agg(b);
    const cursor = page(await w.get('limit=2')).next_cursor ?? '';
    w.table.remove('RANK#ALL', RUN_DAY);
    w.list({ kind: 'all' }, [beans[0] ?? '', beans[4] ?? '']);
    expect((await w.get(`limit=2&cursor=${cursor}`)).status).toBe(400);
  });
});

describe('stale items', () => {
  it('a list older than MAX_AGE_DAYS is not_available with no items; at the limit it is served', async () => {
    const w = world();
    w.entitle('trial');
    w.agg(bean(1));
    w.list({ kind: 'all' }, [bean(1)], day(-MAX_AGE_DAYS - 1));
    expect((await w.get()).body).toEqual({ status: 'not_available', items: [] });
    w.table.remove('RANK#ALL', day(-MAX_AGE_DAYS - 1));
    w.list({ kind: 'all' }, [bean(1)], day(-MAX_AGE_DAYS));
    expect(ids(await w.get())).toEqual([bean(1)]);
  });

  it('a list stamped in the future fails closed', async () => {
    const w = world();
    w.entitle('trial');
    w.agg(bean(1));
    w.list({ kind: 'all' }, [bean(1)], day(1));
    expect(page(await w.get()).status).toBe('not_available');
  });

  it('the newest list is the one served when an older one is still stored', async () => {
    const w = world();
    w.entitle('trial');
    w.agg(bean(1));
    w.agg(bean(2));
    w.list({ kind: 'all' }, [bean(2)], day(-2));
    w.list({ kind: 'all' }, [bean(1)], day(-1));
    expect(ids(await w.get())).toEqual([bean(1)]);
  });

  it('a stale aggregate is not listed (the bean is left out, the page is still ok)', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, [bean(1), bean(2)]);
    w.agg(bean(1), 5, day(-MAX_AGE_DAYS - 1));
    w.agg(bean(2));
    expect(page(await w.get())).toEqual({ status: 'ok', items: [{ bean_id: bean(2), overall: 4, raters: MIN_RATERS }] });
  });
});

describe('the served page is checked against the bean bounds (M2-T135)', () => {
  it('the response schema rejects an overall of 7.5', () => {
    const item = (overall: number) => ({ status: 'ok', items: [{ bean_id: bean(1), overall }] });
    expect(RankingPageSchema.safeParse(item(5)).success).toBe(true);
    expect(RankingPageSchema.safeParse(item(7.5)).success).toBe(false);
  });

  it('a stored aggregate that would serve an overall of 7.5 is a 500 with no body', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, [bean(1)]);
    // 30 quarter beans.
    w.agg(bean(1), 5, RUN_DAY, 30);
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body).toBeUndefined();
    expect(w.logs.at(-1)?.error).toBe('CorruptItemError');
  });
});

describe('failures', () => {
  it('without the aggregate store the route is 500 with no body, and an unreadable item is a 500 with no body', async () => {
    const w = world({ withAggregates: false });
    w.entitle('trial');
    const response = await w.get();
    expect(response.status).toBe(500);
    expect(response.result.body ?? '').toBe('');

    const broken = world();
    broken.entitle('trial');
    broken.table.put({ pk: 'RANK#ALL', sk: RUN_DAY, type: 'RANKING', bean_ids: 'x', run_day: RUN_DAY });
    const second = await broken.get();
    expect(second.status).toBe(500);
    expect(second.result.body ?? '').toBe('');
  });

  it('the log has ids and outcomes only', async () => {
    const w = world();
    w.entitle('trial');
    w.list({ kind: 'all' }, [bean(1)]);
    w.agg(bean(1));
    await w.get('limit=1');
    expect(JSON.stringify(w.logs)).not.toMatch(/cursor|ethiopia|bean/i);
  });
});

describe('structure', () => {
  const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
  const code = readFileSync(join(SRC, 'api', 'rankings.ts'), 'utf8').replace(/^\s*\/\/.*$/gm, '');

  it('rankings.ts has no table client and no aggregate or ranking key builder: only the reader it is given', () => {
    expect(code).not.toMatch(/aws-sdk|rankingKey|aggregateAllKey|aggregateMethodKey|RANK#|AGG#|GetCommand|QueryCommand/);
    const imports = [...code.matchAll(/^import (type )?[^;]*? from '([^']+)';$/gms)].map((m) => m[2] ?? '');
    expect(imports.filter((s) => s.includes('repository/'))).toEqual(['../repository/index.ts', '../repository/index.ts']);
  });
});
