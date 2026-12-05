// The one conversion of a score between vocabulary versions (contracts/README.md,
// "Converting scores between versions"; ADR 0057; M2-T133), pure:
//
//   converted = max(newer minimum, score x newer maximum / older maximum)
//
// The newer scale is always the latest published version's. The result is an
// integer number of quarter beans (SCORE_UNITS_PER_BEAN), never rounded to a
// half step. Both scales come from the generated facts of each version's
// criteria.json. A stored score is never rewritten: this is for averaging and
// comparing only. A score off its version's grid or range, or a version that is
// not published, fails the run (RebuildInputError).
import { ScoresSchema } from '../generated/contract.ts';
import type { Scores } from '../generated/contract.ts';
import { SCORE_SCALES } from '../generated/vocabulary-facts.ts';
import { LATEST_SCORE_VERSION, SCORE_UNITS_PER_BEAN } from './config.ts';
import { RebuildInputError } from './rebuild/types.ts';

/** The eight scores of one rating in integer quarter beans. */
export type ScoreUnits = Readonly<Record<keyof Scores, number>>;

const CRITERIA = ScoresSchema.keyof().options;

function scaleOf(version: number): (typeof SCORE_SCALES)[number] {
  const scale = Object.hasOwn(SCORE_SCALES, version) ? SCORE_SCALES[version] : undefined;
  if (scale === undefined) throw new RebuildInputError('a rating names a vocabulary version without a score scale');
  return scale;
}

/** One score of `version` in integer quarter beans of the latest scale. */
export function toScoreUnits(score: number, version: number): number {
  const from = scaleOf(version);
  const latest = scaleOf(LATEST_SCORE_VERSION);
  // `%` is exact here: every step of a published scale is a power of two.
  if (!(score >= from.minimum && score <= from.maximum && score % from.multipleOf === 0)) {
    throw new RebuildInputError('a score is off the grid or range of its vocabulary version');
  }
  // Multiplied before the one division, so a whole result is exact.
  const units = (score * latest.maximum * SCORE_UNITS_PER_BEAN) / from.maximum;
  if (!Number.isInteger(units)) throw new RebuildInputError('a converted score is not a whole number of units');
  return Math.max(latest.minimum * SCORE_UNITS_PER_BEAN, units);
}

/** The eight scores of a rating, converted by the brew's own `vocabulary_version`. */
export function scoreUnitsOf(scores: Scores, version: number): ScoreUnits {
  return Object.fromEntries(CRITERIA.map((criterion) => [criterion, toScoreUnits(scores[criterion], version)])) as Record<keyof Scores, number>;
}
