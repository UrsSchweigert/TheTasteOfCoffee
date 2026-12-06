// The CoffeeDB switch (M7-T74), with a fake SSM client and a fake clock.
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import { COFFEEDB_SWITCH_PARAMETER_ENV, SWITCH_REFRESH_MS, coffeeDbSwitch } from '../../src/coffeedb/switch.ts';

const NAME = '/cupmark/dev/coffeedb-enabled';

function ssm(reply: () => Promise<unknown>): { client: Pick<SSMClient, 'send'>; sent: unknown[] } {
  const sent: unknown[] = [];
  return {
    sent,
    client: {
      send: (command: GetParameterCommand) => {
        sent.push(command.input);
        return reply();
      },
    },
  };
}

const value = (text: string): Promise<unknown> => Promise.resolve({ Parameter: { Type: 'String', Value: text } });

describe('CoffeeDB switch', () => {
  it('names its environment variable and a one-minute refresh', () => {
    expect(COFFEEDB_SWITCH_PARAMETER_ENV).toBe('COFFEEDB_SWITCH_PARAMETER');
    expect(SWITCH_REFRESH_MS).toBe(60_000);
  });

  it('is on only for exactly "on", read without decryption', async () => {
    const stub = ssm(() => value('on'));
    expect(await coffeeDbSwitch({ parameterName: NAME, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: NAME }]);
  });

  it.each(['off', 'ON', 'On', ' on', 'on ', 'true', '1', 'yes', ''])('is off for %j', async (text) => {
    expect(await coffeeDbSwitch({ parameterName: NAME, client: ssm(() => value(text)).client })()).toBe(false);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['a missing parameter', () => Promise.reject(Object.assign(new Error('ParameterNotFound'), { name: 'ParameterNotFound' }))],
    ['access denied', () => Promise.reject(new Error('AccessDenied'))],
    ['no value', () => Promise.resolve({ Parameter: {} })],
    ['no parameter', () => Promise.resolve({})],
  ])('is off for %s', async (_name, reply) => {
    expect(await coffeeDbSwitch({ parameterName: NAME, client: ssm(reply).client })()).toBe(false);
  });

  it.each([undefined, '', '/cupmark/dev/coffeedb-api-key', '/other/dev/coffeedb-enabled', '/cupmark/test/coffeedb-enabled'])(
    'is off without a read for the parameter name %j',
    async (name) => {
      const stub = ssm(() => value('on'));
      expect(await coffeeDbSwitch({ parameterName: name, client: stub.client })()).toBe(false);
      expect(stub.sent).toEqual([]);
    },
  );

  it('takes a change within 60 s without a deploy, and reads at most once a minute', async () => {
    let stored = 'off';
    let clock = Date.parse('2026-12-06T10:00:00Z');
    const stub = ssm(() => value(stored));
    const on = coffeeDbSwitch({ parameterName: NAME, client: stub.client, now: () => clock });
    expect(await on()).toBe(false);
    stored = 'on';
    clock += 30_000;
    expect(await on()).toBe(false);
    clock += 29_999;
    expect(await on()).toBe(false);
    expect(stub.sent).toHaveLength(1);
    clock += 1;
    expect(await on()).toBe(true);
    expect(stub.sent).toHaveLength(2);
    stored = 'off';
    clock += 60_000;
    expect(await on()).toBe(false);
    expect(stub.sent).toHaveLength(3);
  });

  it('a failed read is off for a minute, then read again', async () => {
    let fail = true;
    let clock = 0;
    const stub = ssm(() => (fail ? Promise.reject(new Error('throttled')) : value('on')));
    const on = coffeeDbSwitch({ parameterName: NAME, client: stub.client, now: () => clock });
    expect(await on()).toBe(false);
    fail = false;
    clock = 59_999;
    expect(await on()).toBe(false);
    clock = 60_000;
    expect(await on()).toBe(true);
    expect(stub.sent).toHaveLength(2);
  });

  it('concurrent callers share one read', async () => {
    const stub = ssm(() => value('on'));
    const on = coffeeDbSwitch({ parameterName: NAME, client: stub.client });
    expect(await Promise.all([on(), on(), on()])).toEqual([true, true, true]);
    expect(stub.sent).toHaveLength(1);
  });
});
