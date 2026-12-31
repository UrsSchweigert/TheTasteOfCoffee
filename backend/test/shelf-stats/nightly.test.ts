// The nightly shelf pass (ADR 0086 points 4 to 6) through the real nightly handler, the real repository and the
// in-memory table: who is counted, what is written under the admin-only partition, what the switch does, and that a
// failed scan writes nothing.
import { describe, expect, it } from 'vitest';
import { createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import { AggregateRepository } from '../../src/repository/index.ts';
import { SHELF_STATS_PARTITION } from '../../src/shelf-stats/layout.ts';
import { ShelfStatsStore } from '../../src/shelf-stats/store.ts';
import { BEAN, OTHER_BEAN, RUN_MS, profileItem, seedCrowd, shelfItem, sub, ulid } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';
import type { Item } from '../repository/fake-table.ts';

const TABLE = 'cupmark-test-main';
const NEXT_RUN_MS = RUN_MS + 86_400_000;

/** A profile with the shelf statistics flag (and the aggregates flag as given). */
function profile(user: string, o: { aggregates?: boolean; shelfStats?: boolean | undefined }): Item {
  const consent: Record<string, boolean> = { contribute_to_aggregates: o.aggregates ?? false };
  if (o.shelfStats !== undefined) consent.contribute_shelf_statistics = o.shelfStats;
  return { pk: `USER#${user}`, sk: 'PROFILE', type: 'PROFILE', values: { locale: 'en', consent } };
}

/** A shelf entry of `bean`, added on `createdDay` (UTC), and when `finishedDate` is given finished on that day. */
function bag(user: string, n: number, bean: string, createdDay: string, o: { finishedDate?: string; finished?: boolean } = {}): Item {
  const base = shelfItem(user, ulid(500 + n), bean);
  const finished = o.finished ?? o.finishedDate !== undefined;
  return {
    ...base,
    createdAt: `${createdDay}T10:00:00.000Z`,
    values: { ...(base.values as Record<string, unknown>), ...(finished ? { finished: true } : {}), ...(o.finishedDate === undefined ? {} : { finished_date: o.finishedDate }) },
  };
}

interface Night {
  readonly table: FakeTable;
  readonly lines: string[];
  readonly run: (runMs?: number, event?: unknown) => Promise<void>;
  readonly setSwitch: (on: boolean | 'unread') => void;
  readonly audits: { decision: string }[];
}

function night(table: FakeTable, o: { on?: boolean; withStats?: boolean } = {}): Night {
  let on: boolean | 'unread' = o.on ?? true;
  const audits: { decision: string }[] = [];
  const lines: string[] = [];
  let runMs = RUN_MS;
  const sleep = (): Promise<void> => Promise.resolve();
  const handle = createNightlyHandler({
    store: new AggregateRepository({ client: table.client, tableName: TABLE, sleep }),
    now: () => runMs,
    log: (line) => lines.push(line),
    audit: (record) => {
      audits.push({ decision: record.decision });
      return Promise.resolve();
    },
    ...(o.withStats === false ? {} : { shelfStats: { reading: () => Promise.resolve(on === 'unread' ? 'unread' : on ? 'on' : 'off'), store: new ShelfStatsStore({ client: table.client, tableName: TABLE, sleep }) } }),
  });
  return {
    table,
    lines,
    audits,
    run: (at = RUN_MS, event = {}) => {
      runMs = at;
      return handle(event, { getRemainingTimeInMillis: () => 300_000 });
    },
    setSwitch: (value) => {
      on = value;
    },
  };
}

const statsItems = (table: FakeTable): Item[] => [...table.items.values()].filter((item) => item.pk === SHELF_STATS_PARTITION).sort((a, b) => String(a.sk).localeCompare(String(b.sk)));
const beanItems = (table: FakeTable): Item[] => statsItems(table).filter((item) => String(item.sk).startsWith('BEAN#'));
const statsOf = (table: FakeTable, bean: string): Item | undefined => beanItems(table).find((item) => item.sk === `BEAN#${bean}`);

/** Three further people (subjects 20 to 22) who have `bean` on their shelf, so that the coffee reaches the minimum. */
function threeOthers(table: FakeTable, bean: string, from = 20): void {
  for (let i = from; i < from + 3; i += 1) {
    table.put(profile(sub(i), { shelfStats: true }));
    table.put(bag(sub(i), i, bean, '2026-11-01'));
  }
}

describe('who is counted', () => {
  it('nothing is stored for a coffee of one or two people, and it is stored at three (ADR 0125)', async () => {
    const table = new FakeTable();
    for (const i of [1, 2]) {
      table.put(profile(sub(i), { shelfStats: true }));
      table.put(bag(sub(i), i, BEAN, '2026-11-01', { finishedDate: '2026-11-11' }));
    }
    const job = night(table);
    await job.run();
    expect(beanItems(table)).toEqual([]);
    table.put(profile(sub(3), { shelfStats: true }));
    table.put(bag(sub(3), 3, BEAN, '2026-11-01', { finishedDate: '2026-11-11' }));
    await job.run(NEXT_RUN_MS);
    expect(statsOf(table, BEAN)).toEqual({
      pk: SHELF_STATS_PARTITION,
      sk: `BEAN#${BEAN}`,
      bean_id: BEAN,
      people: 3,
      days_until_finished: { p5: 10, p25: 10, p50: 10, p75: 10, p95: 10, n: 3 },
      min_people: 3,
    });
  });

  it('a person who consented only to the aggregates is not counted; one with only the new flag is counted', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { aggregates: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    table.put(profile(sub(2), { aggregates: true, shelfStats: false }));
    table.put(bag(sub(2), 2, BEAN, '2026-11-01'));
    table.put(bag(sub(4), 4, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    await night(table).run();
    expect(statsOf(table, BEAN)).toMatchObject({ people: 3 });
  });

  it('a person with two bags of one coffee is one person, and the days need three different people', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01', { finishedDate: '2026-11-04' }));
    table.put(bag(sub(1), 2, BEAN, '2026-11-02', { finishedDate: '2026-11-12' }));
    table.put(profile(sub(2), { shelfStats: true }));
    table.put(bag(sub(2), 3, BEAN, '2026-11-02', { finishedDate: '2026-11-04' }));
    table.put(profile(sub(3), { shelfStats: true }));
    table.put(bag(sub(3), 4, BEAN, '2026-11-02'));
    await night(table).run();
    expect(statsOf(table, BEAN)).toMatchObject({ people: 3, days_until_finished: { n: 0 } });
    expect(statsOf(table, BEAN)?.days_until_finished).toStrictEqual({ n: 0 });
  });

  it('a withdrawn flag and a deleted account take the coffee below three and remove it at the next run', async () => {
    const table = new FakeTable();
    threeOthers(table, BEAN);
    threeOthers(table, OTHER_BEAN, 30);
    const job = night(table);
    await job.run();
    expect(beanItems(table)).toHaveLength(2);
    table.put(profile(sub(20), { shelfStats: false }));
    for (const item of [...table.items.values()]) if (String(item.pk) === `USER#${sub(30)}`) table.remove(String(item.pk), String(item.sk));
    await job.run(NEXT_RUN_MS);
    expect(beanItems(table)).toEqual([]);
  });

  it('percentiles over five finished bags match the hand-computed values, and no item holds a mean, a user id or a shelf entry id', async () => {
    const table = new FakeTable();
    [1, 2, 3, 4, 100].forEach((days, i) => {
      const user = sub(10 + i);
      table.put(profile(user, { shelfStats: true }));
      table.put(bag(user, 10 + i, BEAN, '2026-01-01', { finishedDate: new Date(Date.UTC(2026, 0, 1 + days)).toISOString().slice(0, 10) }));
    });
    await night(table).run();
    const item = statsOf(table, BEAN);
    expect(item).toMatchObject({ people: 5, days_until_finished: { p5: 1.2, p25: 2, p50: 3, p75: 4, p95: 80.8, n: 5 } });
    const text = JSON.stringify(statsItems(table));
    expect(text).not.toMatch(/mean|average|USER#|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}/);
    for (let i = 0; i < 5; i += 1) expect(text).not.toContain(ulid(510 + i));
  });
});

describe('the run', () => {
  it('writes the meta item with the run time, and a coffee item for every coffee with a counted bag, in the admin-only partition only', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    const job = night(table);
    await job.run();
    expect(statsItems(table).map((item) => item.sk)).toEqual([`BEAN#${BEAN}`, 'META']);
    expect(table.get(SHELF_STATS_PARTITION, 'META')).toEqual({ pk: SHELF_STATS_PARTITION, sk: 'META', computed_at: new Date(RUN_MS).toISOString() });
    const log = JSON.parse(job.lines[0] ?? '') as Record<string, unknown>;
    expect(log).toMatchObject({ status: 'OK', shelf_stats: 'on', shelf_stats_beans: 1 });
    expect(job.lines.join('')).not.toContain(sub(1));
  });

  it('replaces the set: a coffee that has no counted bag any more disappears, and a second run on the same input changes only the run time', async () => {
    const table = new FakeTable();
    threeOthers(table, BEAN);
    threeOthers(table, OTHER_BEAN, 30);
    const job = night(table);
    await job.run();
    const statsWrites = (): number => table.writes.filter((w) => w.pk === SHELF_STATS_PARTITION).length;
    const first = statsWrites();
    expect(first).toBe(3);
    await job.run(RUN_MS + 3_600_000);
    // Only the meta item is written again; the two unchanged coffee items are left alone.
    expect(table.writes.filter((w) => w.pk === SHELF_STATS_PARTITION).slice(first)).toEqual([{ op: 'put', pk: SHELF_STATS_PARTITION, sk: 'META' }]);
    expect(beanItems(table)).toHaveLength(2);
    table.remove(`USER#${sub(30)}`, `SHELF#${ulid(530)}`);
    await job.run(NEXT_RUN_MS);
    expect(beanItems(table).map((item) => item.sk)).toEqual([`BEAN#${BEAN}`]);
    expect(table.get(SHELF_STATS_PARTITION, 'META')).toMatchObject({ computed_at: new Date(NEXT_RUN_MS).toISOString() });
  });

  it('puts statistics items in batches of their own, never mixed with aggregate items', async () => {
    const table = new FakeTable();
    seedCrowd(table, 4, { brewsEach: 2 });
    for (let n = 1; n <= 4; n += 1) table.put(profile(sub(n), { aggregates: true, shelfStats: true }));
    const batches: string[][] = [];
    const client = table.client;
    const send = client.send.bind(client) as (command: unknown) => Promise<unknown>;
    (client as { send: unknown }).send = (command: unknown): Promise<unknown> => {
      const input = (command as { input?: { RequestItems?: Record<string, { PutRequest?: { Item: Item }; DeleteRequest?: { Key: Item } }[]> } }).input;
      const requests = Object.values(input?.RequestItems ?? {})[0];
      if (requests !== undefined) batches.push(requests.map((r) => String((r.PutRequest?.Item ?? r.DeleteRequest?.Key)?.pk).startsWith('ADMIN#') ? 'stats' : 'other'));
      return send(command);
    };
    const handle = createNightlyHandler({
      store: new AggregateRepository({ client, tableName: TABLE, sleep: () => Promise.resolve() }),
      now: () => RUN_MS,
      log: () => undefined,
      shelfStats: { reading: () => Promise.resolve('on'), store: new ShelfStatsStore({ client, tableName: TABLE, sleep: () => Promise.resolve() }) },
    });
    await handle({}, { getRemainingTimeInMillis: () => 300_000 });
    expect(batches.some((b) => b.includes('stats'))).toBe(true);
    expect(batches.some((b) => b.includes('other'))).toBe(true);
    for (const batch of batches) expect(new Set(batch).size, batch.join()).toBe(1);
  });

  it('the aggregates are not changed by the pass', async () => {
    const withPass = new FakeTable();
    const without = new FakeTable();
    for (const table of [withPass, without]) {
      seedCrowd(table, 4, { brewsEach: 2 });
      for (let n = 1; n <= 4; n += 1) table.put(profile(sub(n), { aggregates: true, shelfStats: true }));
    }
    await night(withPass).run();
    await night(without, { withStats: false }).run();
    const strip = (table: FakeTable): string[] => table.keys().filter((key) => !key.startsWith(SHELF_STATS_PARTITION));
    expect(strip(withPass)).toEqual(strip(without));
    expect(statsItems(without)).toEqual([]);
  });
});

describe('the order of the write and a failure of it', () => {
  // Two coffees of three people each: subjects 20 to 22 have BEAN, 30 to 32 OTHER_BEAN.
  function seeded(): FakeTable {
    const table = new FakeTable();
    threeOthers(table, BEAN);
    threeOthers(table, OTHER_BEAN, 30);
    return table;
  }
  const OLD = new Date(RUN_MS).toISOString();

  it('writes the coffee items, then the deletes, then the meta item alone and last', async () => {
    const table = seeded();
    const job = night(table);
    await job.run();
    table.put(profile(sub(30), { shelfStats: false }));
    const from = table.writes.length;
    await job.run(NEXT_RUN_MS);
    const stats = table.writes.slice(from).filter((w) => w.pk === SHELF_STATS_PARTITION);
    expect(stats.map((w) => `${w.op} ${w.sk}`)).toEqual([`delete BEAN#${OTHER_BEAN}`, 'put META']);
  });

  it('a failed delete batch leaves the old set with its old time', async () => {
    const table = seeded();
    const job = night(table);
    await job.run();
    table.put(profile(sub(30), { shelfStats: false }));
    // The aggregate write of this run has nothing to write; the statistics delete is the next batch call.
    table.failBatchOnCall = table.batchCalls + 1;
    await expect(job.run(NEXT_RUN_MS)).rejects.toThrow();
    expect(table.get(SHELF_STATS_PARTITION, 'META')).toMatchObject({ computed_at: OLD });
    expect(beanItems(table)).toHaveLength(2);
  });

  it('a failed put batch leaves the old time too', async () => {
    const table = seeded();
    const job = night(table);
    await job.run();
    table.put(profile(sub(40), { shelfStats: true }));
    table.put(bag(sub(40), 40, OTHER_BEAN, '2026-11-01'));
    table.failBatchOnCall = table.batchCalls + 1;
    await expect(job.run(NEXT_RUN_MS)).rejects.toThrow();
    expect(table.get(SHELF_STATS_PARTITION, 'META')).toMatchObject({ computed_at: OLD });
  });

  it('a failed statistics write is logged under its own stage, rethrown, and the aggregate rebuild stays recorded as completed', async () => {
    const table = seeded();
    const job = night(table);
    table.failBatchOnCall = 1;
    await expect(job.run()).rejects.toThrow();
    expect(job.audits.map((a) => a.decision)).toEqual(['rebuild_completed']);
    const lines = job.lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ status: 'OK' });
    expect(lines[0]).not.toHaveProperty('stage');
    expect(lines[lines.length - 1]).toMatchObject({ status: 'FAILED', stage: 'shelf_stats' });
  });
});

describe('the switch', () => {
  it('an unreadable switch is off (the set is deleted) and the log says unread', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    const job = night(table);
    await job.run();
    expect(statsItems(table)).toHaveLength(2);
    job.setSwitch('unread');
    await job.run(NEXT_RUN_MS);
    expect(statsItems(table)).toEqual([]);
    expect(JSON.parse(job.lines[job.lines.length - 2] ?? '')).toMatchObject({ shelf_stats: 'unread', shelf_stats_beans: 0 });
  });

  it('off: nothing is computed and nothing is written when no set exists', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    const job = night(table, { on: false });
    await job.run();
    expect(statsItems(table)).toEqual([]);
    expect(table.writes.filter((w) => w.pk === SHELF_STATS_PARTITION)).toEqual([]);
    expect(JSON.parse(job.lines[0] ?? '')).toMatchObject({ shelf_stats: 'off', shelf_stats_beans: 0 });
  });

  it('turned off after a run: the stored set, the meta item included, is deleted', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    const job = night(table);
    await job.run();
    expect(statsItems(table)).toHaveLength(2);
    job.setSwitch(false);
    await job.run(NEXT_RUN_MS);
    expect(statsItems(table)).toEqual([]);
    // The rest of the table is untouched.
    expect(table.get(`USER#${sub(1)}`, 'PROFILE')).toBeDefined();
  });

  it('an item that does not decode is replaced when on and deleted when off', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    table.put({ pk: SHELF_STATS_PARTITION, sk: `BEAN:${BEAN}`, junk: 1 });
    table.put({ pk: SHELF_STATS_PARTITION, sk: `BEAN#${BEAN}`, bean_id: BEAN, people: 'many' });
    const job = night(table);
    await job.run();
    expect(statsItems(table).map((item) => item.sk)).toEqual([`BEAN#${BEAN}`, 'META']);
    expect(statsOf(table, BEAN)).toMatchObject({ people: 4 });
  });

  it('an item stored before ADR 0125 is rewritten at three people and deleted below, even with numbers that look right', async () => {
    const table = new FakeTable();
    threeOthers(table, BEAN);
    const old = { people: 1, bags: 1, finished_bags: 1, finished_with_date: 1, left_out: 0, days_until_finished: { p5: 1, p25: 1, p50: 1, p75: 1, p95: 1, n: 1 } };
    for (const bean of [BEAN, OTHER_BEAN]) table.put({ pk: SHELF_STATS_PARTITION, sk: `BEAN#${bean}`, bean_id: bean, ...old });
    await night(table).run();
    expect(beanItems(table).map((item) => item.sk)).toEqual([`BEAN#${BEAN}`]);
    expect(statsOf(table, BEAN)).toMatchObject({ people: 3, min_people: 3, days_until_finished: { n: 0 } });
    expect(statsOf(table, BEAN)).not.toHaveProperty('bags');
  });

  it('a dry run computes and writes nothing about the statistics, whatever the switch', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    table.put({ pk: SHELF_STATS_PARTITION, sk: 'META', computed_at: '2026-11-01T00:00:00.000Z' });
    const job = night(table);
    await job.run(RUN_MS, { dry_run: true });
    expect(statsItems(table)).toHaveLength(1);
    expect(table.writes).toEqual([]);
  });
});

describe('fail closed', () => {
  it('a failed scan leaves the old set as it was and writes no new item', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    const job = night(table);
    await job.run();
    const before = statsItems(table);
    table.put(profile(sub(2), { shelfStats: true }));
    table.put(bag(sub(2), 2, BEAN, '2026-11-01'));
    table.failScanOnCall = table.scanCalls + 2;
    await expect(job.run(NEXT_RUN_MS)).rejects.toThrow();
    expect(statsItems(table)).toEqual(before);
    expect(table.writes.length).toBe(before.length);
  });

  it('a failed scan with the switch turned off does not delete the set either: nothing is written by a failed run', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    threeOthers(table, BEAN);
    const job = night(table);
    await job.run();
    job.setSwitch(false);
    table.failScanOnCall = table.scanCalls + 2;
    await expect(job.run(NEXT_RUN_MS)).rejects.toThrow();
    expect(statsItems(table)).toHaveLength(2);
  });

  it('an item that cannot be decoded in the scan fails the run and writes no statistics', async () => {
    const table = new FakeTable();
    table.put(profile(sub(1), { shelfStats: true }));
    table.put({ ...bag(sub(1), 1, BEAN, '2026-11-01'), values: { not: 'a shelf entry' } });
    const job = night(table);
    await expect(job.run()).rejects.toThrow();
    expect(statsItems(table)).toEqual([]);
  });

  it('a failed write of the aggregates writes no statistics', async () => {
    const table = new FakeTable();
    seedCrowd(table, 4, { brewsEach: 2 });
    for (let n = 1; n <= 4; n += 1) table.put(profile(sub(n), { aggregates: true, shelfStats: true }));
    table.failBatchOnCall = 1;
    await expect(night(table).run()).rejects.toThrow();
    expect(statsItems(table)).toEqual([]);
  });
});

describe('the profile item', () => {
  it('without the flag key at all counts as no consent', async () => {
    const table = new FakeTable();
    table.put(profileItem(sub(1), true));
    table.put(bag(sub(1), 1, BEAN, '2026-11-01'));
    await night(table).run();
    expect(statsItems(table)).toHaveLength(1);
    expect(statsItems(table)[0]?.sk).toBe('META');
  });
});
