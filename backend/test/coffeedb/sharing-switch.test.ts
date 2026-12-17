// The sharing switch reader (ADR 0102 point 8): on only for exactly `on`, off for everything else.
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import { SHARING_SWITCH_PARAMETER_ENV, sharingSwitch } from '../../src/coffeedb/switch.ts';

const NAME = '/cupmark/dev/sharing-enabled';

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

describe('sharing switch', () => {
  it('names its environment variable', () => {
    expect(SHARING_SWITCH_PARAMETER_ENV).toBe('SHARING_SWITCH_PARAMETER');
  });

  it('is on only for exactly "on"', async () => {
    const stub = ssm(() => value('on'));
    expect(await sharingSwitch({ parameterName: NAME, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: NAME }]);
  });

  it.each(['off', 'ON', ' on', 'true', ''])('is off for the value %j', async (text) => {
    expect(await sharingSwitch({ parameterName: NAME, client: ssm(() => value(text)).client })()).toBe(false);
  });

  it('is off, without throwing, when the read fails or the parameter is missing', async () => {
    expect(await sharingSwitch({ parameterName: NAME, client: ssm(() => Promise.reject(new Error('AccessDenied'))).client })()).toBe(false);
    expect(await sharingSwitch({ parameterName: NAME, client: ssm(() => Promise.resolve({})).client })()).toBe(false);
  });

  it.each([undefined, '', '/cupmark/dev/coach-enabled', '/other/dev/sharing-enabled', '/cupmark/test/sharing-enabled'])('is off without a read for the name %j', async (name) => {
    const stub = ssm(() => value('on'));
    expect(await sharingSwitch({ parameterName: name, client: stub.client })()).toBe(false);
    expect(stub.sent).toEqual([]);
  });
});
