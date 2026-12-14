// What the Tutorials view works out from the server's answer: the state shown (draft over published over seed),
// the differences a publish would make, and why a publish would be refused (checked live; the server decides,
// and its refusal is a bare 409). Pure functions, no DOM.
import type { TutorialMethod, TutorialStep } from '../api.ts';
import { checkStep } from './rules.ts';
import type { StepProblems } from './rules.ts';

export interface Shown {
  readonly heroPhotoId: string | undefined;
  readonly steps: readonly TutorialStep[];
}

/** The state a draft starts from and a publish is compared with: the published state, or the seed. */
export function baselineOf(method: TutorialMethod): Shown {
  if (method.published !== undefined) return { heroPhotoId: method.published.hero_photo_id, steps: method.published.steps };
  return { heroPhotoId: undefined, steps: method.seed.map((s) => ({ step_id: s.step_id, text_en: s.text_en, text_de: s.text_de })) };
}

/** The state shown: the draft over the published state over the seed. */
export function shownOf(method: TutorialMethod): Shown {
  return method.draft === undefined ? baselineOf(method) : { heroPhotoId: method.draft.hero_photo_id, steps: method.draft.steps };
}

/** The published revision the page saw (0 when the method was never published). */
export const revisionOf = (method: TutorialMethod): number => method.published?.revision ?? 0;

export interface Difference {
  readonly steps: number;
  readonly texts: number;
  readonly photos: number;
  readonly hero: number;
}

/** What differs between two states, counted like the server's dry run does. */
export function differenceOf(from: Shown, to: Shown): Difference {
  let steps = 0;
  let texts = 0;
  let photos = 0;
  for (const [index, step] of to.steps.entries()) {
    const before = from.steps[index];
    const en = before?.text_en !== step.text_en;
    const de = before?.text_de !== step.text_de;
    const photo = before?.photo_id !== step.photo_id;
    if (en || de || photo) steps += 1;
    texts += Number(en) + Number(de);
    photos += Number(photo);
  }
  return { steps, texts, photos, hero: Number(from.heroPhotoId !== to.heroPhotoId) };
}

/** Why a publish would be refused. Each id has a plain sentence in strings.ts. */
export type PublishProblem =
  | { readonly kind: 'no_draft' }
  | { readonly kind: 'no_change' }
  | { readonly kind: 'stale' }
  | { readonly kind: 'text_refused'; readonly stepId: string; readonly problems: StepProblems }
  | { readonly kind: 'one_language_seed'; readonly stepId: string; readonly seedLanguage: 'en' | 'de' };

/** The rule of ADR 0092 point 4: a step may keep the shipped text in one language only if the other keeps it too. */
export function seedInOneLanguage(seedEn: string, seedDe: string, textEn: string, textDe: string): 'en' | 'de' | undefined {
  const en = textEn === seedEn;
  const de = textDe === seedDe;
  if (en === de) return undefined;
  return en ? 'en' : 'de';
}

/**
 * Every reason the server would refuse to publish the saved draft of this method, from what the page can see:
 * no draft, nothing different from the published state (or the seed), a draft on an older revision, a text the
 * shared checker refuses, and a step with the shipped text in one language only. Empty means it can be tried.
 */
export function publishProblems(method: TutorialMethod): readonly PublishProblem[] {
  const { draft } = method;
  if (draft === undefined) return [{ kind: 'no_draft' }];
  const out: PublishProblem[] = [];
  if (draft.base_revision !== revisionOf(method)) out.push({ kind: 'stale' });
  for (const [index, step] of draft.steps.entries()) {
    const seed = method.seed[index];
    if (seed === undefined) continue;
    const problems = checkStep(method.method_id, seed.safety, step.text_en, step.text_de);
    if (problems.en.length + problems.de.length + problems.pair.length > 0) out.push({ kind: 'text_refused', stepId: step.step_id, problems });
    const one = seedInOneLanguage(seed.text_en, seed.text_de, step.text_en, step.text_de);
    if (one !== undefined) out.push({ kind: 'one_language_seed', stepId: step.step_id, seedLanguage: one });
  }
  const d = differenceOf(baselineOf(method), { heroPhotoId: draft.hero_photo_id, steps: draft.steps });
  if (d.steps + d.hero === 0) out.push({ kind: 'no_change' });
  return out;
}
