// The model of the AI coach, in one place for the backend (ADR 0078 and its addendum of 2026-12-19). It mirrors
// `infra/src/coach-model.ts`, which sets the model in COACH_CONFIG; a test in infra/ pins the two files equal.
// To switch to another known model, change `ACTIVE_COACH_MODEL` here and there. The backend only needs the
// profile id (to refuse any other model); the price and the regions come from COACH_CONFIG and the role.
//
// Only EU inference profiles are listed (CLAUDE.md invariant 6); the global profile is never named.

export const COACH_MODEL_PROFILE_IDS = {
  'haiku-4-5': 'eu.anthropic.claude-haiku-4-5-20251001-v1:0',
  'haiku-5-5': 'eu.anthropic.claude-haiku-5-5',
} as const;

export type CoachModelName = keyof typeof COACH_MODEL_PROFILE_IDS;

/** The one place to edit to switch the coach's model. */
export const ACTIVE_COACH_MODEL: CoachModelName = 'haiku-4-5';

export const ACTIVE_COACH_PROFILE_ID: string = COACH_MODEL_PROFILE_IDS[ACTIVE_COACH_MODEL];
