// The CoffeeDB switch (M7-T74), with a fake SSM client and a fake clock.
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { describe, expect, it } from 'vitest';
import { COFFEEDB_DAILY_SWITCH_PARAMETER_ENV, DESCRIPTIONS_SWITCH_PARAMETER_ENV, descriptionsSwitch, COFFEEDB_SWITCH_PARAMETER_ENV, PICTURES_SWITCH_PARAMETER_ENV, SWITCH_REFRESH_MS, TUTORIALS_SWITCH_PARAMETER_ENV, COACH_SWITCH_PARAMETER_ENV, COACH_REVIEW_SWITCH_PARAMETER_ENV, coachReviewSwitch, coachSwitch, coffeeDbSwitch, dailySwitch, picturesSwitch, tutorialsSwitch } from '../../src/coffeedb/switch.ts';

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

describe('pictures switch (M7-T93)', () => {
  const PICTURES = '/cupmark/dev/pictures-enabled';

  it('is named by PICTURES_SWITCH_PARAMETER and is on only for exactly "on"', async () => {
    expect(PICTURES_SWITCH_PARAMETER_ENV).toBe('PICTURES_SWITCH_PARAMETER');
    const stub = ssm(() => value('on'));
    expect(await picturesSwitch({ parameterName: PICTURES, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: PICTURES }]);
    for (const text of ['off', 'ON', ' on', 'true', '']) {
      expect(await picturesSwitch({ parameterName: PICTURES, client: ssm(() => value(text)).client })()).toBe(false);
    }
  });

  it('is off by default: no parameter name, a missing or unreadable parameter', async () => {
    const stub = ssm(() => value('on'));
    expect(await picturesSwitch({ parameterName: undefined, client: stub.client })()).toBe(false);
    expect(stub.sent).toEqual([]);
    expect(await picturesSwitch({ parameterName: PICTURES, client: ssm(() => Promise.reject(Object.assign(new Error('ParameterNotFound'), { name: 'ParameterNotFound' }))).client })()).toBe(false);
  });

  it('reads only its own parameter: not the CoffeeDB switch, not another project\'s, not another stage', async () => {
    for (const name of ['/cupmark/dev/coffeedb-enabled', '/cupmark/dev/pictures-enabled/x', '/other/dev/pictures-enabled', '/cupmark/test/pictures-enabled', '/cupmark/dev/pictures']) {
      const stub = ssm(() => value('on'));
      expect(await picturesSwitch({ parameterName: name, client: stub.client })()).toBe(false);
      expect(stub.sent).toEqual([]);
    }
    const stub = ssm(() => value('on'));
    expect(await coffeeDbSwitch({ parameterName: PICTURES, client: stub.client })()).toBe(false);
    expect(await picturesSwitch({ parameterName: NAME, client: stub.client })()).toBe(false);
    expect(stub.sent).toEqual([]);
  });

  it('is read again after a minute, not before', async () => {
    let now = 0;
    let current = 'off';
    const stub = ssm(() => value(current));
    const reader = picturesSwitch({ parameterName: PICTURES, client: stub.client, now: () => now });
    expect(await reader()).toBe(false);
    current = 'on';
    now = SWITCH_REFRESH_MS - 1;
    expect(await reader()).toBe(false);
    now = SWITCH_REFRESH_MS;
    expect(await reader()).toBe(true);
    expect(stub.sent).toHaveLength(2);
  });
});

describe('descriptions switch (M7-T116)', () => {
  const DESCRIPTIONS = '/cupmark/dev/descriptions-enabled';

  it('is named by DESCRIPTIONS_SWITCH_PARAMETER and is on only for exactly "on"', async () => {
    expect(DESCRIPTIONS_SWITCH_PARAMETER_ENV).toBe('DESCRIPTIONS_SWITCH_PARAMETER');
    const stub = ssm(() => value('on'));
    expect(await descriptionsSwitch({ parameterName: DESCRIPTIONS, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: DESCRIPTIONS }]);
    for (const text of ['off', 'ON', ' on', 'true', '']) {
      expect(await descriptionsSwitch({ parameterName: DESCRIPTIONS, client: ssm(() => value(text)).client })()).toBe(false);
    }
    expect(await descriptionsSwitch({ parameterName: DESCRIPTIONS, client: ssm(() => Promise.reject(new Error('ParameterNotFound'))).client })()).toBe(false);
  });

  it('is off without a name and reads only its own parameter', async () => {
    const stub = ssm(() => value('on'));
    for (const name of [undefined, '/cupmark/dev/pictures-enabled', '/cupmark/dev/coffeedb-enabled', '/other/dev/descriptions-enabled', '/cupmark/test/descriptions-enabled', `${DESCRIPTIONS}/x`]) {
      expect(await descriptionsSwitch({ parameterName: name, client: stub.client })()).toBe(false);
    }
    expect(stub.sent).toEqual([]);
  });

  it('is at most a minute old', async () => {
    let now = 0;
    let current = 'on';
    const reader = descriptionsSwitch({ parameterName: DESCRIPTIONS, client: ssm(() => value(current)).client, now: () => now });
    expect(await reader()).toBe(true);
    current = 'off';
    now = SWITCH_REFRESH_MS - 1;
    expect(await reader()).toBe(true);
    now = SWITCH_REFRESH_MS;
    expect(await reader()).toBe(false);
  });
});

describe('the "New today" switch (M7-T100)', () => {
  it('names its environment variable and reads only its own parameter, on only for exactly "on"', async () => {
    expect(COFFEEDB_DAILY_SWITCH_PARAMETER_ENV).toBe('COFFEEDB_DAILY_SWITCH_PARAMETER');
    const name = '/cupmark/dev/coffeedb-daily-enabled';
    const stub = ssm(() => value('on'));
    expect(await dailySwitch({ parameterName: name, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: name }]);
    expect(await dailySwitch({ parameterName: name, client: ssm(() => value('ON')).client })()).toBe(false);
    for (const other of [NAME, '/cupmark/dev/pictures-enabled', '/other/dev/coffeedb-daily-enabled', '/cupmark/staging/coffeedb-daily-enabled', undefined]) {
      const untouched = ssm(() => value('on'));
      expect(await dailySwitch({ parameterName: other, client: untouched.client })()).toBe(false);
      expect(untouched.sent).toEqual([]);
    }
    // The lookup switch does not accept the daily name.
    expect(await coffeeDbSwitch({ parameterName: name, client: ssm(() => value('on')).client })()).toBe(false);
  });
});

describe('tutorials switch (M10-T15; ADR 0092 point 9)', () => {
  const TUTORIALS = '/cupmark/dev/tutorials-enabled';

  it('names its environment variable, and is on only for exactly "on"', async () => {
    expect(TUTORIALS_SWITCH_PARAMETER_ENV).toBe('TUTORIALS_SWITCH_PARAMETER');
    const stub = ssm(() => value('on'));
    expect(await tutorialsSwitch({ parameterName: TUTORIALS, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: TUTORIALS }]);
    for (const text of ['off', 'ON', ' on', 'true', '1', '']) {
      expect(await tutorialsSwitch({ parameterName: TUTORIALS, client: ssm(() => value(text)).client })()).toBe(false);
    }
  });

  it('is off, without a read, for no name, another name or another stage', async () => {
    for (const name of [undefined, '', '/cupmark/dev/coffeedb-enabled', '/other/dev/tutorials-enabled', '/cupmark/test/tutorials-enabled']) {
      const stub = ssm(() => value('on'));
      expect(await tutorialsSwitch({ parameterName: name, client: stub.client })()).toBe(false);
      expect(stub.sent).toEqual([]);
    }
  });

  it('is off when the parameter is missing or unreadable, and is read again after a minute', async () => {
    expect(await tutorialsSwitch({ parameterName: TUTORIALS, client: ssm(() => Promise.reject(new Error('ParameterNotFound'))).client })()).toBe(false);
    let text = 'on';
    let now = 1_000;
    const stub = ssm(() => value(text));
    const reader = tutorialsSwitch({ parameterName: TUTORIALS, client: stub.client, now: () => now });
    expect(await reader()).toBe(true);
    text = 'off';
    now += SWITCH_REFRESH_MS - 1;
    expect(await reader()).toBe(true);
    now += 1;
    expect(await reader()).toBe(false);
    expect(stub.sent).toHaveLength(2);
  });
});

describe('coach switch (M15-T6; ADR 0078 point 12)', () => {
  const COACH = '/cupmark/prod/coach-enabled';

  it('names its environment variable, and is on only for exactly "on"', async () => {
    expect(COACH_SWITCH_PARAMETER_ENV).toBe('COACH_SWITCH_PARAMETER');
    const stub = ssm(() => value('on'));
    expect(await coachSwitch({ parameterName: COACH, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: COACH }]);
    for (const text of ['off', 'ON', ' on', 'on ', 'true', '1', '']) {
      expect(await coachSwitch({ parameterName: COACH, client: ssm(() => value(text)).client })()).toBe(false);
    }
  });

  it('is off, without a read, for no name, another name or another stage', async () => {
    for (const name of [undefined, '', '/cupmark/dev/tutorials-enabled', '/cupmark/dev/coach-review-enabled', '/other/dev/coach-enabled', '/cupmark/test/coach-enabled']) {
      const stub = ssm(() => value('on'));
      expect(await coachSwitch({ parameterName: name, client: stub.client })()).toBe(false);
      expect(stub.sent).toEqual([]);
    }
  });

  it('is off when the parameter is missing or unreadable, and a change takes effect within 60 seconds', async () => {
    expect(await coachSwitch({ parameterName: COACH, client: ssm(() => Promise.reject(new Error('ParameterNotFound'))).client })()).toBe(false);
    expect(await coachSwitch({ parameterName: COACH, client: ssm(() => Promise.resolve({})).client })()).toBe(false);
    let text = 'on';
    let now = 1_000;
    const stub = ssm(() => value(text));
    const reader = coachSwitch({ parameterName: COACH, client: stub.client, now: () => now });
    expect(await reader()).toBe(true);
    text = 'off';
    now += SWITCH_REFRESH_MS - 1;
    expect(await reader()).toBe(true);
    now += 1;
    expect(await reader()).toBe(false);
    text = 'on';
    now += SWITCH_REFRESH_MS;
    expect(await reader()).toBe(true);
    expect(stub.sent).toHaveLength(3);
  });
});

describe('coach session review switch (M15-T19; ADR 0078 addendum section 7)', () => {
  const REVIEW = '/cupmark/dev/coach-review-enabled';

  it('names its environment variable, and is on only for exactly "on"', async () => {
    expect(COACH_REVIEW_SWITCH_PARAMETER_ENV).toBe('COACH_REVIEW_SWITCH_PARAMETER');
    const stub = ssm(() => value('on'));
    expect(await coachReviewSwitch({ parameterName: REVIEW, client: stub.client })()).toBe(true);
    expect(stub.sent).toEqual([{ Name: REVIEW }]);
    for (const text of ['off', 'ON', 'On', ' on', 'on ', 'on\n', 'true', '1', '']) {
      expect(await coachReviewSwitch({ parameterName: REVIEW, client: ssm(() => value(text)).client })(), JSON.stringify(text)).toBe(false);
    }
  });

  it('is off, without a read, for no name, another name or another stage (the coach switch is not it)', async () => {
    for (const name of [undefined, '', '/cupmark/dev/coach-enabled', '/cupmark/prod/coach-review-enabled-x', '/other/dev/coach-review-enabled', '/cupmark/test/coach-review-enabled']) {
      const stub = ssm(() => value('on'));
      expect(await coachReviewSwitch({ parameterName: name, client: stub.client })()).toBe(false);
      expect(stub.sent).toEqual([]);
    }
  });

  it('is off when the parameter is missing or unreadable, and a change takes effect within 60 seconds', async () => {
    expect(await coachReviewSwitch({ parameterName: REVIEW, client: ssm(() => Promise.reject(new Error('ParameterNotFound'))).client })()).toBe(false);
    expect(await coachReviewSwitch({ parameterName: REVIEW, client: ssm(() => Promise.resolve({})).client })()).toBe(false);
    let text = 'on';
    let now = 1_000;
    const stub = ssm(() => value(text));
    const reader = coachReviewSwitch({ parameterName: REVIEW, client: stub.client, now: () => now });
    expect(await reader()).toBe(true);
    text = 'off';
    now += SWITCH_REFRESH_MS - 1;
    expect(await reader()).toBe(true);
    now += 1;
    expect(await reader()).toBe(false);
    expect(stub.sent).toHaveLength(2);
  });
});
