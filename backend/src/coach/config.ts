// The stage configuration of the AI coach (M15-T5, M15-T6; ADR 0078 and its addendum of
// 2026-12-09). Every number the owner decided lives here, read from one JSON value that infra
// sets per stage in code (COACH_CONFIG; M15-T8), never scattered in code and never a secret:
// there is no key, the model is reached with the function's IAM role only.
//
// A missing, unreadable or invalid configuration means the coach is off (not_available), never a
// default that could work by accident; this holds for the brew route's five keys as well.
// The checks refuse a model or region other than the one
// M15-T1 approved (CLAUDE.md invariant 6 and its ADR 0078 exception: the EU inference profile of
// the active Claude Haiku model, set in model-setting.ts, called from eu-central-1; the global profile is never used), an output cap
// above 500 tokens, and a model deadline that is not below the API's.
import { z } from 'zod';
import { CoachCreditsAllowanceSchema } from '../generated/contract.ts';
import { ACTIVE_COACH_PROFILE_ID } from './model-setting.ts';

/** The one region the coach's Bedrock client is pinned to (ADR 0078 addendum of 2026-12-08). */
export const APPROVED_COACH_REGION = 'eu-central-1';
/**
 * The one model approved: the EU cross-region inference profile named by the active setting
 * (model-setting.ts). Its exact id only: no global or other geography's profile, no other model, no ARN.
 */
export const APPROVED_COACH_MODEL = new RegExp(`^${ACTIVE_COACH_PROFILE_ID.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
/**
 * The input bound of a brew question that carries the sealed memory of earlier exchanges (ADR 0115, "Input
 * bound"). A constant, not a stage setting; every other request has the configured `input_token_bound`.
 */
export const MEMORY_INPUT_TOKEN_BOUND = 2500;
/** The output cap may never be higher than this (addendum section 5). */
export const MAX_OUTPUT_TOKENS_LIMIT = 500;
/** 1 coaching credit = 1,000 token units (addendum section 1). A definition, not a setting. */
export const UNITS_PER_CREDIT = 1000;
/** The HTTP API's integration timeout cannot be longer than this. */
export const HTTP_API_TIMEOUT_LIMIT_MS = 30_000;
/** The model call's deadline must end at least this long before the API's. */
export const MODEL_DEADLINE_MARGIN_MS = 1000;
/** The shortest model call worth starting; with less time left before the API's timeout no call is made. */
export const MIN_MODEL_CALL_MS = 2000;
/** The one retry of a dropped answer is started only if no more than this has passed since the request began: the call must end before the API's timeout. */
export const RETRY_LATEST_START_MS = 10_000;
/** The coach Lambda's own timeout (infra/src/coach.ts, COACH_FUNCTION_TIMEOUT_S): the function is killed at this, before the API's timeout, so a call must end well before it. */
export const COACH_FUNCTION_TIMEOUT_MS = 28_000;
/** What the retry leaves before the function's timeout, for the settlement and the log line. */
export const RETRY_SETTLE_MARGIN_MS = 1000;
/** 1 US cent in nano-USD: money is counted in whole nano-USD, so a price per token is a whole number. */
export const NANO_USD_PER_CENT = 10_000_000;
/**
 * The brew session cap can never be higher than this: the contract bounds `step_total` and `steps_left`
 * (CoachBrewStepsLeft) at 12. A bound of the contract, not a setting.
 */
export const MAX_BREW_STEP_CAP = 12;

const positive = z.int().min(1).max(1_000_000_000);

/** The JSON of COACH_CONFIG, snake_case as infra writes it. Unknown keys are refused. */
export const CoachConfigJsonSchema = z.strictObject({
  region: z.literal(APPROVED_COACH_REGION),
  model_id: z.string().regex(APPROVED_COACH_MODEL),
  max_output_tokens: z.int().min(1).max(MAX_OUTPUT_TOKENS_LIMIT),
  /** The worst-case input of one request (about 1,500 tokens). */
  input_token_bound: z.int().min(1).max(10_000),
  /** Token units = input + weight x output (5, the price ratio). */
  output_weight: z.int().min(1).max(100),
  allowance_paid_credits: CoachCreditsAllowanceSchema,
  allowance_trial_credits: CoachCreditsAllowanceSchema,
  window_credits: positive,
  window_seconds: z.int().min(1).max(3600),
  day_credits: positive,
  spacing_seconds: z.int().min(1).max(3600),
  global_cap_usd_cents: positive,
  warn_percent: z.int().min(1).max(100),
  input_nano_usd_per_token: positive,
  output_nano_usd_per_token: positive,
  /** The API's timeout; the one-in-flight lock expires after it. */
  api_timeout_ms: z.int().min(2000).max(HTTP_API_TIMEOUT_LIMIT_MS),
  /** The model call's deadline, below the API's. */
  model_timeout_ms: z.int().min(1000).max(HTTP_API_TIMEOUT_LIMIT_MS),
  brake_failures: z.int().min(1).max(1000),
  brake_window_seconds: z.int().min(1).max(3600),
  brake_seconds: z.int().min(1).max(86_400),
  /** The brew route's own short window, in credits, and its length. */
  brew_window_credits: positive,
  brew_window_seconds: z.int().min(1).max(3600),
  /** The brew route's own day limit, in credits. */
  brew_day_credits: positive,
  /** The most coach steps of one brew session. */
  brew_step_cap: z.int().min(1).max(MAX_BREW_STEP_CAP),
  /** How long a brew session id is known after its first step. */
  brew_session_seconds: z.int().min(60).max(86_400),
});
export type CoachConfigJson = z.infer<typeof CoachConfigJsonSchema>;

export interface CoachConfig {
  readonly region: string;
  readonly modelId: string;
  readonly maxOutputTokens: number;
  readonly inputTokenBound: number;
  readonly outputWeight: number;
  readonly allowancePaidCredits: number;
  readonly allowanceTrialCredits: number;
  readonly windowCredits: number;
  readonly windowMs: number;
  readonly dayCredits: number;
  readonly spacingMs: number;
  readonly globalCapNano: number;
  readonly warnPercent: number;
  readonly inputNanoPerToken: number;
  readonly outputNanoPerToken: number;
  readonly apiTimeoutMs: number;
  readonly modelTimeoutMs: number;
  readonly brakeFailures: number;
  readonly brakeWindowMs: number;
  readonly brakeMs: number;
  /** The brew route's own window and day limits (its windows are counted apart from the other routes'). */
  readonly brewWindowCredits: number;
  readonly brewWindowMs: number;
  readonly brewDayCredits: number;
  /** The most coach steps of one brew session; the next request is refused with brew_cap_reached. */
  readonly brewStepCap: number;
  /** How long a brew session is known after it started. */
  readonly brewSessionMs: number;
}

export class CoachConfigError extends Error {
  public override readonly name = 'CoachConfigError';
}

/** Throws unless the region and model are exactly the approved ones (CLAUDE.md invariant 6). */
export function assertApprovedModel(region: string, modelId: string): void {
  if (region !== APPROVED_COACH_REGION) throw new CoachConfigError('the coach model region is not the approved one');
  if (!APPROVED_COACH_MODEL.test(modelId)) throw new CoachConfigError('the coach model is not the approved EU inference profile');
}

/** The configuration from its JSON value, or a CoachConfigError. */
export function coachConfigOf(json: unknown): CoachConfig {
  const parsed = CoachConfigJsonSchema.safeParse(json);
  if (!parsed.success) throw new CoachConfigError('the coach configuration is not valid');
  const c = parsed.data;
  assertApprovedModel(c.region, c.model_id);
  if (c.model_timeout_ms + MODEL_DEADLINE_MARGIN_MS > c.api_timeout_ms) throw new CoachConfigError('the model deadline is not below the API timeout');
  const config: CoachConfig = {
    region: c.region,
    modelId: c.model_id,
    maxOutputTokens: c.max_output_tokens,
    inputTokenBound: c.input_token_bound,
    outputWeight: c.output_weight,
    allowancePaidCredits: c.allowance_paid_credits,
    allowanceTrialCredits: c.allowance_trial_credits,
    windowCredits: c.window_credits,
    windowMs: c.window_seconds * 1000,
    dayCredits: c.day_credits,
    spacingMs: c.spacing_seconds * 1000,
    globalCapNano: c.global_cap_usd_cents * NANO_USD_PER_CENT,
    warnPercent: c.warn_percent,
    inputNanoPerToken: c.input_nano_usd_per_token,
    outputNanoPerToken: c.output_nano_usd_per_token,
    apiTimeoutMs: c.api_timeout_ms,
    modelTimeoutMs: c.model_timeout_ms,
    brakeFailures: c.brake_failures,
    brakeWindowMs: c.brake_window_seconds * 1000,
    brakeMs: c.brake_seconds * 1000,
    brewWindowCredits: c.brew_window_credits,
    brewWindowMs: c.brew_window_seconds * 1000,
    brewDayCredits: c.brew_day_credits,
    brewStepCap: c.brew_step_cap,
    brewSessionMs: c.brew_session_seconds * 1000,
  };
  // The dearest worst case of one request (with memory) must fit a month allowance at all, and its cost the global cap.
  const dearest = worstCaseOf(config, true);
  if (dearest.units > Math.min(config.allowancePaidCredits, config.allowanceTrialCredits) * UNITS_PER_CREDIT) {
    throw new CoachConfigError('the worst case of one request does not fit the allowance');
  }
  if (dearest.nano > config.globalCapNano) throw new CoachConfigError('the worst case of one request does not fit the global cap');
  return config;
}

/** The variable that holds the JSON (set per stage by infra, M15-T8). */
export const COACH_CONFIG_ENV = 'COACH_CONFIG';

/** The configuration from the environment, or undefined (the coach is off) when it is missing or not valid. Never logs the value. */
export function coachConfigFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): CoachConfig | undefined {
  const raw = env[COACH_CONFIG_ENV];
  if (raw === undefined || raw === '') return undefined;
  try {
    return coachConfigOf(JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

// ---- the arithmetic of credits and money, in whole numbers ----

/** Token units of a call: input + weight x output (addendum section 1). */
export function unitsOf(config: Pick<CoachConfig, 'outputWeight'>, inputTokens: number, outputTokens: number): number {
  return inputTokens + config.outputWeight * outputTokens;
}

/** The units reserved before a call: the input bound plus weight x the output cap (about 4 credits). */
export function worstCaseUnits(config: Pick<CoachConfig, 'outputWeight' | 'inputTokenBound' | 'maxOutputTokens'>): number {
  return unitsOf(config, config.inputTokenBound, config.maxOutputTokens);
}

/** The cost of a call in nano-USD at the stage's prices. */
export function nanoOf(config: Pick<CoachConfig, 'inputNanoPerToken' | 'outputNanoPerToken'>, inputTokens: number, outputTokens: number): number {
  return inputTokens * config.inputNanoPerToken + outputTokens * config.outputNanoPerToken;
}

/** The cost reserved on the global counter before a call. */
export function worstCaseNano(config: Pick<CoachConfig, 'inputNanoPerToken' | 'outputNanoPerToken' | 'inputTokenBound' | 'maxOutputTokens'>): number {
  return nanoOf(config, config.inputTokenBound, config.maxOutputTokens);
}

/** What one request reserves before its call: token units on the account, nano-USD on the global spend. */
export interface WorstCase {
  readonly units: number;
  readonly nano: number;
}

/** The worst case of one request; `memory`: a brew question with the sealed memory, which may have the larger input. */
export function worstCaseOf(config: Pick<CoachConfig, 'outputWeight' | 'inputTokenBound' | 'maxOutputTokens' | 'inputNanoPerToken' | 'outputNanoPerToken'>, memory = false): WorstCase {
  const bounded = memory ? { ...config, inputTokenBound: Math.max(config.inputTokenBound, MEMORY_INPUT_TOKEN_BOUND) } : config;
  return { units: worstCaseUnits(bounded), nano: worstCaseNano(bounded) };
}

/** Whole credits, rounded down (what the app shows). */
export function wholeCredits(units: number): number {
  return Math.max(0, Math.floor(units / UNITS_PER_CREDIT));
}
