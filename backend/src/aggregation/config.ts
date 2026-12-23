// Every threshold of the nightly rebuild (ADR 0035, M3-T3), in one place. The
// owner tunes the starting values from the per-reason counts in the logs
// (M3-T15); changing one is a code change here and a deploy, not a new ADR.
// Nothing else under src/aggregation/ may write these numbers (a test greps for it).

import { SCORE_SCALES } from '../generated/vocabulary-facts.ts';

/** `L = lcm(1..10)`. A cup in a group of n counted cups weighs `L / n`; a group weighs exactly L (one vote). */
export const WEIGHT_DENOMINATOR = 2520;

/** At most this many cups of one bean per user per UTC day count (owner decision, 2026-11-26). Also the largest group size n. */
export const DAILY_CAP = 10;

/** Distinct raters an aggregate needs before any endpoint returns it (CLAUDE.md invariant 4, ADR 0111, which supersedes the number of ADR 0079). */
export const MIN_RATERS = 5;

/** Rule 3: a brew more than this long after the run time is in the future (clock skew). */
export const FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Rule 5: more than `BURST_COUNT` brews of one user within any window of this length is a burst. */
export const BURST_WINDOW_MS = 60 * 1000;
/** Rule 5: the earliest this many brews of a window count. */
export const BURST_COUNT = 5;

/** Rule 6: the running dose of a shelf entry may not exceed bag size x this percentage / 100 (1.10, kept as an integer so no float is involved). */
export const BAG_DOSE_MARGIN_PERCENT = 110;

/**
 * Rule 6 unit facts, not tunable thresholds: doses are decigrams (the contract's `DoseDg`, so
 * this follows the contract), bag sizes are grams (x this), and the margin is a percentage (/ this).
 */
export const DECIGRAMS_PER_GRAM = 10;
export const PERCENT_DENOMINATOR = 100;

/** Rule 7: a user needs at least this many rated brews to be judged for straight-lining. */
export const STRAIGHT_LINING_MIN_BREWS = 10;

/**
 * The latest published vocabulary version: every score is converted to its scale
 * (contracts/README.md, "Converting scores between versions"). The scale numbers
 * come from contracts/ through the generated file; none is typed here.
 */
export const LATEST_SCORE_VERSION = Math.max(...Object.keys(SCORE_SCALES).map(Number));

const latestScale = SCORE_SCALES[LATEST_SCORE_VERSION];
if (latestScale === undefined) throw new Error('no published score scale');
/** The scale every stored sum, mean and spread is on (beans, ADR 0057). */
export const LATEST_SCORE_SCALE = latestScale;

/** Unit fact, not a threshold: converted scores are integer quarter beans, this many per bean of the latest scale (contracts/README.md, `score_units_per_bean`). */
export const SCORE_UNITS_PER_BEAN = 4;

/** The range of a converted score in units: 1 to 5 beans, so 4 to 20 quarter beans. Derived, not typed. */
export const MIN_SCORE_UNITS = LATEST_SCORE_SCALE.minimum * SCORE_UNITS_PER_BEAN;
export const MAX_SCORE_UNITS = LATEST_SCORE_SCALE.maximum * SCORE_UNITS_PER_BEAN;

/** Age limit of a stamped aggregate (ADR 0035 point 7a): older than this many days is "not available". */
export const MAX_AGE_DAYS = 3;

/** An unchanged aggregate item is rewritten to refresh its stamp once it is this many days behind the run day (ADR 0035 point 8). */
export const REFRESH_AFTER_DAYS = 2;

/** Largest weighted sum one cup adds to a criterion: 20 quarter beans x L = 50,400. */
export const MAX_SUM_PER_CUP = MAX_SCORE_UNITS * WEIGHT_DENOMINATOR;

/** Largest weighted sum of squares one cup adds to a criterion: 400 x L = 1,008,000. */
export const MAX_SUM_OF_SQUARES_PER_CUP = MAX_SCORE_UNITS * MAX_SCORE_UNITS * WEIGHT_DENOMINATOR;

/**
 * Counted cups after which the sum of squares could pass 2^53 - 1: about 8.9e9
 * (ADR 0035 point 3). The assertion in arithmetic.ts is what actually guards
 * a run; this is the figure the tests and the logs compare against.
 */
export const MAX_EXACT_CUPS = Math.floor(Number.MAX_SAFE_INTEGER / MAX_SUM_OF_SQUARES_PER_CUP);

/** The top group is the cups at or above the cut score that weigh at least this percentage of the method's weight (ADR 0047 point 2). */
export const TOP_QUARTER_PERCENT = 25;

/** A top group that weighs more than this percentage of the method's weight is a tie that swallowed the quarter: no top item (ADR 0047 point 3). */
export const TOP_MAX_SHARE_PERCENT = 50;

/** Quality floor: the top item is written only for a method item with at least this many distinct raters (ADR 0047 point 5). Not a privacy rule. */
export const TOP_MIN_METHOD_RATERS = 20;
