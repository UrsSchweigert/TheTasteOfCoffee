// The fixed tutorial content and rules the server reads (ADR 0092 points 1 and 4; M10-T13).
// Everything here is loaded from contracts/ and nothing is copied: the step list and the safety flag of every
// step come from reference/tutorials.v1.json, the seed texts from reference/tutorial-texts.v1.json, the limits
// and word lists from reference/tutorial-rules.v1.json (through the shared checker contracts/lib/tutorial-check.mjs,
// the same code the lint and the admin page run) and the typical ranges from reference/recipes.v1.json.
// The operator can change none of it: the store has no way to add a method or a step.
import { checkStepTexts, checkTutorialText, compileRules, reasonIds } from '../../../contracts/lib/tutorial-check.mjs';
import recipes from '../../../contracts/reference/recipes.v1.json' with { type: 'json' };
import rules from '../../../contracts/reference/tutorial-rules.v1.json' with { type: 'json' };
import texts from '../../../contracts/reference/tutorial-texts.v1.json' with { type: 'json' };
import tutorials from '../../../contracts/reference/tutorials.v1.json' with { type: 'json' };
import { TutorialMethodIdSchema } from '../generated/admin.ts';
import type { TutorialMethodId, TutorialTextReason } from '../generated/admin.ts';

/** The version of the step list file (`contract_version` of GET /tutorials). */
export const TUTORIAL_CONTRACT_VERSION: number = tutorials.version;

export interface SeedStep {
  readonly stepId: string;
  /** From the reference file; never from a request. */
  readonly safety: boolean;
  readonly textEn: string;
  readonly textDe: string;
}

const compiled = compileRules(rules);
const typicalRanges: Readonly<Record<string, unknown>> = recipes.typical_ranges;
const stepLists: Readonly<Record<string, readonly { readonly id: string; readonly safety: boolean }[]>> = tutorials.tutorials;
const seedEn: Readonly<Record<string, string>> = texts.en;
const seedDe: Readonly<Record<string, string>> = texts.de;

/** The methods that have a tutorial, in the order of the vocabulary's list in the admin contract. */
export const TUTORIAL_METHODS: readonly TutorialMethodId[] = TutorialMethodIdSchema.options;

/** The seed of a method: its steps in order, with the safety flag and the shipped texts. Empty for an unknown method. */
export function seedOf(method: string): readonly SeedStep[] {
  const steps = Object.hasOwn(stepLists, method) ? stepLists[method] : undefined;
  return (steps ?? []).map((step) => ({
    stepId: step.id,
    safety: step.safety,
    textEn: seedEn[`${method}.${step.id}`] ?? '',
    textDe: seedDe[`${method}.${step.id}`] ?? '',
  }));
}

/** The reason ids of each language and of the pair for the two texts of one step; all three empty means the texts pass. */
export interface TextRefusal {
  readonly en: readonly TutorialTextReason[];
  readonly de: readonly TutorialTextReason[];
  readonly pair: readonly TutorialTextReason[];
}

const known = (list: readonly string[]): TutorialTextReason[] => list.filter((id): id is TutorialTextReason => (rules.reasons as readonly string[]).includes(id));

/**
 * Checks both texts of a step with the shared checker. The text is counted in code points by the checker, never by
 * a length in UTF-16 units. `safety` is the step's flag from the reference file. Nothing is changed or cleaned.
 */
export function checkStep(method: string, safety: boolean, textEn: string, textDe: string): TextRefusal {
  const result = checkStepTexts({ en: textEn, de: textDe }, { method, safety }, compiled, Object.hasOwn(typicalRanges, method) ? typicalRanges[method] : undefined);
  return { en: known(reasonIds(result.en, compiled)), de: known(reasonIds(result.de, compiled)), pair: known(reasonIds(result.pair, compiled)) };
}

/** The reason ids of one text in one language (the shared fixture file is made of such cases). */
export function checkText(text: string, lang: 'en' | 'de', method: string, safety: boolean): TutorialTextReason[] {
  return known(reasonIds(checkTutorialText(text, { lang, method, safety }, compiled, Object.hasOwn(typicalRanges, method) ? typicalRanges[method] : undefined), compiled));
}

export const isRefused = (refusal: TextRefusal): boolean => refusal.en.length + refusal.de.length + refusal.pair.length > 0;
