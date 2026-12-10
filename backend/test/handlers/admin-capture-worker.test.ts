// The worker entry (M11-T19): built dark. With no settings, a non-EU configuration or the switch
// off, every message goes back to the queue untouched and nothing is read, called or written.
import { afterEach, describe, expect, it, vi } from 'vitest';

const ssm = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: class {
    public send(): Promise<{ Parameter?: { Value?: string } }> {
      return Promise.resolve(ssm.value === undefined ? {} : { Parameter: { Value: ssm.value } });
    }
  },
  GetParameterCommand: class {
    public readonly input: unknown;
    public constructor(input: unknown) {
      this.input = input;
    }
  },
}));

const bags = vi.hoisted(() => ({ outcomes: new Map<string, string | Error>() }));
vi.mock('../../src/admin/analysis/runner.ts', () => ({
  AnalysisService: class {
    public processBag(_runId: string, captureId: string): Promise<string> {
      const outcome = bags.outcomes.get(captureId);
      if (outcome instanceof Error) return Promise.reject(outcome);
      return Promise.resolve(outcome ?? 'proposed');
    }
  },
}));

const RUN = '01HZX3F6Q8M4N5P7R9S1T2V3W4';
const CAPTURE = '01HZX3F6Q8M4N5P7R9S1T2V3W5';
const BODY = JSON.stringify({ run_id: RUN, capture_id: CAPTURE });
const record = (messageId: string, body: string): { messageId: string; body: string } => ({ messageId, body });
const BASE = {
  TABLE_NAME: 'cupmark-dev-main',
  PHOTO_BUCKET: 'cupmark-dev-photos-123456789012',
  ANALYSIS_SWITCH_PARAMETER: '/cupmark/dev/capture-analysis-enabled',
};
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

type Handler = (event: never) => Promise<{ batchItemFailures: { itemIdentifier: string }[] }>;

async function load(env: Record<string, string>): Promise<Handler> {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import('../../src/handlers/admin-capture-worker.ts')).handler;
}

afterEach(() => {
  vi.unstubAllEnvs();
  ssm.value = undefined;
  bags.outcomes.clear();
});

describe('the worker handler', () => {
  it('hands every message back when nothing is configured', async () => {
    const handler = await load({});
    const result = await handler({ Records: [record('a', BODY), record('b', BODY)] } as never);
    expect(result.batchItemFailures.map((f) => f.itemIdentifier)).toEqual(['a', 'b']);
  });

  it('hands every message back while the switch is off', async () => {
    ssm.value = 'off';
    const handler = await load({ ...BASE, ANALYSIS_SETTINGS: JSON.stringify(SETTINGS) });
    const result = await handler({ Records: [record('a', BODY)] } as never);
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'a' }]);
  });

  it('hands every message back for a non-EU configuration, even with the switch on', async () => {
    ssm.value = 'on';
    const handler = await load({ ...BASE, ANALYSIS_SETTINGS: JSON.stringify({ ...SETTINGS, region: 'us-east-1', modelId: 'global.anthropic.claude-haiku-5-5' }) });
    const result = await handler({ Records: [record('a', BODY)] } as never);
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'a' }]);
  });

  describe('with the switch on', () => {
    const ID = (n: number): string => `01HZX3F6Q8M4N5P7R9S1T2V3W${String(n)}`;
    const body = (n: number): string => JSON.stringify({ run_id: RUN, capture_id: ID(n) });

    it('retries failed and conflict, and is done with proposed, emptied, budget_stopped and gone', async () => {
      ssm.value = 'on';
      const handler = await load({ ...BASE, ANALYSIS_SETTINGS: JSON.stringify(SETTINGS) });
      const outcomes = ['failed', 'conflict', 'proposed', 'emptied', 'budget_stopped', 'gone'];
      outcomes.forEach((outcome, index) => bags.outcomes.set(ID(index), outcome));
      const result = await handler({ Records: outcomes.map((_o, index) => record(`m${String(index)}`, body(index))) } as never);
      expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm0' }, { itemIdentifier: 'm1' }]);
    });

    it('is done with a malformed body, and retries a message whose processing threw', async () => {
      ssm.value = 'on';
      const handler = await load({ ...BASE, ANALYSIS_SETTINGS: JSON.stringify(SETTINGS) });
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      bags.outcomes.set(ID(1), new Error('boom'));
      const result = await handler({ Records: [record('bad', 'not json'), record('thrown', body(1)), record('ok', body(2))] } as never);
      expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'thrown' }]);
      expect(log.mock.calls.flat().join(' ')).not.toContain(ID(1));
      log.mockRestore();
    });
  });
});
