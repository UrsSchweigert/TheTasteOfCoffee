// GET /admin/shelf_stats (ADR 0086 point 2, contracts/admin.openapi.yaml 0.13.0): the operator check, the stage
// switch, the page and its cursor, and that no table is read while the switch is off.
import { describe, expect, it } from 'vitest';
import { createAdminReadApi } from '../../src/admin/read-api.ts';
import { AdminShelfStatsPageSchema } from '../../src/generated/admin.ts';
import { AdminRepository } from '../../src/repository/index.ts';
import { SHELF_STATS_PARTITION } from '../../src/shelf-stats/layout.ts';
import { ShelfStatsReader } from '../../src/shelf-stats/read.ts';
import { ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import { ALICE, OPERATOR_CLAIMS, OPERATOR_SUB, adminEvent } from './support.ts';

const TABLE = 'cupmark-test-main';
const PATH = '/admin/shelf_stats';
const COMPUTED_AT = '2026-12-18T02:30:00.000Z';

function statsItem(n: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  const bean = ulid(n);
  return {
    pk: SHELF_STATS_PARTITION,
    sk: `BEAN#${bean}`,
    bean_id: bean,
    people: 3,
    days_until_finished: { p5: 9, p25: 9, p50: 9, p75: 9, p95: 9, n: 3 },
    min_people: 3,
    ...over,
  };
}

function setup(o: { on?: boolean; configured?: boolean; items?: number } = {}) {
  const table = new FakeTable();
  for (let n = 1; n <= (o.items ?? 3); n += 1) table.put(statsItem(n));
  table.put({ pk: SHELF_STATS_PARTITION, sk: 'META', computed_at: COMPUTED_AT });
  let on = o.on ?? true;
  const reader = new ShelfStatsReader({ client: table.client, tableName: TABLE });
  const api = createAdminReadApi({
    store: new AdminRepository({ client: table.client, tableName: TABLE }),
    ...(o.configured === false ? {} : { shelfStats: { enabled: () => Promise.resolve(on), readPage: (options) => reader.readPage(options) } }),
    operatorClientId: 'operator-client-id',
  });
  const call = async (query = '', ...claims: [] | [Record<string, string | number | boolean | string[]> | undefined]) => {
    const result = await api(adminEvent(PATH, query, claims.length === 0 ? OPERATOR_CLAIMS : claims[0]));
    return { status: result.statusCode, body: result.body === undefined ? undefined : (JSON.parse(result.body) as Record<string, unknown>), raw: result.body };
  };
  return { table, call, setSwitch: (value: boolean) => (on = value) };
}

describe('GET /admin/shelf_stats', () => {
  it('serves the exact numbers to the operator, with the time of the last run', async () => {
    const { call } = setup({ items: 2 });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(AdminShelfStatsPageSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      enabled: true,
      computed_at: COMPUTED_AT,
      items: [statsItem(1), statsItem(2)].map(({ pk: _pk, sk: _sk, min_people: _min, ...item }) => item),
    });
  });

  it('every admin of the operator group reads it: another operator subject gets the same page', async () => {
    const { call } = setup();
    const other = await call('', { ...OPERATOR_CLAIMS, sub: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' });
    const first = await call();
    expect(other.status).toBe(200);
    expect(other.body).toEqual(first.body);
    expect(OPERATOR_SUB).not.toBe('0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d');
  });

  describe('is 403 with no body and no read of the table for a caller who is not the operator', () => {
    const REFUSED: [string, Record<string, string | number | boolean | string[]> | undefined][] = [
      ['no authorizer context', undefined],
      ['a token of the app pool', { sub: ALICE, token_use: 'access', client_id: 'app-client-id' }],
      ['an id token of the operator client', { sub: ALICE, token_use: 'id', client_id: 'operator-client-id' }],
      ['a token without a client id', { sub: ALICE, token_use: 'access' }],
      ['empty claims', {}],
    ];
    for (const [name, claims] of REFUSED) {
      it(name, async () => {
        const { call, table } = setup();
        const { status, raw } = await call('', claims);
        expect(status).toBe(403);
        expect(raw).toBeUndefined();
        expect(table.queryCalls + table.getCalls).toBe(0);
      });
    }
  });

  it('is 403 when the operator client is not configured', async () => {
    const table = new FakeTable();
    const api = createAdminReadApi({
      store: new AdminRepository({ client: table.client, tableName: TABLE }),
      shelfStats: { enabled: () => Promise.resolve(true), readPage: () => Promise.reject(new Error('must not be read')) },
      operatorClientId: undefined,
    });
    expect((await api(adminEvent(PATH, '', OPERATOR_CLAIMS))).statusCode).toBe(403);
  });

  it('answers enabled false with no numbers, no time and no read of the table while the switch is off', async () => {
    const { call, table, setSwitch } = setup({ on: false });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toEqual({ enabled: false, items: [] });
    expect(table.queryCalls + table.getCalls).toBe(0);
    setSwitch(true);
    expect((await call()).body).toMatchObject({ enabled: true });
  });

  it('is 404 when the statistics are not wired into the function', async () => {
    expect((await setup({ configured: false }).call()).status).toBe(404);
  });

  it('answers an empty page with no time before the first run', async () => {
    const table = new FakeTable();
    const reader = new ShelfStatsReader({ client: table.client, tableName: TABLE });
    const api = createAdminReadApi({
      store: new AdminRepository({ client: table.client, tableName: TABLE }),
      shelfStats: { enabled: () => Promise.resolve(true), readPage: (o) => reader.readPage(o) },
      operatorClientId: 'operator-client-id',
    });
    const result = await api(adminEvent(PATH, '', OPERATOR_CLAIMS));
    expect(JSON.parse(result.body ?? '')).toEqual({ enabled: true, items: [] });
  });

  it('pages in bean id order with a cursor that holds a sort key only, and never repeats or skips a coffee', async () => {
    const { call } = setup({ items: 5 });
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const { status, body } = await call(`limit=2${cursor === undefined ? '' : `&cursor=${cursor}`}`);
      expect(status).toBe(200);
      const items = (body?.items ?? []) as { bean_id: string }[];
      expect(items.length).toBeLessThanOrEqual(2);
      seen.push(...items.map((item) => item.bean_id));
      cursor = body?.next_cursor as string | undefined;
      pages += 1;
    } while (cursor !== undefined && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual([1, 2, 3, 4, 5].map(ulid));
  });

  it('has no next cursor when the last page is exactly full', async () => {
    const { call } = setup({ items: 4 });
    const first = await call('limit=2');
    const second = await call(`limit=2&cursor=${String(first.body?.next_cursor)}`);
    expect(second.body?.next_cursor).toBeUndefined();
    expect((second.body?.items as unknown[]).length).toBe(2);
  });

  it('is 400 for a limit, a cursor or a query name it does not accept', async () => {
    const { call } = setup();
    expect((await call('limit=0')).status).toBe(400);
    expect((await call('limit=101')).status).toBe(400);
    expect((await call('limit=x')).status).toBe(400);
    expect((await call('cursor=not*a*cursor')).status).toBe(400);
    // A well-formed cursor that is not a position in this list (here, a sort key of another partition).
    expect((await call(`cursor=${Buffer.from('USER#x', 'utf8').toString('base64url')}`)).status).toBe(400);
    expect((await call('bean_id=x')).status).toBe(400);
    expect((await call('user_id=x')).status).toBe(400);
  });

  it('never returns a coffee of fewer than 3 people or an item stored before ADR 0125', async () => {
    const { call, table } = setup({ items: 1 });
    table.put({ ...statsItem(2), min_people: undefined, people: 1, bags: 1, finished_bags: 0, finished_with_date: 0, left_out: 0, days_until_finished: { n: 0 } });
    // Old shape with enough people: its days may still be one person's, so it is not served either.
    table.put({ ...statsItem(3), min_people: undefined, bags: 9, finished_bags: 1, finished_with_date: 1, left_out: 0 });
    const { status, body } = await call();
    expect(status).toBe(200);
    expect((body?.items as { bean_id: string }[]).map((item) => item.bean_id)).toEqual([ulid(1)]);
  });

  it('is 500, and sends nothing, for a current item below the minimum or with days of fewer than 3 bags', async () => {
    for (const over of [{ people: 2 }, { days_until_finished: { p5: 9, p25: 9, p50: 9, p75: 9, p95: 9, n: 1 } }]) {
      const { call, table } = setup();
      table.put(statsItem(9, over));
      const { status, raw } = await call();
      expect(status).toBe(500);
      expect(raw).toBeUndefined();
    }
  });

  it('is 500, and sends nothing, for a stored item that does not fit its schema', async () => {
    const { call, table } = setup();
    table.put(statsItem(9, { people: 'many' }));
    const { status, raw } = await call();
    expect(status).toBe(500);
    expect(raw).toBeUndefined();
  });

  it('is 500 for a stored item with an attribute the contract does not allow (for example a person)', async () => {
    const { call, table } = setup();
    table.put(statsItem(9, { user_id: ALICE }));
    expect((await call()).status).toBe(500);
  });

  it('reads with GetItem and Query: one Query, the meta item and one bean item per listed coffee, no Scan', async () => {
    const { call, table } = setup();
    await call();
    expect(table.scanCalls).toBe(0);
    expect(table.queryCalls).toBe(1);
    expect(table.getCalls).toBe(1 + 3);
    expect(table.batchGets).toEqual([]);
  });
});

describe('the coffee name on GET /admin/shelf_stats', () => {
  const bean = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ pk: `BEAN#${ulid(n)}`, sk: 'META', type: 'bean', beanId: ulid(n), status: 'verified', ...over });
  const names = (body: Record<string, unknown> | undefined): (string | undefined)[] => ((body?.items ?? []) as { name?: string }[]).map((item) => item.name);

  it('carries the curated name, else the Open Food Facts name, and leaves the numbers as they were', async () => {
    const { call, table } = setup();
    table.put(bean(1, { curated: { name: 'Kuchen Blend', makerId: ulid(50), maker: 'Rösterei', revision: 1 }, openFoodFacts: { name: 'Other' } }));
    table.put(bean(2, { openFoodFacts: { name: 'Espresso Classico' } }));
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(AdminShelfStatsPageSchema.safeParse(body).success).toBe(true);
    expect(names(body)).toEqual(['Kuchen Blend', 'Espresso Classico', undefined]);
    const plain = ((body?.items ?? []) as Record<string, unknown>[]).map(({ name: _name, ...item }) => item);
    expect(plain).toEqual([statsItem(1), statsItem(2), statsItem(3)].map(({ pk: _pk, sk: _sk, min_people: _min, ...item }) => item));
  });

  it('has no name key for a missing bean item, a bean without a name, a CoffeeDB catalogue bean and a name outside the contract', async () => {
    const { call, table } = setup({ items: 5 });
    // bean 1: no item at all.
    table.put(bean(2)); // no name
    table.put(bean(3, { catalogue_coffee_id: ulid(60) })); // the name is joined at read time, not held here
    table.put(bean(4, { openFoodFacts: { name: 'x'.repeat(151) } }));
    table.put(bean(5, { openFoodFacts: { brand: 'Only a brand' } }));
    const { status, body, raw } = await call();
    expect(status).toBe(200);
    for (const item of (body?.items ?? []) as Record<string, unknown>[]) expect('name' in item).toBe(false);
    expect(raw).not.toContain('"name"');
  });

  it('reads one GetItem per listed coffee of the page only, on the bean key, and never the shelf or a person', async () => {
    const { table } = setup({ items: 5 });
    const keys: string[] = [];
    const send = table.client.send.bind(table.client) as (command: { constructor: { name: string }; input: { Key?: { pk: string; sk: string } } }) => Promise<unknown>;
    const spy = { send: (command: Parameters<typeof send>[0]) => { if (command.constructor.name === 'GetCommand' && command.input.Key !== undefined) keys.push(`${command.input.Key.pk} ${command.input.Key.sk}`); return send(command); } };
    const reader = new ShelfStatsReader({ client: spy as never, tableName: TABLE });
    const page = await reader.readPage({ limit: 2 });
    expect(page.items.length).toBe(2);
    expect(keys.sort()).toEqual([`ADMIN#SHELFSTATS META`, `BEAN#${ulid(1)} META`, `BEAN#${ulid(2)} META`].sort());
    expect(table.scanCalls).toBe(0);
  });

  it('gives no name for a bean whose read fails, keeps the page and the other names, and logs the bean id only', async () => {
    const table = new FakeTable();
    for (let n = 1; n <= 3; n += 1) table.put(statsItem(n));
    table.put(bean(1, { openFoodFacts: { name: 'One' } }));
    table.put(bean(2, { openFoodFacts: { name: 'Two' } }));
    table.put(bean(3, { openFoodFacts: { name: 'Three' } }));
    const real = table.client.send.bind(table.client) as (command: { input: { Key?: { pk: string } } }) => Promise<unknown>;
    const failing = { send: (command: { input: { Key?: { pk: string } } }) => (command.input.Key?.pk === `BEAN#${ulid(2)}` ? Promise.reject(new Error('throttled secret detail')) : real(command)) };
    const logged: unknown[] = [];
    const reader = new ShelfStatsReader({ client: failing as never, tableName: TABLE, log: (entry) => logged.push(entry) });
    const page = await reader.readPage({ limit: 10 });
    expect(page.items.map((item) => item.name)).toEqual(['One', undefined, 'Three']);
    expect(page.items[1]?.people).toBe(3);
    expect(logged).toEqual([{ operation: 'adminListShelfStats', error: 'ShelfStatsNameUnread', bean_id: ulid(2) }]);
  });

  it('is still 500 for a statistics item that holds a name itself: the name is never stored with the numbers', async () => {
    const { call, table } = setup();
    table.put(statsItem(9, { name: 'Stored name' }));
    expect((await call()).status).toBe(500);
  });
});
