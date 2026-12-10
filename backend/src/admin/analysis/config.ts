// The stage configuration of the capture analysis (M11-T6; ADR 0088 points 9 and 13,
// ADR 0078 for the EU rule). Nothing here is a secret: there is no key, the model is
// reached with the function's IAM role only. The model id, its region and its prices
// come from the stage's settings (M11-T14 wires them); the checks below refuse a
// configuration that would send a photo out of the EU (CLAUDE.md invariant 6).
import { RuleVersionSchema } from '../../generated/admin.ts';

/** Money is counted in micro-eurocent (1 eurocent = 1,000,000), so a price per token is a whole number. */
export const MICRO_PER_CENT = 1_000_000;

export interface AnalysisConfig {
  /** The Bedrock region of the call; an `eu-` region (the data stays in eu-central-1, the call may go to another EU region through the profile). */
  readonly region: string;
  /** A model id or an EU inference profile id (`eu.` prefix). Never a global or another geography's profile. */
  readonly modelId: string;
  /** The short label that goes on audit records and proposals as `version` (the contract's pattern `^[a-z0-9._-]{1,32}$`). */
  readonly versionLabel: string;
  /** The month's hard cap in micro-eurocent (15 EUR = 1,500,000,000). */
  readonly monthlyCapMicro: number;
  /** The share of the cap (percent) at which the warning line is logged. */
  readonly warnPercent: number;
  /** Photos one run takes at most, whole bags only (ADR 0088 point 9: 100). */
  readonly photoCap: number;
  /** Model calls per bag at most: the first reading and the re-reads after a person's photo was removed. */
  readonly maxTurnsPerBag: number;
  /** The deadline of one model call. */
  readonly callDeadlineMs: number;
  /** Prices, micro-eurocent per token. */
  readonly inputMicroPerToken: number;
  readonly outputMicroPerToken: number;
  /** Bounds that make the reserved worst case: input tokens per photo and for the fixed instruction, output tokens at most. */
  readonly worstInputTokensPerPhoto: number;
  readonly instructionTokens: number;
  readonly maxOutputTokens: number;
  /** A typical photo and answer, for the low end of the dry run's estimate. */
  readonly typicalInputTokensPerPhoto: number;
  readonly typicalOutputTokens: number;
}

export class AnalysisConfigError extends Error {
  public override readonly name = 'AnalysisConfigError';
}

/** Geography prefixes of Bedrock inference profile ids that are not the EU one. `global.` is the one that must never be used. */
const NON_EU_PROFILE = /^(global|us|us-gov|apac|ap|jp|au|ca|sa|me|af|il)\./;
const EU_PROFILE = /^eu\.[a-z0-9][a-z0-9.:-]{2,150}$/;
/** A plain model id is a Claude model of the provider itself; any other first segment is a profile of some geography and is refused unless it is `eu.`. */
const PLAIN_MODEL_ID = /^anthropic\.[a-z0-9][a-z0-9.:-]{2,150}$/;
/** The one region the client is pinned to; calls reach other EU regions only through the `eu.` profile (ADR 0078). */
export const MODEL_REGION = 'eu-central-1';

/**
 * Throws unless the call stays in the EU: exactly eu-central-1 (not London or Zurich) and either an EU inference profile
 * (`eu.` prefix) or a plain model id (called in the region itself). A global or another
 * geography's profile, an ARN, or an empty value is refused.
 */
export function assertEuModel(region: string, modelId: string): void {
  if (region !== MODEL_REGION) throw new AnalysisConfigError('the model region is not eu-central-1');
  if (NON_EU_PROFILE.test(modelId)) throw new AnalysisConfigError('the model id is not an EU inference profile');
  if (!EU_PROFILE.test(modelId) && !PLAIN_MODEL_ID.test(modelId)) throw new AnalysisConfigError('the model id is not valid');
}

function positive(value: number, what: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new AnalysisConfigError(`${what} must be a positive whole number`);
}

/** The checks of a whole configuration; returns it unchanged. */
export function checkedConfig(config: AnalysisConfig): AnalysisConfig {
  assertEuModel(config.region, config.modelId);
  if (!RuleVersionSchema.safeParse(config.versionLabel).success || config.versionLabel === 'none') throw new AnalysisConfigError('the version label is not valid');
  positive(config.monthlyCapMicro, 'the monthly cap');
  positive(config.photoCap, 'the photo cap');
  positive(config.maxTurnsPerBag, 'the turn cap');
  positive(config.callDeadlineMs, 'the call deadline');
  positive(config.inputMicroPerToken, 'the input price');
  positive(config.outputMicroPerToken, 'the output price');
  positive(config.worstInputTokensPerPhoto, 'the worst input per photo');
  positive(config.instructionTokens, 'the instruction size');
  positive(config.maxOutputTokens, 'the output cap');
  positive(config.typicalInputTokensPerPhoto, 'the typical input per photo');
  positive(config.typicalOutputTokens, 'the typical output');
  if (!Number.isInteger(config.warnPercent) || config.warnPercent < 1 || config.warnPercent > 100) throw new AnalysisConfigError('the warning percent is not valid');
  if (config.photoCap > 1000) throw new AnalysisConfigError('the photo cap is above the contract');
  return config;
}

/** The worst case, in micro-eurocent, of one model call that reads `photos` photos. */
export function worstCaseMicro(config: AnalysisConfig, photos: number): number {
  return (photos * config.worstInputTokensPerPhoto + config.instructionTokens) * config.inputMicroPerToken + config.maxOutputTokens * config.outputMicroPerToken;
}

/** The typical cost, in micro-eurocent, of one call that reads `photos` photos. */
export function typicalMicro(config: AnalysisConfig, photos: number): number {
  return (photos * config.typicalInputTokensPerPhoto + config.instructionTokens) * config.inputMicroPerToken + config.typicalOutputTokens * config.outputMicroPerToken;
}

/** The real cost of a call from the token counts the model returned. */
export function actualMicro(config: AnalysisConfig, inputTokens: number, outputTokens: number): number {
  return inputTokens * config.inputMicroPerToken + outputTokens * config.outputMicroPerToken;
}

/** Eurocent, rounded up, for the contract's `Cost`. */
export function centsUp(micro: number): number {
  return Math.ceil(micro / MICRO_PER_CENT);
}

/** The UTC month a time falls in, `yyyy-mm`. */
export function monthOf(at: Date): string {
  return at.toISOString().slice(0, 7);
}
