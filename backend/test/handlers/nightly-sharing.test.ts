// The nightly rebuild under the sharing switch (ADR 0112 point 4): a person counts only with all three sharing answers
// true (`countsInAggregates`); the entitlement and `sharing_opt_out` of ADR 0102 are not read. With the switch off the
// rebuild is what it was. The minimum of distinct raters (invariant 4, ADR 0111) is unchanged.
import { describe, expect, it } from 'vitest';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { sharingSwitchReading } from '../../src/coffeedb/switch.ts';
import { SharingSwitchUnreadError, createNightlyHandler } from '../../src/handlers/nightly-aggregates.ts';
import type { StoredSubscription } from '../../src/entitlement/entitlement.ts';
import { AggregateRepository } from '../../src/repository/index.ts';
import { scanAndRebuild, scanForRebuild } from '../../src/repository/scan.ts';
import { countsInAggregates, countsForRoasterTalks, countsInShelfStatistics } from '../../src/entitlement/sharing.ts';
import { MIN_RATERS } from '../../src/aggregation/config.ts';
import { BEAN, DAY, RUN_MS, runNight, seedCrowd, sub } from '../repository/aggregate-fixtures.ts';
import { FakeTable } from '../repository/fake-table.ts';

const TABLE = 'cupmark-test-main';
const OLD = '2026-01-01T00:00:00.000Z';
const iso = (ms: number): string => new Date(ms).toISOString();
const subscription = (expiresMs: number, revoked?: string): StoredSubscription => ({ product_id: 'explore_annual', expires_at: iso(expiresMs), source: 'apple_transaction', environment: 'production', ...(revoked === undefined ? {} : { revoked_at: revoked }) });

interface Person {
  readonly n: number;
  /** Answer 1, `contribute_to_aggregates`. */
  readonly contribute: boolean;
  /** Answer 2, `contribute_shelf_statistics`. */
  readonly shelf?: boolean;
  /** Answer 3, `contribute_roaster_talks`. */
  readonly roaster?: boolean;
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
      values: { locale: 'en', consent: { contribute_to_aggregates: p.contribute, ...(p.shelf === undefined ? {} : { contribute_shelf_statistics: p.shelf }), ...(p.roaster === undefined ? {} : { contribute_roaster_talks: p.roaster }), ...(p.optOut === undefined ? {} : { sharing_opt_out: p.optOut }) } },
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

/** A person who gave all three answers. */
const everything = (n: number): Person => ({ n, contribute: true, shelf: true, roaster: true });

describe('countsInAggregates', () => {
  const consent = (a?: boolean, b?: boolean, c?: boolean): { consent: { contribute_to_aggregates?: boolean; contribute_shelf_statistics?: boolean; contribute_roaster_talks?: boolean } } => ({
    consent: { ...(a === undefined ? {} : { contribute_to_aggregates: a }), ...(b === undefined ? {} : { contribute_shelf_statistics: b }), ...(c === undefined ? {} : { contribute_roaster_talks: c }) },
  });

  it('is true only when all three answers are true; an absent answer is false', () => {
    const states = [true, false, undefined] as const;
    for (const a of states) for (const b of states) for (const c of states) expect(countsInAggregates(consent(a, b, c)), `${String(a)} ${String(b)} ${String(c)}`).toBe(a === true && b === true && c === true);
  });

  it('the shelf statistics read answer 2 alone, the roaster talks answer 3 alone', () => {
    for (const a of [true, false]) for (const b of [true, false]) for (const c of [true, false]) {
      expect(countsInShelfStatistics(consent(a, b, c))).toBe(b);
      expect(countsForRoasterTalks(consent(a, b, c))).toBe(c);
    }
  });

  it('does not read the opt-out of ADR 0102', () => {
    expect(countsInAggregates({ consent: { contribute_to_aggregates: true, contribute_shelf_statistics: true, contribute_roaster_talks: true, sharing_opt_out: true } } as never)).toBe(true);
  });
});

describe('switch on', () => {
  it('counts a person with all three answers, and nobody with two of three, whatever the entitlement and opt-out are', async () => {
    const table = withProfiles([
      everything(1),
      { n: 2, contribute: true, shelf: true, roaster: false },
      { n: 3, contribute: true, shelf: false, roaster: true },
      { n: 4, contribute: false, shelf: true, roaster: true },
      { n: 5, contribute: true },
      { n: 6, contribute: true, shelf: true, roaster: true, optOut: true, subscription: subscription(RUN_MS + 100 * DAY) },
      { n: 7, contribute: true, shelf: true, roaster: true, optOut: false },
    ]);
    const line = await night(table, { sharing: true }).run();
    expect(line).toMatchObject({ sharing: true, users_seen: 7, brews_counted: 3 });
  });

  it('the rebuild uses countsInAggregates: every combination of the three answers counts as the function says', async () => {
    const combos: Person[] = [];
    for (const [i, a] of [true, false].entries()) for (const [j, b] of [true, false].entries()) for (const [k, c] of [true, false].entries()) combos.push({ n: 1 + i * 4 + j * 2 + k, contribute: a, shelf: b, roaster: c });
    const table = withProfiles(combos);
    const scan = await scanForRebuild(table.client, TABLE, undefined, { runTimeMs: RUN_MS });
    for (const p of combos) expect(scan.consentByUser.get(sub(p.n)), `person ${String(p.n)}`).toBe(countsInAggregates({ consent: { contribute_to_aggregates: p.contribute, contribute_shelf_statistics: p.shelf, contribute_roaster_talks: p.roaster } }));
    expect([...scan.consentByUser.values()].filter(Boolean)).toHaveLength(1);
  });

  it('the operator shelf statistics take a person with answer 2 alone, and the combined numbers need all three', async () => {
    const table = withProfiles([
      everything(1),
      { n: 2, contribute: false, shelf: true, roaster: false },
      { n: 3, contribute: true, shelf: false, roaster: true },
      { n: 4, contribute: true, shelf: true, roaster: false },
    ]);
    const seen: boolean[] = [];
    await scanAndRebuild(table.client, TABLE, {
      runTimeMs: RUN_MS,
      sharing: true,
      shelfPass: { claims: () => false, foundItem: () => undefined, addUser: (user) => seen.push(user.consent) },
    });
    expect(seen.filter(Boolean)).toHaveLength(3);
    const scan = await scanForRebuild(table.client, TABLE, undefined, { runTimeMs: RUN_MS });
    expect([...scan.consentByUser.values()].filter(Boolean)).toHaveLength(1);
  });

  it('a person without a profile has no consent', async () => {
    const table = withProfiles([1, 2, 3].map(everything), 1);
    table.remove(`USER#${sub(4)}`, 'PROFILE');
    const line = await night(table, { sharing: true }).run();
    expect(line).toMatchObject({ users_seen: 4, brews_counted: 3 });
  });

  it('one withdrawal takes a bean from the minimum of raters to one short: nothing is served (invariant 4)', async () => {
    const atMinimum = (lastRoaster: boolean): FakeTable =>
      withProfiles([...Array.from({ length: MIN_RATERS - 1 }, (_, i) => everything(i + 1)), { n: MIN_RATERS, contribute: true, shelf: true, roaster: lastRoaster }]);
    const served = atMinimum(true);
    const a = night(served, { sharing: true });
    await a.run();
    expect((await a.repo.readAggregate(BEAN)).kind).toBe('served');
    const dropped = atMinimum(false);
    const b = night(dropped, { sharing: true });
    expect(await b.run()).toMatchObject({ brews_counted: MIN_RATERS - 1 });
    expect((await b.repo.readAggregate(BEAN)).kind).not.toBe('served');
  });

  it('a withdrawal shows at the next nightly rebuild, not at once, and answering again brings the person back at the one after', async () => {
    const people = (roaster: boolean): Person[] => [everything(1), everything(2), everything(3), { n: 4, contribute: true, shelf: true, roaster }];
    const table = withProfiles(people(true));
    expect((await night(table, { sharing: true }).run()).brews_counted).toBe(4);
    const standing = outputs(table);
    expect(standing.length).toBeGreaterThan(0);
    // The PUT /profile of the withdrawal writes the profile item only: the current numbers stand until the next rebuild.
    const withdrawn = withProfiles(people(false));
    table.put([...withdrawn.items.values()].find((item) => item.pk === `USER#${sub(4)}` && item.sk === 'PROFILE') ?? {});
    expect(outputs(table)).toEqual(standing);
    expect((await night(table, { sharing: true, runMs: RUN_MS + DAY }).run()).brews_counted).toBe(3);
    expect(outputs(table)).not.toEqual(standing);
    const back = withProfiles(people(true));
    table.put([...back.items.values()].find((item) => item.pk === `USER#${sub(4)}` && item.sk === 'PROFILE') ?? {});
    expect((await night(table, { sharing: true, runMs: RUN_MS + 2 * DAY }).run()).brews_counted).toBe(4);
  });

  it('is idempotent: a second run on the same day with the same input writes and deletes nothing', async () => {
    const table = withProfiles([{ n: 1, contribute: false }, everything(2), everything(3), { n: 4, contribute: true, shelf: true, roaster: false }]);
    const n = night(table, { sharing: true });
    await n.run();
    const before = outputs(table);
    const again = await n.run();
    expect(again).toMatchObject({ items_written: 0, items_deleted: 0 });
    expect(outputs(table)).toEqual(before);
  });

  it('fails closed: a failed scan writes nothing', async () => {
    const table = withProfiles([1, 2, 3].map(everything));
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
      everything(1),
      everything(2),
      everything(3),
      { n: 4, contribute: true, shelf: true, roaster: false },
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

  it('a parameter that does not exist is off: the rule of before counts by contribute_to_aggregates alone (all four here)', async () => {
    const table = people();
    const { n, failure } = await nightWith(table, () => Promise.reject(Object.assign(new Error('x'), { name: 'ParameterNotFound' })));
    expect(failure).toBeUndefined();
    expect(n.lines[0]).toMatchObject({ status: 'OK', sharing: false, brews_counted: 4 });
  });

  it('the value on is the new rule: the person with two of three answers is left out', async () => {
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
