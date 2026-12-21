// Shared fixtures of the coach tests (M15-T5 to T7): requests, the stage configuration and
// model answers. Made-up ids and numbers only; nothing here is a real person's data.
import { vi } from 'vitest';
import { coachConfigOf } from '../../src/coach/config.ts';
import type { CoachConfig, CoachConfigJson } from '../../src/coach/config.ts';
import type { CoachExplanationRequest } from '../../src/generated/contract.ts';

/** The stage configuration the owner decided (ADR 0078 addendum of 2026-12-09), with the dev cap. */
export const CONFIG_JSON: CoachConfigJson = {
  region: 'eu-central-1',
  model_id: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0',
  max_output_tokens: 500,
  input_token_bound: 1500,
  output_weight: 5,
  allowance_paid_credits: 500,
  allowance_trial_credits: 150,
  window_credits: 6,
  window_seconds: 180,
  day_credits: 60,
  spacing_seconds: 10,
  global_cap_usd_cents: 200,
  warn_percent: 80,
  input_nano_usd_per_token: 1100,
  output_nano_usd_per_token: 5500,
  api_timeout_ms: 29_000,
  model_timeout_ms: 20_000,
  brake_failures: 5,
  brake_window_seconds: 60,
  brake_seconds: 300,
  brew_window_credits: 12,
  brew_window_seconds: 180,
  brew_day_credits: 100,
  brew_step_cap: 12,
  brew_session_seconds: 10_800,
};

export function testConfig(overrides: Partial<CoachConfigJson> = {}): CoachConfig {
  return coachConfigOf({ ...CONFIG_JSON, ...overrides });
}

/** A small espresso request: acidity rated too high, two of the changes the file allows for it. */
export function espressoRequest(overrides: Partial<CoachExplanationRequest> = {}): CoachExplanationRequest {
  return {
    vocabulary_version: 7,
    language: 'en',
    parameters: { method: 'espresso', dose_dg: 180, water_g: 36, water_temp_c: 93, brew_time_s: 28, grind_normalised: 3 },
    criteria: [{ criterion: 'acidity', direction: 'too_high', score: 4 }],
    change_ids: ['grind_finer', 'water_hotter'],
    ...overrides,
  };
}

/** The largest request the contract allows, with every field and every change id (all allowed by the file for these readings). */
export function largestRequest(language: 'en' | 'de'): CoachExplanationRequest {
  return {
    vocabulary_version: 7,
    language,
    parameters: {
      method: 'espresso',
      dose_dg: 1000,
      water_g: 1500,
      water_temp_c: 100,
      brew_time_s: 172800,
      grind_normalised: 10,
      grinder: 'kingrinder_k6',
      grind_setting: 239,
      water_type: 'remineralised',
      milk: 'other_plant',
    },
    criteria: [
      { criterion: 'aroma', direction: 'too_low', score: 1.5 },
      { criterion: 'flavour', direction: 'too_low', score: 2.5 },
      { criterion: 'aftertaste', direction: 'too_low', score: 3.5 },
      { criterion: 'acidity', direction: 'too_high', score: 5 },
      { criterion: 'body', direction: 'too_low', score: 1.5 },
      { criterion: 'sweetness', direction: 'too_low', score: 2.5 },
      { criterion: 'balance', direction: 'too_low', score: 3.5 },
      { criterion: 'overall', direction: 'too_low', score: 4 },
    ],
    intensities: [
      { dimension: 'acidity', direction: 'too_low' },
      { dimension: 'body', direction: 'too_high' },
      { dimension: 'bitterness', direction: 'too_high' },
    ],
    change_ids: ['grind_finer', 'grind_coarser', 'water_hotter', 'water_cooler', 'time_longer', 'time_shorter', 'dose_more', 'dose_less'],
    roast_level: 'medium_light',
    process: 'carbonic_maceration',
    origin: 'democratic_republic_of_the_congo',
    days_since_roast: 365,
  };
}

export const GOOD_TEXT_EN =
  'Your shot tasted too sour, which usually means the water did not pull enough out of the coffee. A finer grind slows the water down and hotter water extracts more of the sweet and bitter parts, so the sourness should calm down.';
export const GOOD_TEXT_DE =
  'Dein Espresso war zu sauer. Das heißt meist, dass das Wasser zu wenig aus dem Kaffee gelöst hat. Wenn du feiner mahlst und heißeres Wasser nimmst, wird mehr gelöst und die Säure wird runder.';

/** The model's raw text for an answer object. */
export function answerText(value: unknown): string {
  return JSON.stringify(value);
}

export function goodAnswer(overrides: Record<string, unknown> = {}): string {
  return answerText({ topic: 'preparation', change_ids: ['grind_finer', 'water_hotter'], text: GOOD_TEXT_EN, ...overrides });
}

/**
 * Runs `work` while every console method and every write to stdout and stderr is captured, and
 * returns what was written. The writes are not passed on.
 */
export async function captureOutput(work: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const record = (...args: unknown[]): void => {
    lines.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '));
  };
  const write = (chunk: string | Uint8Array): boolean => {
    lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  };
  const spies = [
    ...(['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((name) => vi.spyOn(console, name).mockImplementation(record)),
    vi.spyOn(process.stdout, 'write').mockImplementation(write),
    vi.spyOn(process.stderr, 'write').mockImplementation(write),
  ];
  try {
    await work();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return lines.join('\n');
}
