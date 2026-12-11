// DAILY_JOB_CALL_CAP through the environment (M7-T156; ADR 0095 addendum points 5 and 6): the API function's lookup takes the
// cap from the variable it is given (coffeeDbLookupFromEnvironment, the call handlers/api.ts makes with process.env). A plain
// value is the cap; an invalid or absent one is the default of 10. Over the real store on the in-memory condition table and a
// made-up CoffeeDB. No test reaches CoffeeDB, SSM or AWS.
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../../src/coffeedb/client.ts';
import { COFFEEDB_KEY_PARAMETER_ENV } from '../../src/coffeedb/key.ts';
import { catalogueCoffeeId } from '../../src/coffeedb/ids.ts';
import { DAILY_JOB_CALL_CAP_ENV, coffeeDbLookupFromEnvironment } from '../../src/coffeedb/lookup.ts';
import { COFFEEDB_SWITCH_PARAMETER_ENV } from '../../src/coffeedb/switch.ts';
import { CoffeeDbStore } from '../../src/repository/coffeedb-store.ts';
import { ConditionTable } from '../repository/condition-table.ts';
import { T0, germanLots, newWorld, respondWith, uuidOf } from './daily-world.ts';
import { FAKE_KEY } from './fixtures.ts';

const DATE = new Date(T0).toISOString().slice(0, 10);

function setup(cap: string | undefined) {
  const table = new ConditionTable();
  const store = new CoffeeDbStore({ client: table.client, tableName: 'cupmark-test-main', now: () => new Date(T0) });
  const respond = respondWith(newWorld(germanLots(700)));
  const calls: URL[] = [];
  const fetch: Fetch = (input) => {
    const url = new URL(input);
    calls.push(url);
    return Promise.resolve(respond(url));
  };
  const ssm: Pick<SSMClient, 'send'> = {
    send: (command: GetParameterCommand) =>
      Promise.resolve(command.input.Name?.endsWith('coffeedb-api-key') === true ? { Parameter: { Type: 'SecureString', Value: FAKE_KEY } } : { Parameter: { Value: 'on' } }),
  };
  const env: Record<string, string | undefined> = {
    [COFFEEDB_SWITCH_PARAMETER_ENV]: '/cupmark/dev/coffeedb-enabled',
    [COFFEEDB_KEY_PARAMETER_ENV]: '/cupmark/dev/coffeedb-api-key',
    ...(cap === undefined ? {} : { [DAILY_JOB_CALL_CAP_ENV]: cap }),
  };
  const lookup = coffeeDbLookupFromEnvironment(env, { store, daily: store, ssm, fetch });
  return { lookup, calls };
}

describe('DAILY_JOB_CALL_CAP through the environment (M7-T156)', () => {
  it('the variable is the cap of the job: with 2 the third source page is refused and makes no call', async () => {
    const { lookup, calls } = setup('2');
    expect((await lookup.daily.newestOfferedLots(DATE, 0)).kind).toBe('ok');
    expect((await lookup.daily.newestOfferedLots(DATE, 200)).kind).toBe('ok');
    expect((await lookup.daily.newestOfferedLots(DATE, 400)).kind).toBe('not_reachable');
    expect(calls.filter((url) => url.pathname.endsWith('/coffee-lots'))).toHaveLength(2);
  });

  it('a larger value gives more calls: 40 lets the first five pages through', async () => {
    const { lookup, calls } = setup('40');
    for (const offset of [0, 200, 400, 600, 800]) expect((await lookup.daily.newestOfferedLots(DATE, offset)).kind, String(offset)).toBe('ok');
    expect(calls.filter((url) => url.pathname.endsWith('/coffee-lots'))).toHaveLength(5);
  });

  it('unset or invalid gives the default of 10: five pages and five unknown coffees are ten calls, the eleventh is refused', async () => {
    for (const cap of [undefined, '0', 'forty', '801']) {
      const { lookup, calls } = setup(cap);
      for (const offset of [0, 200, 400, 600, 800]) expect((await lookup.daily.newestOfferedLots(DATE, offset)).kind, `${String(cap)} ${String(offset)}`).toBe('ok');
      // Five single-coffee reads (CoffeeDB answers 404 for each unknown id: a call each, the answer is not_found, not refused).
      for (let i = 1; i <= 5; i += 1) {
        const n = 900 + i;
        expect(await lookup.daily.coffee({ catalogueCoffeeId: catalogueCoffeeId(uuidOf(n)), coffeeId: uuidOf(n), roasterSlug: 'roaster-001' }), `${String(cap)} coffee ${String(i)}`).toStrictEqual({ kind: 'not_found' });
      }
      const refused = 906;
      expect(await lookup.daily.coffee({ catalogueCoffeeId: catalogueCoffeeId(uuidOf(refused)), coffeeId: uuidOf(refused), roasterSlug: 'roaster-001' })).toStrictEqual({ kind: 'not_reachable' });
      expect(calls.filter((url) => url.pathname.includes('/coffee-lots')).length, String(cap)).toBe(10);
    }
  });
});
