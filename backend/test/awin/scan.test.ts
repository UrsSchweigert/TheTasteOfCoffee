import { inspect } from 'node:util';
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { awinTokenFromParameterStore } from '../../src/awin/token.ts';
import type { AwinScanRun } from '../../src/awin/scan.ts';
import { offersSwitchReading } from '../../src/coffeedb/switch.ts';
import type { SwitchReading } from '../../src/coffeedb/switch.ts';
import { runAwinScanHandler } from '../../src/handlers/awin-scan.ts';
import type { Fetch } from '../../src/openfoodfacts/fetching.ts';
import { AwinDealStore } from '../../src/repository/awin-deal-store.ts';
import { awinDealListKey, awinRemovedDealsKey } from '../../src/repository/keys.ts';
import { answer, item, MERCHANTS_SETTING, NOW, PUBLISHER_ID, TOKEN } from './fixtures.ts';
import { DealTable } from './deal-table.ts';

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function setup(responses: (Response | Error)[] = [answer([item()])], overrides: Partial<AwinScanRun> = {}) {
  const table = new DealTable();
  table.put({ ...awinRemovedDealsKey(), placement_ids: ['awin_1000001'] });
  const calls: Call[] = [];
  const lines: object[] = [];
  const fetch: Fetch = (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next === undefined) return Promise.reject(new Error('no more answers'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  const store = new AwinDealStore({ client: table.client, tableName: 'table' });
  const token = vi.fn((): Promise<string | undefined> => Promise.resolve(TOKEN));
  const run: AwinScanRun = {
    offersSwitch: () => Promise.resolve<SwitchReading>('on'),
    token,
    publisherId: PUBLISHER_ID,
    merchants: MERCHANTS_SETTING,
    fetch,
    store,
    now: () => NOW,
    log: (line) => lines.push(line),
    ...overrides,
  };
  return { run, table, calls, lines, store, token };
}

const stored = (table: DealTable): Record<string, unknown> | undefined => table.get(awinDealListKey().pk, awinDealListKey().sk);

afterEach(() => vi.restoreAllMocks());

describe('the gates', () => {
  it('switch off: no token read, no call, no write', async () => {
    const world = setup(undefined, { offersSwitch: () => Promise.resolve<SwitchReading>('off') });
    await expect(runAwinScanHandler(world.run)).resolves.toEqual({ operation: 'awin-scan', outcome: 'off' });
    expect(world.token).not.toHaveBeenCalled();
    expect(world.calls).toEqual([]);
    expect(world.table.writes).toEqual([]);
  });

  it('switch unread: fails, with no token read, call or write', async () => {
    const world = setup(undefined, { offersSwitch: () => Promise.resolve<SwitchReading>('unread') });
    await expect(runAwinScanHandler(world.run)).rejects.toThrow('switch_unread');
    expect(world.token).not.toHaveBeenCalled();
    expect(world.table.writes).toEqual([]);
  });

  it.each(['', undefined])('empty publisher id (%s): one line, no token read, call or write', async (publisherId) => {
    const world = setup(undefined, { publisherId });
    await runAwinScanHandler(world.run);
    expect(world.lines).toEqual([{ operation: 'awin-scan', outcome: 'not_configured', missing: 'publisher_id' }]);
    expect(world.token).not.toHaveBeenCalled();
    expect(world.calls).toEqual([]);
    expect(world.table.writes).toEqual([]);
  });

  it('no token: one line, no call or write', async () => {
    const world = setup(undefined, { token: () => Promise.resolve(undefined) });
    await runAwinScanHandler(world.run);
    expect(world.lines).toEqual([{ operation: 'awin-scan', outcome: 'not_configured', missing: 'token' }]);
    expect(world.calls).toEqual([]);
    expect(world.table.writes).toEqual([]);
  });

  it.each([undefined, 'no json', '[{"id":1,"hosts":["https://x.test"]}]', '[{"id":1,"hosts":[]}]'])('a bad merchant list (%s) fails before any call', async (merchants) => {
    const world = setup(undefined, { merchants });
    await expect(runAwinScanHandler(world.run)).rejects.toThrow('merchant_list');
    expect(world.calls).toEqual([]);
  });
});

describe('the request', () => {
  it('is exactly the one of ADR 0121 point 1', async () => {
    const world = setup();
    await runAwinScanHandler(world.run);
    expect(world.calls).toHaveLength(1);
    const call = world.calls[0];
    expect(call?.url).toBe(`https://api.awin.com/publisher/${PUBLISHER_ID}/promotions`);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('manual');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect(call?.init.headers).toEqual({ authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', accept: 'application/json' });
    expect(JSON.parse(call?.init.body as string)).toEqual({ filters: { membership: 'joined', status: 'active' }, pagination: { page: 1, pageSize: 50 } });
  });

  it('pages by total', async () => {
    const page = (from: number, total: number) => answer(Array.from({ length: Math.min(50, total - from) }, (_, index) => item({ promotionId: from + index + 1 })), total);
    const world = setup([page(0, 70), page(50, 70)]);
    await runAwinScanHandler(world.run);
    expect(world.calls.map((call) => (JSON.parse(call.init.body as string) as { pagination: { page: number } }).pagination.page)).toEqual([1, 2]);
    expect(world.lines).toEqual([{ operation: 'awin-scan', outcome: 'done', published: 50, repaired: 0, dropped: { over_limit: 20 } }]);
  });

  it('makes at most 5 calls', async () => {
    const world = setup(Array.from({ length: 8 }, (_, n) => answer([item({ promotionId: n + 1 })], 1000)));
    await runAwinScanHandler(world.run);
    expect(world.calls).toHaveLength(5);
  });
});

describe('the write', () => {
  it('is one put of the whole list with time and counts; removals stay', async () => {
    const removals = awinRemovedDealsKey();
    const world = setup([answer([item({ promotionId: 2 }), item({ promotionId: 1 }), item({ advertiser: { id: 5, name: 'x' } })])]);
    await runAwinScanHandler(world.run);
    expect(world.table.writes).toEqual([awinDealListKey()]);
    expect(stored(world.table)).toMatchObject({
      type: 'awin_deals',
      scanned_at: NOW.toISOString(),
      repaired: 0,
      dropped: [{ drop_reason: 'unknown_merchant', count: 1 }],
      deals: [{ placement_id: 'awin_1' }, { placement_id: 'awin_2' }],
    });
    expect(JSON.stringify(stored(world.table))).not.toContain('SYNTHETIC-TERMS');
    expect(world.table.get(removals.pk, removals.sk)).toMatchObject({ placement_ids: ['awin_1000001'] });
    await expect(world.store.readScan()).resolves.toMatchObject({ scannedAt: NOW, deals: [{ placementId: 'awin_1' }, { placementId: 'awin_2' }] });
  });

  it('a second run with the same input leaves the same item', async () => {
    const world = setup([answer([item()]), answer([item()])]);
    await runAwinScanHandler(world.run);
    const first = stored(world.table);
    await runAwinScanHandler(world.run);
    expect(stored(world.table)).toEqual(first);
  });

  it('an empty successful answer empties the list', async () => {
    const world = setup([answer([item()]), answer([])]);
    await runAwinScanHandler(world.run);
    await runAwinScanHandler(world.run);
    expect(stored(world.table)).toMatchObject({ deals: [] });
  });

  const redirect = new Response(null, { status: 302, headers: { location: 'https://example.test/' } });
  it.each([
    ['401', () => [new Response('no', { status: 401 })], 'status'],
    ['500', () => [new Response('no', { status: 500 })], 'status'],
    ['a redirect', () => [redirect], 'redirect'],
    ['a network error', () => [new Error(`failed with ${TOKEN}`)], 'network'],
    ['no JSON', () => [new Response('<html>', { status: 200 })], 'bad_body'],
    ['another JSON', () => [new Response('{"offers":[]}', { status: 200 })], 'bad_body'],
    ['an empty first page with a total', () => [answer([], 3)], 'bad_body'],
    ['a failed second page', () => [answer([item()], 60), new Response('no', { status: 503 })], 'status'],
  ] as const)('%s writes nothing and throws', async (_name, responses, reason) => {
    const world = setup(responses());
    await expect(runAwinScanHandler(world.run)).rejects.toMatchObject({ name: 'AwinScanError', message: reason });
    expect(world.table.writes).toEqual([]);
    expect(world.lines).toEqual([{ operation: 'awin-scan', outcome: 'failed', error: reason }]);
  });

  it('a hanging call times out', async () => {
    const world = setup([], { fetch: () => new Promise<Response>(() => undefined), timeoutMs: 20 });
    await expect(runAwinScanHandler(world.run)).rejects.toThrow('timeout');
    expect(world.table.writes).toEqual([]);
  });

  it('a failed write throws a fixed word', async () => {
    const world = setup(undefined, { store: { writeScan: () => Promise.reject(new Error(`item ${TOKEN}`)) } });
    await expect(runAwinScanHandler(world.run)).rejects.toMatchObject({ message: 'store' });
    expect(JSON.stringify(world.lines)).not.toContain(TOKEN);
  });
});

describe('logging', () => {
  it('holds no token, text, code or link, in any outcome', async () => {
    const output: unknown[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args) => void output.push(args));
    for (const stream of [process.stdout, process.stderr]) vi.spyOn(stream, 'write').mockImplementation((chunk) => (output.push(chunk), true));
    const secretItem = item({ type: 'voucher', voucher: { code: 'SECRETCODE1' }, title: 'SECRETTITLE', description: 'SECRETTEXT' });
    const badItem = item({ promotionId: 7, url: 'https://example.test/SECRETPATH' });
    const log = (line: object) => { console.log(JSON.stringify(line)); };
    for (const responses of [[answer([secretItem, badItem])], [new Response('SECRETBODY', { status: 500 })], [new Error(TOKEN)], [new Response('SECRETBODY')]]) {
      const world = setup(responses, { log });
      await runAwinScanHandler(world.run).catch((error: unknown) => output.push(String(error)));
    }
    const all = JSON.stringify(output);
    expect(all).toContain('awin-scan');
    for (const secret of [TOKEN, 'SECRET', 'awin1.com', 'roastmarket', 'Synthetic Roasters']) expect(all).not.toContain(secret);
  });
});

const ssm = (answerWith: () => unknown): { client: Pick<SSMClient, 'send'>; send: ReturnType<typeof vi.fn> } => {
  const send = vi.fn((command: unknown) => {
    expect(command).toBeInstanceOf(GetParameterCommand);
    try {
      return Promise.resolve(answerWith());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('fake'));
    }
  });
  return { client: { send } as Pick<SSMClient, 'send'>, send };
};
const named = (name: string): Error => Object.assign(new Error(`detail ${TOKEN}`), { name });

describe('the token parameter', () => {
  const name = '/cupmark/dev/awin-api-token';

  it('is read with decryption', async () => {
    const fake = ssm(() => ({ Parameter: { Type: 'SecureString', Value: TOKEN } }));
    await expect(awinTokenFromParameterStore(name, fake.client)()).resolves.toBe(TOKEN);
    expect((fake.send.mock.calls[0]?.[0] as GetParameterCommand).input).toEqual({ Name: name, WithDecryption: true });
  });

  // Made up, in the shape of a JWT: three dot-separated parts.
  const jwtShaped = (length: number): string => `${'h'.repeat(36)}.${'p'.repeat(length - 81)}.${'s'.repeat(43)}`;

  it.each([1037, 4096])('may be %i characters long', async (length) => {
    const value = jwtShaped(length);
    expect(value).toHaveLength(length);
    const fake = ssm(() => ({ Parameter: { Type: 'SecureString', Value: value } }));
    await expect(awinTokenFromParameterStore(name, fake.client)()).resolves.toBe(value);
  });

  it.each([
    ['4097 characters', jwtShaped(4097)],
    ['a space', `${TOKEN} x`],
    ['a trailing line break', `${jwtShaped(1037)}\n`],
    ['a tab', `\t${TOKEN}`],
  ])('with %s is invalid and not quoted', async (_case, value) => {
    const fake = ssm(() => ({ Parameter: { Type: 'SecureString', Value: value } }));
    const error: unknown = await awinTokenFromParameterStore(name, fake.client)().then(() => undefined, (thrown: unknown) => thrown);
    expect(error).toMatchObject({ message: 'token_invalid' });
    expect(inspect(error)).not.toContain(value);
  });

  it('is undefined when it does not exist', async () => {
    await expect(awinTokenFromParameterStore(name, ssm(() => { throw named('ParameterNotFound'); }).client)()).resolves.toBeUndefined();
  });

  it.each([
    ['access denied', () => { throw named('AccessDeniedException'); }, 'token_unreadable'],
    ['a plain String', () => ({ Parameter: { Type: 'String', Value: TOKEN } }), 'token_invalid'],
    ['a line break', () => ({ Parameter: { Type: 'SecureString', Value: `${TOKEN}\nx` } }), 'token_invalid'],
  ] as const)('%s fails without quoting it', async (_case, answerWith, reason) => {
    await expect(awinTokenFromParameterStore(name, ssm(answerWith).client)()).rejects.toMatchObject({ message: reason });
  });

  it('reads no other parameter', async () => {
    const fake = ssm(() => ({}));
    await expect(awinTokenFromParameterStore('/other/awin-api-token', fake.client)()).rejects.toThrow('token_unreadable');
    expect(fake.send).not.toHaveBeenCalled();
  });
});

describe('the offers switch', () => {
  const name = '/cupmark/dev/offers-enabled';

  it.each([
    [() => ({ Parameter: { Value: 'on' } }), 'on'],
    [() => ({ Parameter: { Value: 'On' } }), 'off'],
    [() => { throw named('ParameterNotFound'); }, 'off'],
    [() => { throw named('ThrottlingException'); }, 'unread'],
  ] as const)('reads %s', async (answerWith, reading) => {
    await expect(offersSwitchReading({ parameterName: name, client: ssm(answerWith).client })()).resolves.toBe(reading);
  });
});
