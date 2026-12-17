// The nightly rebuild under the sharing switch (ADR 0102 points 1, 3 and 7): who counts is decided from the
// entitlement computed at the run time (one function with the profile routes), not from `contribute_to_aggregates`.
// With the switch off the rebuild is what it was. The 3-rater minimum (invariant 4) is unchanged.
import { describe, expect, it } from 'vitest';
import { createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { AggregateRepository } from '../../src/repository/index.ts';
import { scanForRebuild } from '../../src/repository/scan.ts';
import { harness as apiHarness } from '../api/helpers.ts';
import { FakeStore } from '../api/fake-store.ts';
import { BEAN, DAY, RUN_MS, runNight, seedCrowd, sub } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';

const TABLE = 'cupmark-test-main';
const OLD = '2026-01-01T00:00:00.000Z';
const iso = (ms: number): string => new Date(ms).toISOString();
const subscription = (expiresMs: number, revoked?: string): StoredSubscription => ({ product_id: 'explore_annual', expires_at: iso(expiresMs), source: 'apple_transaction', environment: 'production', ...(revoked === undefined ? {} : { revoked_at: revoked }) });

interface Person {
  readonly n: number;
  readonly contribute: boolean;
  readonly optOut?: boolean;
  readonly created?: string;
  readonly subscription?: StoredSubscription;
}

/** Overwrites the profile items of a crowd made by seedCrowd (users 1..n) with the given people. */
function withProfiles(people: readonly Person[], extra = 0): FakeTable {
  const table = new FakeTable();
  seedCrowd(table, people.length + extra, { brewsEach: 1 });
  for (const p of people) {
    table.put({
      pk: `USER#${sub(p.n)}`,
      sk: 'PROFILE',
      type: 'PROFILE',
      values: { locale: 'en', consent: { contribute_to_aggregates: p.contribute, ...(p.optOut === undefined ? {} : { sharing_opt_out: p.optOut }) } },
      createdAt: p.created ?? OLD,
      ...(p.subscription === undefined ? {} : { subscription: p.subscription }),
    });
  }
  return table;
}

function night(table: FakeTable, o: { runMs?: number; sharing?: boolean | 'absent' } = {}): { lines: Record<string, unknown>[]; run: () => Promise<Record<string, unknown>>; repo: AggregateRepository } {
  const runMs = o.runMs ?? RUN_MS;
  const repo = new AggregateRepository({ client: table.client, tableName: TABLE, sleep: () => Promise.resolve(), now: () => new Date(runMs) });
  const lines: Record<string, unknown>[] = [];
  const handle = createNightlyHandler({
    store: repo,
    now: () => runMs,
    log: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
    ...(o.sharing === 'absent' ? {} : { sharingOn: () => Promise.resolve(o.sharing === true) }),
  });
  return {
    lines,
    repo,
    run: async () => {
      await handle({}, { getRemainingTimeInMillis: () => 300_000 });
      return lines.at(-1) ?? {};
    },
  };
}

/** The aggregate, ranking and top items of a table, sorted. */
const outputs = (table: FakeTable): unknown[] =>
  [...table.items.values()].filter((item) => item.type === 'AGGREGATE' || item.type === 'RANKING').sort((a, b) => `${String(a.pk)}|${String(a.sk)}`.localeCompare(`${String(b.pk)}|${String(b.sk)}`));

describe('switch off: the rebuild is what it was', () => {
  const mixed = (): FakeTable =>
    withProfiles([
      { n: 1, contribute: true },
      { n: 2, contribute: false },
      { n: 3, contribute: true, optOut: true, subscription: subscription(RUN_MS + 400 * DAY) },
      { n: 4, contribute: true },
      { n: 5, contribute: true, created: iso(RUN_MS - DAY) },
      { n: 6, contribute: false, optOut: false },
    ]);

  it('gives the same items as the consent rule of before (contribute_to_aggregates only), switch off or unwired', async () => {
    const off = mixed();
    const unwired = mixed();
    const reference = mixed();
    await night(off, { sharing: false }).run();
    await night(unwired, { sharing: 'absent' }).run();
    // The plain read and rebuild of before this task.
    const scan = await scanForRebuild(reference.client, TABLE);
    expect([...scan.consentByUser.entries()].filter(([, consent]) => consent).length).toBe(4);
    await runNight(new AggregateRepository({ client: reference.client, tableName: TABLE, sleep: () => Promise.resolve() }));
    expect(outputs(off)).toEqual(outputs(reference));
    expect(outputs(off).length).toBeGreaterThan(0);
    expect(outputs(off)).toEqual(outputs(unwired));
    const line = await night(mixed(), { sharing: false }).run();
    expect(line).toMatchObject({ status: 'OK', sharing: false, brews_counted: 4, users_seen: 6 });
  });

  it('a subscribed person with an opt-out still counts while the switch is off (the flag is stored, never used)', async () => {
    const table = mixed();
    const line = await night(table, { sharing: false }).run();
    expect(line.brews_counted).toBe(4);
  });
});

describe('switch on', () => {
  it('with only free people, everyone counts, whatever contribute_to_aggregates says', async () => {
    const free = withProfiles([1, 2, 3, 4, 5, 6].map((n) => ({ n, contribute: n % 2 === 0 })));
    const allIn = withProfiles([1, 2, 3, 4, 5, 6].map((n) => ({ n, contribute: true })));
    const on = await night(free, { sharing: true }).run();
    await night(allIn, { sharing: false }).run();
    expect(on).toMatchObject({ sharing: true, brews_counted: 6 });
    expect(outputs(free)).toEqual(outputs(allIn));
    expect(outputs(free).length).toBeGreaterThan(0);
  });

  it('a subscribed person with the opt-out is left out; the others still count', async () => {
    const table = withProfiles([
      { n: 1, contribute: false },
      { n: 2, contribute: true },
      { n: 3, contribute: true, optOut: true, subscription: subscription(RUN_MS + 100 * DAY) },
      { n: 4, contribute: false, optOut: false, subscription: subscription(RUN_MS + 100 * DAY) },
      { n: 5, contribute: true },
    ]);
    const line = await night(table, { sharing: true }).run();
    expect(line).toMatchObject({ users_seen: 5, brews_counted: 4 });
  });

  it('the trial counts, and so does an expired or revoked subscription, whatever opt-out is stored', async () => {
    const table = withProfiles([
      { n: 1, contribute: false, optOut: true, created: iso(RUN_MS - 2 * DAY) },
      { n: 2, contribute: false, optOut: true, subscription: subscription(RUN_MS - DAY) },
      { n: 3, contribute: false, optOut: true, subscription: subscription(RUN_MS + 100 * DAY, iso(RUN_MS - 3_600_000)) },
      { n: 4, contribute: false, optOut: true },
    ]);
    expect((await night(table, { sharing: true }).run()).brews_counted).toBe(4);
  });

  it('a person without a profile has no consent', async () => {
    const table = withProfiles([1, 2, 3].map((n) => ({ n, contribute: true })), 1);
    table.remove(`USER#${sub(4)}`, 'PROFILE');
    const line = await night(table, { sharing: true }).run();
    expect(line).toMatchObject({ users_seen: 4, brews_counted: 3 });
  });

  it('a subscriber opting out takes a bean from 3 raters to 2: nothing is served (invariant 4)', async () => {
    const three = (optOut: boolean): FakeTable =>
      withProfiles([
        { n: 1, contribute: true },
        { n: 2, contribute: true },
        { n: 3, contribute: true, optOut, subscription: subscription(RUN_MS + 100 * DAY) },
      ]);
    const served = three(false);
    const a = night(served, { sharing: true });
    await a.run();
    expect((await a.repo.readAggregate(BEAN)).kind).toBe('served');
    const dropped = three(true);
    const b = night(dropped, { sharing: true });
    expect(await b.run()).toMatchObject({ brews_counted: 2 });
    expect((await b.repo.readAggregate(BEAN)).kind).not.toBe('served');
  });

  it('the opt-out changes the numbers at the next rebuild, not at once, and a lapse brings every rating back at the next one', async () => {
    const expiry = RUN_MS + 30 * 60_000;
    const table = withProfiles([
      { n: 1, contribute: true },
      { n: 2, contribute: true },
      { n: 3, contribute: true },
      { n: 4, contribute: true, optOut: true, subscription: subscription(expiry) },
    ]);
    // Before the opt-out is counted, the numbers of the last run stand: seed them with a run of the same table, opted in.
    const earlier = withProfiles([
      { n: 1, contribute: true },
      { n: 2, contribute: true },
      { n: 3, contribute: true },
      { n: 4, contribute: true, optOut: false, subscription: subscription(expiry) },
    ]);
    expect((await night(earlier, { sharing: true }).run()).brews_counted).toBe(4);

    const first = night(table, { sharing: true, runMs: RUN_MS });
    expect((await first.run()).brews_counted).toBe(3);
    // The subscription lapses between two runs: the same person, the same brews, counted again.
    const second = night(table, { sharing: true, runMs: RUN_MS + 3_600_000 });
    expect((await second.run()).brews_counted).toBe(4);
    // The same input as a person who never opted out gives the same output (nothing was stored per rating).
    await night(earlier, { sharing: true, runMs: RUN_MS + 3_600_000 }).run();
    const lapsedAfter = withProfiles([1, 2, 3, 4].map((n) => ({ n, contribute: true })));
    await night(lapsedAfter, { sharing: true, runMs: RUN_MS + 3_600_000 }).run();
    expect(outputs(table)).toEqual(outputs(lapsedAfter));
  });

  it('is idempotent: a second run on the same day with the same input writes and deletes nothing', async () => {
    const table = withProfiles([
      { n: 1, contribute: false },
      { n: 2, contribute: true },
      { n: 3, contribute: true },
      { n: 4, contribute: true, optOut: true, subscription: subscription(RUN_MS + 100 * DAY) },
    ]);
    const n = night(table, { sharing: true });
    await n.run();
    const before = outputs(table);
    const again = await n.run();
    expect(again).toMatchObject({ items_written: 0, items_deleted: 0 });
    expect(outputs(table)).toEqual(before);
  });

  it('fails closed: a failed scan writes nothing', async () => {
    const table = withProfiles([1, 2, 3].map((n) => ({ n, contribute: true })));
    table.put({ pk: 'USER#not-a-user', sk: 'PROFILE', type: 'PROFILE', values: {} });
    const n = night(table, { sharing: true });
    const writesBefore = table.writes.length;
    await expect(n.run()).rejects.toThrow();
    expect(table.writes.length).toBe(writesBefore);
    expect(n.lines.at(-1)).toMatchObject({ status: 'FAILED', stage: 'scan' });
  });
});

describe('one code path with the routes', () => {
  it('the profile route and the rebuild agree for every state and opt-out value', async () => {
    const states: { name: string; created: string; subscription?: StoredSubscription }[] = [
      { name: 'trial', created: iso(RUN_MS - 2 * DAY) },
      { name: 'free', created: OLD },
      { name: 'subscribed', created: OLD, subscription: subscription(RUN_MS + 100 * DAY) },
      { name: 'expired', created: OLD, subscription: subscription(RUN_MS - DAY) },
      { name: 'revoked', created: OLD, subscription: subscription(RUN_MS + 100 * DAY, iso(RUN_MS - DAY)) },
    ];
    const people: Person[] = [];
    for (const [i, state] of states.entries()) {
      for (const [j, optOut] of [undefined, false, true].entries()) {
        people.push({ n: 1 + i * 3 + j, contribute: false, ...(optOut === undefined ? {} : { optOut }), created: state.created, ...(state.subscription === undefined ? {} : { subscription: state.subscription }) });
      }
    }
    const table = withProfiles(people);
    const scan = await scanForRebuild(table.client, TABLE, undefined, { runTimeMs: RUN_MS });
    for (const p of people) {
      const store = new FakeStore();
      store.now = new Date(RUN_MS);
      const user = `USER#${sub(p.n)}`;
      store.profiles.set(user, { locale: 'en', consent: { contribute_to_aggregates: false, ...(p.optOut === undefined ? {} : { sharing_opt_out: p.optOut }) } });
      store.profileMeta.set(user, { createdAt: p.created, subscription: p.subscription });
      const h = apiHarness({ store, now: () => new Date(RUN_MS), sharingOn: () => Promise.resolve(true) });
      const body = (await h.call('GET', '/profile', { sub: sub(p.n) })).body as { sharing: { counts_in_aggregates: boolean } };
      expect(scan.consentByUser.get(sub(p.n)), `person ${String(p.n)}`).toBe(body.sharing.counts_in_aggregates);
    }
    expect([...scan.consentByUser.values()].filter((counts) => !counts)).toHaveLength(1);
  });
});
