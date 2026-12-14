// Types of contracts/lib/tutorial-check.mjs, the one shared checker of a tutorial step text (ADR 0092 point 4).
// The module is plain JavaScript that the lint, the backend and this page share; the page never keeps a copy
// of it, only these declarations.
declare module '*/contracts/lib/tutorial-check.mjs' {
  export interface TutorialProblem {
    readonly reason: string;
    readonly message: string;
  }
  export interface TutorialStepCheck {
    readonly en: readonly TutorialProblem[];
    readonly de: readonly TutorialProblem[];
    readonly pair: readonly TutorialProblem[];
  }
  /** The rules file compiled for the checks; opaque to the page. */
  export type CompiledTutorialRules = object;
  export function compileRules(rules: object): CompiledTutorialRules;
  export function checkStepTexts(
    texts: { readonly en: string; readonly de: string },
    context: { readonly method: string; readonly safety: boolean },
    compiled: CompiledTutorialRules,
    typical: unknown,
  ): TutorialStepCheck;
}
