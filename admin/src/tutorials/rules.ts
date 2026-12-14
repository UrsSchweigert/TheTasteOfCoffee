// The page's use of the shared tutorial checker (ADR 0092 point 4): the same code and the same rules file the
// lint and the server run (contracts/lib/tutorial-check.mjs, contracts/reference/tutorial-rules.v1.json), with the
// typical ranges of contracts/reference/recipes.v1.json. Nothing about a limit, a word or a number is written here.
import { checkStepTexts, compileRules } from '../../../contracts/lib/tutorial-check.mjs';
import recipes from '../../../contracts/reference/recipes.v1.json' with { type: 'json' };
import rules from '../../../contracts/reference/tutorial-rules.v1.json' with { type: 'json' };

const compiled = compileRules(rules);
const typicalRanges: Readonly<Record<string, unknown>> = recipes.typical_ranges;

/** The limit of one text, in Unicode code points (the rules file). */
export const MAX_LENGTH: number = rules.max_length;
/** Every reason id the checker can return, in the order of the rules file. */
export const REASON_IDS: readonly string[] = rules.reasons;

/** The length the checker counts: code points, not UTF-16 units. */
export const lengthOf = (text: string): number => [...text].length;

export interface StepProblems {
  readonly en: readonly string[];
  readonly de: readonly string[];
  readonly pair: readonly string[];
}

/** The reason ids of the two texts of one step, by the shared checker. Empty lists mean the texts pass. */
export function checkStep(method: string, safety: boolean, textEn: string, textDe: string): StepProblems {
  const typical = Object.hasOwn(typicalRanges, method) ? typicalRanges[method] : undefined;
  const result = checkStepTexts({ en: textEn, de: textDe }, { method, safety }, compiled, typical);
  const ids = (list: readonly { readonly reason: string }[]): string[] => REASON_IDS.filter((id) => list.some((p) => p.reason === id));
  return { en: ids(result.en), de: ids(result.de), pair: ids(result.pair) };
}
