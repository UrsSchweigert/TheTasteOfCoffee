// The CoffeeDB key from Parameter Store (M7-T5), with a fake SSM client and a
// made-up key.
import type { GetParameterCommand } from '@aws-sdk/client-ssm';
import type { SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import { CoffeeDbConfigurationError } from '../../src/coffeedb/errors.ts';
import { COFFEEDB_KEY_PARAMETER_ENV, coffeeDbKeyFromParameterStore } from '../../src/coffeedb/key.ts';
import { FAKE_KEY } from './fixtures.ts';

const NAME = '/cupmark/dev/coffeedb-api-key';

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

const secure = (value: string): Promise<unknown> => Promise.resolve({ Parameter: { Type: 'SecureString', Value: value } });

describe('CoffeeDB key', () => {
  it('names its environment variable', () => {
    expect(COFFEEDB_KEY_PARAMETER_ENV).toBe('COFFEEDB_KEY_PARAMETER');
  });

  it('is read once, decrypted, also by concurrent calls', async () => {
    const stub = ssm(() => secure(FAKE_KEY));
    const load = coffeeDbKeyFromParameterStore(NAME, stub.client);
    expect(await Promise.all([load(), load()])).toEqual([FAKE_KEY, FAKE_KEY]);
    expect(await load()).toBe(FAKE_KEY);
    expect(stub.sent).toEqual([{ Name: NAME, WithDecryption: true }]);
  });

  it.each([undefined, '', '/cupmark/dev/cursor-key', '/other/dev/coffeedb-api-key', '/cupmark/test/coffeedb-api-key'])(
    'refuses the parameter name %s without a call',
    async (name) => {
      const stub = ssm(() => secure(FAKE_KEY));
      await expect(coffeeDbKeyFromParameterStore(name, stub.client)()).rejects.toMatchObject({ reason: 'parameter_name' });
      expect(stub.sent).toEqual([]);
    },
  );

  it.each<[string, () => Promise<unknown>, string]>([
    ['a missing parameter', () => Promise.reject(new Error('ParameterNotFound')), 'unreadable'],
    ['no parameter in the answer', () => Promise.resolve({}), 'not_secure_string'],
    ['a plain String', () => Promise.resolve({ Parameter: { Type: 'String', Value: FAKE_KEY } }), 'not_secure_string'],
    ['no value', () => Promise.resolve({ Parameter: { Type: 'SecureString' } }), 'malformed_key'],
    ['a short key', () => secure(FAKE_KEY.slice(0, -1)), 'malformed_key'],
    ['a long key', () => secure(`${FAKE_KEY}0`), 'malformed_key'],
    ['capitals', () => secure(`cdb_live_${'A'.repeat(64)}`), 'malformed_key'],
    ['a trailing newline', () => secure(`${FAKE_KEY}\n`), 'malformed_key'],
  ])('is a configuration error for %s', async (_name, reply, reason) => {
    const load = coffeeDbKeyFromParameterStore(NAME, ssm(reply).client);
    const error: unknown = await load().then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(CoffeeDbConfigurationError);
    expect(error).toMatchObject({ reason });
    expect(`${JSON.stringify(error)} ${(error as Error).stack ?? ''}`).not.toContain(FAKE_KEY.slice(0, -1));
  });

  it('does not remember a failure', async () => {
    const stored = { value: 'nothing yet' };
    const stub = ssm(() => secure(stored.value));
    const load = coffeeDbKeyFromParameterStore(NAME, stub.client);
    await expect(load()).rejects.toBeInstanceOf(CoffeeDbConfigurationError);
    stored.value = FAKE_KEY;
    expect(await load()).toBe(FAKE_KEY);
    expect(stub.sent).toHaveLength(2);
  });
});
