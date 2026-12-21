// The nightly rebuild under the sharing switch (ADR 0102 points 1, 3 and 7): who counts is decided from the
// entitlement computed at the run time (one function with the profile routes), not from `contribute_to_aggregates`.
// With the switch off the rebuild is what it was. The 3-rater minimum (invariant 4) is unchanged.
import { describe, expect, it } from 'vitest';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { sharingSwitchReading } from '../../src/coffeedb/switch.ts';
import { SharingSwitchUnreadError, createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { AggregateRepository } from '../../src/repository/index.ts';
import { scanForRebuild } from '../../src/repository/scan.ts';
import { harness as apiHarness } from '../api/helpers.ts';
import { FakeStore } from '../api/fake-store.ts';
import { MIN_RATERS } from '../../src/aggregation/config.ts';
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
    ...(o.sharing === 'absent' ? {} : { sharingState: () => Promise.resolve(o.sharing === true ? ('on' as const) : ('off' as const)) }),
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

  it('a subscriber opting out takes a bean from the minimum of raters to one short: nothing is served (invariant 4)', async () => {
    const atMinimum = (optOut: boolean): FakeTable =>
      withProfiles([
        ...Array.from({ length: MIN_RATERS - 1 }, (_, i) => ({ n: i + 1, contribute: true })),
        { n: MIN_RATERS, contribute: true, optOut, subscription: subscription(RUN_MS + 100 * DAY) },
      ]);
    const served = atMinimum(false);
    const a = night(served, { sharing: true });
    await a.run();
    expect((await a.repo.readAggregate(BEAN)).kind).toBe('served');
    const dropped = atMinimum(true);
    const b = night(dropped, { sharing: true });
    expect(await b.run()).toMatchObject({ brews_counted: MIN_RATERS - 1 });
    expect((await b.repo.readAggregate(BEAN)).kind).not.toBe('served');
  });

  it('the opt-out changes the numbers at the next rebuild, not at once, and a lapse brings every rating back at the next one', async () => {
    const expiry = RUN_MS + 30 * 60_000;
    const people = (optOut: boolean): Person[] => [
      { n: 1, contribute: true },
      { n: 2, contribute: true },
      { n: 3, contribute: true },
      { n: 4, contribute: true, optOut, subscription: subscription(expiry) },
    ];
    // One table throughout. Run 1: the subscriber has not opted out.
    const table = withProfiles(people(false));
    expect((await night(table, { sharing: true }).run()).brews_counted).toBe(4);
    const standing = outputs(table);
    expect(standing.length).toBeGreaterThan(0);
    // The PUT /profile of the opt-out writes the profile item only: the current numbers stand until the next rebuild.
    const optedOut = withProfiles(people(true));
    table.put([...optedOut.items.values()].find((item) => item.pk === `USER#${sub(4)}` && item.sk === 'PROFILE') ?? {});
    expect(outputs(table)).toEqual(standing);
    // Run 2: the opt-out takes the rater out.
    expect((await night(table, { sharing: true }).run()).brews_counted).toBe(3);
    const without = outputs(table);
    expect(without).not.toEqual(standing);
    // Run 3, after the subscription lapsed: the same person and brews count again, equal to a person who never opted out.
    expect((await night(table, { sharing: true, runMs: RUN_MS + 3_600_000 }).run()).brews_counted).toBe(4);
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

describe('the switch cannot be read: the night fails before the scan', () => {
  const people = (): FakeTable =>
    withProfiles([
      { n: 1, contribute: true },
      { n: 2, contribute: true },
      { n: 3, contribute: true },
      { n: 4, contribute: false, optOut: true, subscription: subscription(RUN_MS + 100 * DAY) },
    ]);
  const ssm = (reply: () => Promise<unknown>): Pick<SSMClient, 'send'> => ({ send: () => reply() as Promise<never> });
  const NAME = '/cupmark/dev/sharing-enabled';

  async function nightWith(table: FakeTable, reply: () => Promise<unknown>): Promise<{ n: ReturnType<typeof night>; failure: unknown }> {
    const repo = new AggregateRepository({ client: table.client, tableName: TABLE, sleep: () => Promise.resolve() });
    const lines: Record<string, unknown>[] = [];
    const handle = createNightlyHandler({
      store: repo,
      now: () => RUN_MS,
      log: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
      sharingState: sharingSwitchReading({ parameterName: NAME, client: ssm(reply) }),
    });
    let failure: unknown;
    try {
      await handle({}, { getRemainingTimeInMillis: () => 300_000 });
    } catch (error) {
      failure = error;
    }
    return { n: { lines, repo, run: () => Promise.resolve({}) }, failure };
  }

  it.each([
    ['throttling', () => Promise.reject(Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' }))],
    ['access denied', () => Promise.reject(Object.assign(new Error('no'), { name: 'AccessDeniedException' }))],
    ['any other error', () => Promise.reject(new Error('boom'))],
  ])('%s while the stored value is on: nothing is scanned or written, a fixed error is logged', async (_name, reply) => {
    const table = people();
    const { n, failure } = await nightWith(table, reply);
    expect(failure).toBeInstanceOf(SharingSwitchUnreadError);
    expect(table.writes).toEqual([]);
    expect(table.scanCalls).toBe(0);
    expect(n.lines).toHaveLength(1);
    expect(n.lines[0]).toMatchObject({ status: 'FAILED', stage: 'scan', error: 'SharingSwitchUnreadError' });
    expect(JSON.stringify(n.lines)).not.toContain(sub(1));
  });

  it('a parameter that does not exist is off: the rule of before counts the subscriber who opted out (contribute false: not counted)', async () => {
    const table = people();
    const { n, failure } = await nightWith(table, () => Promise.reject(Object.assign(new Error('x'), { name: 'ParameterNotFound' })));
    expect(failure).toBeUndefined();
    expect(n.lines[0]).toMatchObject({ status: 'OK', sharing: false, brews_counted: 3 });
  });

  it('the value on is the new rule: the subscriber with the opt-out is left out, the free ones count', async () => {
    const table = people();
    const { n, failure } = await nightWith(table, () => Promise.resolve({ Parameter: { Value: 'on' } }));
    expect(failure).toBeUndefined();
    expect(n.lines[0]).toMatchObject({ status: 'OK', sharing: true, brews_counted: 3 });
  });

  it('the value off, and a name that is not the sharing parameter, are off and unread', async () => {
    const off = await nightWith(people(), () => Promise.resolve({ Parameter: { Value: 'off' } }));
    expect(off.n.lines[0]).toMatchObject({ status: 'OK', sharing: false });
    const unnamed = await sharingSwitchReading({ parameterName: undefined, client: ssm(() => Promise.resolve({})) })();
    expect(unnamed).toBe('unread');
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
