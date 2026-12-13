// The environment of the analysis Lambdas and the queue port (M11-T19): the settings are checked
// EU-only before any client exists, the queue message holds the two ids and nothing else.
import type { SendMessageCommand } from '@aws-sdk/client-sqs';
import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_SETTINGS_ENV,
  ANALYSIS_SWITCH_PARAMETER,
  analysisConfigFromEnv,
  parseQueueMessage,
  sqsAnalysisQueue,
} from '../../src/admin/analysis-environment.ts';
import { onceSwitch } from '../../src/admin/nearby-shops.ts';

const SETTINGS = {
  region: 'eu-central-1',
  modelId: 'eu.anthropic.claude-haiku-5-5',
  versionLabel: 'haiku-5-5',
  monthlyCapMicro: 1_500_000_000,
  warnPercent: 80,
  photoCap: 100,
  maxTurnsPerBag: 3,
  callDeadlineMs: 60_000,
  inputMicroPerToken: 10,
  outputMicroPerToken: 50,
  worstInputTokensPerPhoto: 2500,
  instructionTokens: 1500,
  maxOutputTokens: 1500,
  typicalInputTokensPerPhoto: 1200,
  typicalOutputTokens: 400,
};
const envOf = (settings: unknown): Record<string, string> => ({ [ANALYSIS_SETTINGS_ENV]: JSON.stringify(settings) });
const RUN = '01HZX3F6Q8M4N5P7R9S1T2V3W4';
const CAPTURE = '01HZX3F6Q8M4N5P7R9S1T2V3W5';
const QUEUE_URL = 'https://sqs.eu-central-1.amazonaws.com/123456789012/cupmark-dev-capture-analysis';

describe('analysisConfigFromEnv', () => {
  it('reads the stage settings', () => {
    expect(analysisConfigFromEnv(envOf(SETTINGS))?.modelId).toBe('eu.anthropic.claude-haiku-5-5');
  });

  it('is undefined without settings', () => {
    expect(analysisConfigFromEnv({})).toBeUndefined();
    expect(analysisConfigFromEnv({ [ANALYSIS_SETTINGS_ENV]: '' })).toBeUndefined();
  });

  it('refuses a region other than eu-central-1, a global or US profile, and unknown or missing keys', () => {
    for (const bad of [
      { ...SETTINGS, region: 'eu-west-1' },
      { ...SETTINGS, region: 'us-east-1' },
      { ...SETTINGS, modelId: 'global.anthropic.claude-haiku-5-5' },
      { ...SETTINGS, modelId: 'us.anthropic.claude-haiku-5-5' },
      { ...SETTINGS, extra: 1 },
      { ...SETTINGS, photoCap: 0 },
    ]) {
      expect(() => analysisConfigFromEnv(envOf(bad))).toThrow();
    }
    const missing: Partial<typeof SETTINGS> = { ...SETTINGS };
    delete missing.photoCap;
    expect(() => analysisConfigFromEnv(envOf(missing))).toThrow();
    expect(() => analysisConfigFromEnv({ [ANALYSIS_SETTINGS_ENV]: '{' })).toThrow();
  });
});

describe('the queue port', () => {
  it('sends one message with the run id and the capture id only', async () => {
    const sent: SendMessageCommand[] = [];
    const client = {
      send: (command: SendMessageCommand): Promise<undefined> => {
        sent.push(command);
        return Promise.resolve(undefined);
      },
    };
    await sqsAnalysisQueue(client as never, QUEUE_URL).send({ runId: RUN, captureId: CAPTURE });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.input.QueueUrl).toBe(QUEUE_URL);
    expect(JSON.parse(sent[0]?.input.MessageBody ?? '')).toEqual({ run_id: RUN, capture_id: CAPTURE });
  });

  it('reads back what it sent and nothing else', () => {
    expect(parseQueueMessage(JSON.stringify({ run_id: RUN, capture_id: CAPTURE }))).toEqual({ runId: RUN, captureId: CAPTURE });
    expect(parseQueueMessage(JSON.stringify({ run_id: RUN, capture_id: CAPTURE, note: 'x' }))).toBeUndefined();
    expect(parseQueueMessage(JSON.stringify({ run_id: 'x', capture_id: CAPTURE }))).toBeUndefined();
    expect(parseQueueMessage('not json')).toBeUndefined();
  });
});

describe('the analysis switch', () => {
  const NAME = '/cupmark/dev/capture-analysis-enabled';

  it('is on only for exactly `on` of this repo\'s parameter, and is read once', async () => {
    let reads = 0;
    const on = onceSwitch(
      NAME,
      () => {
        reads += 1;
        return Promise.resolve('on');
      },
      ANALYSIS_SWITCH_PARAMETER,
    );
    expect(await on()).toBe(true);
    expect(await on()).toBe(true);
    expect(reads).toBe(1);
  });

  it('is off for other values, a missing or unreadable parameter, and other names', async () => {
    expect(await onceSwitch(NAME, () => Promise.resolve('ON'), ANALYSIS_SWITCH_PARAMETER)()).toBe(false);
    expect(await onceSwitch(NAME, () => Promise.resolve(undefined), ANALYSIS_SWITCH_PARAMETER)()).toBe(false);
    expect(await onceSwitch(NAME, () => Promise.reject(new Error('denied')), ANALYSIS_SWITCH_PARAMETER)()).toBe(false);
    expect(await onceSwitch(undefined, () => Promise.resolve('on'), ANALYSIS_SWITCH_PARAMETER)()).toBe(false);
    expect(await onceSwitch('/cupmark/dev/nearby-shops-enabled', () => Promise.resolve('on'), ANALYSIS_SWITCH_PARAMETER)()).toBe(false);
    expect(await onceSwitch('/other/dev/capture-analysis-enabled', () => Promise.resolve('on'), ANALYSIS_SWITCH_PARAMETER)()).toBe(false);
  });
});
