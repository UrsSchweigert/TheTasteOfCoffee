// The coach's stage configuration and its Bedrock adapter (M15-T5, M15-T6; ADR 0078 points 7 to
// 9, the addendum of 2026-12-08 on the region and of 2026-12-09 on the numbers). No real model
// is called: the adapter is given a fake `send`.
import type { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { describe, expect, it } from 'vitest';
import { createCoachBedrockModelClient, newCoachBedrockClient } from '../../src/coach/bedrock-client.ts';
import type { CoachBedrockSender } from '../../src/coach/bedrock-client.ts';
import {
  APPROVED_COACH_REGION,
  COACH_CONFIG_ENV,
  CoachConfigError,
  coachConfigFromEnv,
  coachConfigOf,
  nanoOf,
  unitsOf,
  wholeCredits,
  worstCaseNano,
  worstCaseUnits,
} from '../../src/coach/config.ts';
import { ACTIVE_COACH_PROFILE_ID } from '../../src/coach/model-setting.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import { CONFIG_JSON, testConfig } from './support.ts';

describe('the stage configuration', () => {
  it('reads the numbers the owner decided', () => {
    const config = testConfig();
    expect(config).toMatchObject({ allowancePaidCredits: 500, allowanceTrialCredits: 150, windowCredits: 6, windowMs: 180_000, dayCredits: 60, spacingMs: 10_000, maxOutputTokens: 500, outputWeight: 5 });
    expect(coachConfigOf({ ...CONFIG_JSON, global_cap_usd_cents: 2000 }).globalCapNano).toBe(20_000_000_000);
    expect(config.globalCapNano).toBe(2_000_000_000);
  });

  it('computes units, the worst case and money in whole numbers', () => {
    const config = testConfig();
    expect(unitsOf(config, 1500, 300)).toBe(3000);
    expect(worstCaseUnits(config)).toBe(4000);
    expect(nanoOf(config, 1500, 300)).toBe(1500 * 1100 + 300 * 5500);
    expect(worstCaseNano(config)).toBe(1500 * 1100 + 500 * 5500);
    expect(wholeCredits(499_999)).toBe(499);
    expect(wholeCredits(-5)).toBe(0);
  });

  it.each([
    ['another region', { region: 'eu-west-1' }],
    ['a US region', { region: 'us-east-1' }],
    ['the global profile', { model_id: 'global.anthropic.claude-haiku-4-5-20251001-v1:0' }],
    ['a US profile', { model_id: 'us.anthropic.claude-haiku-4-5-20251001-v1:0' }],
    ['the plain model id (not in eu-central-1 itself)', { model_id: 'anthropic.claude-haiku-4-5-20251001-v1:0' }],
    ['another model', { model_id: 'eu.anthropic.claude-sonnet-5-5' }],
    ['the inactive model (Haiku 5.5)', { model_id: 'eu.anthropic.claude-haiku-5-5' }],
    ['an ARN', { model_id: 'arn:aws:bedrock:eu-central-1::inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0' }],
    ['a longer id of the approved profile', { model_id: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0-evil' }],
    ['a suffix added to the approved profile', { model_id: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0-20261001-v1:0' }],
    ['an output cap above 500', { max_output_tokens: 501 }],
    ['a model deadline not below the API timeout', { model_timeout_ms: 28_500 }],
    ['an API timeout above the HTTP API limit', { api_timeout_ms: 31_000 }],
    ['an allowance outside the contract', { allowance_paid_credits: 520 }],
    ['an unknown key', { extra: 1 }],
    ['a missing number', { day_credits: undefined }],
  ])('refuses %s', (_, change) => {
    expect(() => coachConfigOf({ ...CONFIG_JSON, ...change })).toThrow(CoachConfigError);
  });

  it('accepts exactly the active profile (Claude Haiku 4.5, EU)', () => {
    expect(coachConfigOf(CONFIG_JSON).modelId).toBe('eu.anthropic.claude-haiku-4-5-20251001-v1:0');
    expect(ACTIVE_COACH_PROFILE_ID).toBe('eu.anthropic.claude-haiku-4-5-20251001-v1:0');
  });

  it('is off (undefined) when the variable is missing, not JSON or not valid', () => {
    expect(coachConfigFromEnv({})).toBeUndefined();
    expect(coachConfigFromEnv({ [COACH_CONFIG_ENV]: '' })).toBeUndefined();
    expect(coachConfigFromEnv({ [COACH_CONFIG_ENV]: '{' })).toBeUndefined();
    expect(coachConfigFromEnv({ [COACH_CONFIG_ENV]: JSON.stringify({ ...CONFIG_JSON, region: 'us-east-1' }) })).toBeUndefined();
    expect(coachConfigFromEnv({ [COACH_CONFIG_ENV]: JSON.stringify(CONFIG_JSON) })?.region).toBe(APPROVED_COACH_REGION);
  });
});

function output(overrides: Partial<ConverseCommandOutput> = {}): ConverseCommandOutput {
  return {
    output: { message: { role: 'assistant', content: [{ text: '{"topic":"preparation"' }, { text: ',"change_ids":[],"text":"x"}' }] } },
    stopReason: 'end_turn',
    usage: { inputTokens: 900, outputTokens: 120, totalTokens: 1020 },
    metrics: { latencyMs: 1 },
    $metadata: {},
    ...overrides,
  };
}

function recordingSender(answer: () => Promise<ConverseCommandOutput>): CoachBedrockSender & { commands: ConverseCommand[]; signals: AbortSignal[] } {
  const commands: ConverseCommand[] = [];
  const signals: AbortSignal[] = [];
  return {
    commands,
    signals,
    send(command, options) {
      commands.push(command);
      signals.push(options.abortSignal);
      return answer();
    },
  };
}

const request = { system: 'SYSTEM PROMPT', user: 'USER PROMPT', signal: new AbortController().signal };

describe('the Bedrock adapter', () => {
  it('sends the fixed prompt to the configured profile with the output cap, and returns text, stop reason and token counts', async () => {
    const sender = recordingSender(() => Promise.resolve(output()));
    const client = createCoachBedrockModelClient(sender, testConfig());
    const answer = await client.explain(request);
    expect(answer).toEqual({ text: '{"topic":"preparation","change_ids":[],"text":"x"}', stopReason: 'end_turn', usage: { inputTokens: 900, outputTokens: 120 } });
    expect(sender.commands).toHaveLength(1);
    const input = sender.commands[0]?.input;
    expect(input?.modelId).toBe('eu.anthropic.claude-haiku-4-5-20251001-v1:0');
    expect(input?.inferenceConfig?.maxTokens).toBe(500);
    expect(input?.system).toEqual([{ text: 'SYSTEM PROMPT' }]);
    expect(input?.messages).toEqual([{ role: 'user', content: [{ text: 'USER PROMPT' }] }]);
    expect(sender.signals[0]).toBe(request.signal);
  });

  it('fails before any call if the region or profile is not the approved one, or the output cap is above 500', () => {
    const sender = recordingSender(() => Promise.resolve(output()));
    const config = testConfig();
    expect(() => createCoachBedrockModelClient(sender, { ...config, region: 'eu-west-1' })).toThrow(CoachConfigError);
    expect(() => createCoachBedrockModelClient(sender, { ...config, modelId: 'global.anthropic.claude-haiku-4-5-20251001-v1:0' })).toThrow(CoachConfigError);
    expect(() => createCoachBedrockModelClient(sender, { ...config, maxOutputTokens: 501 })).toThrow(RangeError);
    expect(() => newCoachBedrockClient({ ...config, region: 'us-east-1' })).toThrow(CoachConfigError);
    expect(() => newCoachBedrockClient({ ...config, maxOutputTokens: 4096 })).toThrow(RangeError);
    expect(sender.commands).toHaveLength(0);
  });

  it('makes a real SDK client in the approved region with one attempt only (no retry that could bill twice)', async () => {
    const client = newCoachBedrockClient(testConfig());
    expect(await client.config.region()).toBe('eu-central-1');
    expect(await client.config.maxAttempts()).toBe(1);
    client.destroy();
  });

  it.each([
    ['ThrottlingException', 'throttle'],
    ['ServiceQuotaExceededException', 'throttle'],
    ['AbortError', 'timeout'],
    ['TimeoutError', 'timeout'],
    ['ValidationException', 'error'],
    ['InternalServerException', 'error'],
  ])('turns %s into a %s failure that carries no message', async (name, kind) => {
    const sender = recordingSender(() => Promise.reject(Object.assign(new Error('echo of USER PROMPT'), { name })));
    const failure = await createCoachBedrockModelClient(sender, testConfig()).explain(request).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CoachModelError);
    expect((failure as CoachModelError).kind).toBe(kind);
    expect((failure as CoachModelError).message).not.toContain('USER PROMPT');
    expect((failure as CoachModelError).errorClass).toBe(name);
  });

  it('a call after the deadline fired is a timeout', async () => {
    const controller = new AbortController();
    controller.abort();
    const sender = recordingSender(() => Promise.reject(new Error('aborted')));
    const failure = await createCoachBedrockModelClient(sender, testConfig()).explain({ ...request, signal: controller.signal }).catch((error: unknown) => error);
    expect((failure as CoachModelError).kind).toBe('timeout');
  });

  it('an answer without token counts is a failure (its cost is unknown)', async () => {
    const sender = recordingSender(() => Promise.resolve(output({ usage: undefined })));
    const failure = await createCoachBedrockModelClient(sender, testConfig()).explain(request).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(CoachModelError);
  });
});
