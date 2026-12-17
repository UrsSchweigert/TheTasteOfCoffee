// The shared hourly budget of CoffeeDB source calls is a stage setting (COFFEEDB_HOURLY_BUDGET; ADR 0093 point 14,
// ADR 0067 addendum): an integer 1 to 9,000, default 800. Real lookup from the environment over a counting fake
// fetch and the in-memory condition table; the key and the switch come from a fake Parameter Store.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { countryId } from '../../src/coffeedb/ids.ts';
import { DEFAULT_LIMITS, MAX_HOURLY_BUDGET, MIN_HOURLY_BUDGET, coffeeDbLookupFromEnvironment, hourlyBudgetFromEnv } from '../../src/coffeedb/lookup.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { coffeeDbHourBudgetKey, coffeeDbLookupCounterKey } from '../../src/repository/keys.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { verifiedUserId } from '../events.ts';
import { FAKE_KEY, roasterRecord } from './fixtures.ts';

const T0 = Date.parse('2026-12-17T10:20:30.000Z');
const ALICE = verifiedUserId('3f1c2b4a-9d8e-4f70-a1b2-c3d4e5f60718');
const DE = countryId('de');

describe('hourlyBudgetFromEnv', () => {
  it('is 800 when unset and the number when it is a plain integer in 1 to 9,000', () => {
    expect(DEFAULT_LIMITS.hourlyBudget).toBe(800);
    expect(hourlyBudgetFromEnv(undefined)).toBe(800);
    for (const [text, value] of [['800', 800], ['1', 1], ['9000', 9000], ['2500', 2500], [' 1200 ', 1200]] as const) expect(hourlyBudgetFromEnv(text)).toBe(value);
    expect(MIN_HOURLY_BUDGET).toBe(1);
    expect(MAX_HOURLY_BUDGET).toBe(9000);
  });

  it.each(['', ' ', '0', '-5', '9001', '10000', '12.5', '1e3', '0x10', '08', '+800', '800 calls', 'many', '１２００', '1 000', 'NaN'])('%j is the default 800, never wider, never stopping lookups', (text) => {
    expect(hourlyBudgetFromEnv(text)).toBe(800);
  });
});

function setup(budget: string | undefined, respond: (url: URL) => Response = () => page([roasterRecord()])) {
  const table = new ConditionTable();
  const clock = { now: T0 };
  const calls: URL[] = [];
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(clock.now) });
  const fetch: Fetch = (input) => {
    const url = new URL(input);
    calls.push(url);
    return Promise.resolve(respond(url));
  };
  const ssm = {
    send: (command: { input?: { Name?: string } }): Promise<{ Parameter: { Value: string; Type: string } }> =>
      Promise.resolve({ Parameter: { Type: 'SecureString', Value: command.input?.Name?.endsWith('coffeedb-enabled') === true ? 'on' : FAKE_KEY } }),
  };
  const lookup = coffeeDbLookupFromEnvironment(
    {
      COFFEEDB_SWITCH_PARAMETER: '/cupmark/dev/coffeedb-enabled',
      COFFEEDB_KEY_PARAMETER: '/cupmark/dev/coffeedb-api-key',
      ...(budget === undefined ? {} : { COFFEEDB_HOURLY_BUDGET: budget }),
    },
    { store, ssm: ssm as never, fetch },
  );
  const spend = (calls: number): void => {
    table.put({ ...coffeeDbHourBudgetKey(new Date(clock.now)), type: 'CDB_BUDGET', calls, expires_at: Math.floor(clock.now / 1000) + 7200 });
  };
  return { lookup, calls, spend, table, clock };
}

const page = (data: unknown[]): Response =>
  new Response(JSON.stringify({ data, pagination: { has_more: true } }), { status: 200, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '900' } });

describe('the budget stops at the setting', () => {
  it.each([
    ['unset', undefined, 800],
    ['800', '800', 800],
    ['9000', '9000', 9000],
    ['9001 (out of range)', '9001', 800],
    ['three', '3', 3],
  ])('setting %s: the budget stops the calls, then not_reachable with no source call', async (_name, setting, budget) => {
    const s = setup(setting);
    s.spend(budget - 2);
    expect((await s.lookup.roastersOfCountry(ALICE, DE, 0)).kind).toBe('ok');
    expect((await s.lookup.roastersOfCountry(ALICE, DE, 200)).kind).toBe('ok');
    expect(s.calls).toHaveLength(2);
    const over = await s.lookup.roastersOfCountry(ALICE, DE, 400);
    expect(over.kind).toBe('not_reachable');
    expect(s.calls).toHaveLength(2);
    // The next UTC hour has a budget again.
    s.clock.now += 3600 * 1000;
    expect((await s.lookup.roastersOfCountry(ALICE, DE, 400)).kind).toBe('ok');
  });

  it('a cached page costs nothing, whatever the budget', async () => {
    const s = setup('9000');
    expect((await s.lookup.roastersOfCountry(ALICE, DE, 0)).kind).toBe('ok');
    s.spend(9000);
    expect((await s.lookup.roastersOfCountry(ALICE, DE, 0)).kind).toBe('ok');
    expect(s.calls).toHaveLength(1);
  });

  it('the per-user day cap is unchanged by the setting (100)', async () => {
    const s = setup('9000');
    const day = new Date(T0).toISOString().slice(0, 10);
    s.table.put({ ...coffeeDbLookupCounterKey(ALICE, day), type: 'CDB_LOOKUPS', lookups: DEFAULT_LIMITS.userDailyCap, expires_at: Math.floor(T0 / 1000) + 7200 });
    expect((await s.lookup.roastersOfCountry(ALICE, DE, 0)).kind).toBe('caller_cap');
    expect(s.calls).toHaveLength(0);
    expect(DEFAULT_LIMITS.userDailyCap).toBe(100);
  });

  it('the 429 pause is unchanged: a 429 stops every later call until its time, at 9,000 as at 800', async () => {
    for (const budget of ['800', '9000']) {
      const s = setup(budget, () => new Response('', { status: 429, headers: { 'retry-after': '120' } }));
      expect((await s.lookup.roastersOfCountry(ALICE, DE, 0)).kind).toBe('not_reachable');
      expect(s.calls).toHaveLength(1);
      expect((await s.lookup.roastersOfCountry(ALICE, DE, 200)).kind).toBe('not_reachable');
      expect(s.calls).toHaveLength(1);
    }
  });
});
