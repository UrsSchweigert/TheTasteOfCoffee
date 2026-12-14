// Types of contracts/lib/tutorial-check.mjs, the one shared checker of a tutorial step text (ADR 0092 point 4).
// The module is plain JavaScript that the lint, this backend and the admin page share; the backend never keeps a
// copy of it, only these declarations.
declare module '*/contracts/lib/tutorial-check.mjs' {
  export interface TutorialProblem {
    readonly reason: string;
    readonly message: string;
  }
  export interface TutorialCheckContext {
    readonly method: string;
    readonly safety: boolean;
  }
  export interface TutorialStepCheck {
    readonly en: readonly TutorialProblem[];
    readonly de: readonly TutorialProblem[];
    readonly pair: readonly TutorialProblem[];
  }
  /** The rules file compiled for the checks; opaque to the backend. */
  export type CompiledTutorialRules = object;
  export function compileRules(rules: object): CompiledTutorialRules;
  export function reasonIds(problems: readonly TutorialProblem[], compiled: CompiledTutorialRules): string[];
  export function checkTutorialText(text: string, context: TutorialCheckContext & { readonly lang: string }, compiled: CompiledTutorialRules, typical: unknown): TutorialProblem[];
  export function checkStepTexts(
    texts: { readonly en: string; readonly de: string },
    context: TutorialCheckContext,
    compiled: CompiledTutorialRules,
    typical: unknown,
  ): TutorialStepCheck;
}
