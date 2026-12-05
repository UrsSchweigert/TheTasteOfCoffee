// Inputs and outputs of the plausibility judge (ADR 0035 point 4, M3-T4). Plain
// data, no I/O types: the rebuild core maps stored items to these.
import type { ReasonId } from '../../generated/aggregation.ts';
import type { ScoreUnits } from '../score.ts';

/** One brew as the rules see it. */
export interface PlausibilityBrew {
  readonly userId: string;
  readonly brewId: string;
  readonly shelfEntryId: string;
  /** `brewed_at` as epoch milliseconds (an instant; its UTC day is what the rules use). */
  readonly brewedAtMs: number;
  /** `dose_dg`, decigrams, when the brew has one. */
  readonly doseDg?: number | undefined;
  /** The rating's eight scores converted to quarter beans (score.ts), so brews of different scales compare. Absent means the brew is unrated. */
  readonly scores?: ScoreUnits | undefined;
}

/** The shelf entry a brew belongs to (looked up by user and id). */
export interface PlausibilityShelfEntry {
  readonly userId: string;
  readonly shelfEntryId: string;
  readonly beanId: string;
  /** `YYYY-MM-DD`, when known. Without it rule 4 does not judge. */
  readonly roastDate?: string | undefined;
  /** The bag size in grams, when known. Without it rule 6 does not judge. */
  readonly bagGrams?: number | undefined;
}

export type Verdict = 'counted' | ReasonId;

export interface BrewVerdict {
  readonly userId: string;
  readonly brewId: string;
  readonly verdict: Verdict;
}

export interface JudgeResult {
  /** One verdict per judged brew, sorted by user id then brew id. */
  readonly verdicts: readonly BrewVerdict[];
  /** Brews of consenting users whose shelf entry is missing: left out of every rule and every number, counted only (no ids). Not a contract reason. */
  readonly orphanBrews: number;
}

/** The input is not what a scan of a consistent table gives (a duplicate brew or shelf entry). The run must fail. */
export class PlausibilityInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlausibilityInputError';
  }
}
