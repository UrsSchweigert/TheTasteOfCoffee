// The model of the AI coach, in one place for infra (ADR 0078 and its addendum of 2026-12-19). To switch the coach
// to another known model, change `ACTIVE_COACH_MODEL` here and the same name in `backend/src/coach/model-setting.ts`
// (a test pins the two files equal), then deploy. Everything else follows: the model in COACH_CONFIG, the price, the
// coach role's `bedrock:InvokeModel` ARNs and the guards. The permissions boundary file lists the ARNs of every
// known model, so a switch needs no second guardrail run.
//
// Only EU inference profiles are ever listed (CLAUDE.md invariant 6); the global profile is never named. The capture
// analysis (ADR 0088) has its own model setting in analysis.ts and is not touched by this one.

export interface CoachModelSetting {
  /** The EU inference profile id the function calls. */
  readonly profileId: string;
  /** The foundation model behind the profile (the model ARN IAM checks in each destination region). */
  readonly foundationModelId: string;
  /** The regions the EU profile routes to from eu-central-1. */
  readonly destinationRegions: readonly string[];
  /** Bedrock list price in nano-USD per token (1 USD per 1M tokens = 1,000 nano-USD). */
  readonly inputNanoUsdPerToken: number;
  readonly outputNanoUsdPerToken: number;
}

/** Frankfurt, Stockholm, Milan, Spain, Ireland, Paris. */
const EU_PROFILE_REGIONS = ['eu-central-1', 'eu-north-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-3'] as const;

export const COACH_MODELS = {
  /** Claude Haiku 4.5: 1.10 USD in and 5.50 USD out per 1M tokens. Active since 2026-12-19 (owner decision). */
  'haiku-4-5': {
    profileId: 'eu.anthropic.claude-haiku-4-5-20251001-v1:0',
    foundationModelId: 'anthropic.claude-haiku-4-5-20251001-v1:0',
    destinationRegions: EU_PROFILE_REGIONS,
    inputNanoUsdPerToken: 1100,
    outputNanoUsdPerToken: 5500,
  },
  /** Claude Haiku 5.5: 0.11 USD in and 0.55 USD out per 1M tokens. Not available to the account yet (403, 2026-12-19). */
  'haiku-5-5': {
    profileId: 'eu.anthropic.claude-haiku-5-5',
    foundationModelId: 'anthropic.claude-haiku-5-5',
    destinationRegions: EU_PROFILE_REGIONS,
    inputNanoUsdPerToken: 110,
    outputNanoUsdPerToken: 550,
  },
} as const satisfies Record<string, CoachModelSetting>;

export type CoachModelName = keyof typeof COACH_MODELS;

/** The one place to edit to switch the coach's model. */
export const ACTIVE_COACH_MODEL: CoachModelName = 'haiku-4-5';

export const COACH_MODEL: CoachModelSetting = COACH_MODELS[ACTIVE_COACH_MODEL];
