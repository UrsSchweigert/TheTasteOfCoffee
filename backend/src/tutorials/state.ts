// The shapes of a method's tutorial as the store keeps and returns it, and the pure comparisons the routes and the
// publish use (ADR 0092 points 2, 3 and 6). No access to the table or the bucket here.
import type { SeedStep } from './reference.ts';

export interface TutorialStepState {
  readonly stepId: string;
  readonly textEn: string;
  readonly textDe: string;
  readonly photoId?: string;
}

/** What the app gets: the state of one method at its last publish. */
export interface PublishedTutorial {
  /** The global revision the method was published at. */
  readonly revision: number;
  readonly publishedAt: string;
  readonly heroPhotoId?: string;
  readonly steps: readonly TutorialStepState[];
}

/** The operator's working copy, with the published revision (0: never published) it was started from. */
export interface DraftTutorial {
  readonly baseRevision: number;
  /** Counts the writes to the draft; a publish is confirmed against the version the dry run saw. */
  readonly version: number;
  readonly heroPhotoId?: string;
  readonly steps: readonly TutorialStepState[];
}

export interface MethodTutorial {
  readonly methodId: string;
  readonly seed: readonly SeedStep[];
  readonly published?: PublishedTutorial;
  readonly draft?: DraftTutorial;
}

/** The steps of the shipped seed as a state (no photos). */
export const seedSteps = (seed: readonly SeedStep[]): TutorialStepState[] => seed.map((step) => ({ stepId: step.stepId, textEn: step.textEn, textDe: step.textDe }));

/** The state a draft starts from, and the state a publish is compared with: the published state, or the seed when never published. */
export function baselineOf(method: MethodTutorial): { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] } {
  if (method.published !== undefined) return { ...(method.published.heroPhotoId === undefined ? {} : { heroPhotoId: method.published.heroPhotoId }), steps: method.published.steps };
  return { steps: seedSteps(method.seed) };
}

/** The state shown: draft over published over seed. */
export function shownOf(method: MethodTutorial): { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] } {
  return method.draft ?? baselineOf(method);
}

export interface Difference {
  /** Steps whose text (either language) or photo differs. */
  readonly stepsChanged: number;
  /** Texts that differ, counted per language. */
  readonly textsChanged: number;
  readonly photosChanged: number;
  readonly heroChanged: number;
}

/** What differs between two states of the same method (the steps are compared by position and id). */
export function differenceOf(
  from: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] },
  to: { readonly heroPhotoId?: string; readonly steps: readonly TutorialStepState[] },
): Difference {
  let stepsChanged = 0;
  let textsChanged = 0;
  let photosChanged = 0;
  for (const [index, step] of to.steps.entries()) {
    const before = from.steps[index];
    const en = before?.textEn !== step.textEn;
    const de = before?.textDe !== step.textDe;
    const photo = before?.photoId !== step.photoId;
    if (en || de || photo) stepsChanged += 1;
    textsChanged += Number(en) + Number(de);
    photosChanged += Number(photo);
  }
  return { stepsChanged, textsChanged, photosChanged, heroChanged: Number(from.heroPhotoId !== to.heroPhotoId) };
}

export const hasDifference = (difference: Difference): boolean => difference.stepsChanged + difference.heroChanged > 0;

/** Whether the steps are exactly the seed's steps, in order: a method never loses or gains a step. */
export const sameStepList = (seed: readonly SeedStep[], steps: readonly { readonly stepId: string }[]): boolean =>
  seed.length === steps.length && seed.every((step, index) => steps[index]?.stepId === step.stepId);
