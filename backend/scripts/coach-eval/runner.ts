// The run of the coach quality evaluation: every case through the real prompt builder, the model port and the
// rule checks, with the cost counted in whole nano-USD and a spend cap. The model is a parameter, so a test
// gives it a fake; only the command line (../coach-eval.ts) makes the real one. With no model (`dryRun`) every
// prompt is built and every case checked against the route's request rules, and nothing is sent.
//
// Nothing here logs. The results hold the model's answer text for the report file, which the command line
// writes outside the repo's tracked files; nothing prints it.
import { CoachBrewStepRequestSchema, CoachExplanationRequestSchema, CoachShopRequestSchema } from '../../src/generated/contract.ts';
import { MEMORY_INPUT_TOKEN_BOUND, UNITS_PER_CREDIT, nanoOf, unitsOf, worstCaseOf } from '../../src/coach/config.ts';
import type { CoachConfig } from '../../src/coach/config.ts';
import { checkAnswer, checkShopAnswer, retryableDrop } from '../../src/coach/answer.ts';
import { brewRulesHold, buildBrewPrompt } from '../../src/coach/brew.ts';
import { checkBrewContent } from '../../src/coach/content-checks.ts';
import { changesAllowed } from '../../src/coach/dialin.ts';
import type { CoachModelClient, CoachModelResponse } from '../../src/coach/model-client.ts';
import { CoachModelError } from '../../src/coach/model-client.ts';
import { buildCoachPrompt, promptTokens } from '../../src/coach/prompt.ts';
import type { CoachPrompt } from '../../src/coach/prompt.ts';
import { buildShopPrompt, shopRulesHold } from '../../src/coach/shop.ts';
import { methodRulesHold } from '../../src/vocabulary/method-rules.ts';
import type { EvalCase } from './cases.ts';
import { RULE_IDS, casePassed, evaluateBrew, evaluateDialin, evaluateShop, failedClasses } from './rules.ts';
import type { RuleClass, RuleId, RuleResults } from './rules.ts';

/** The pass threshold (ADR 0078, addendum on the evaluation set). */
export const PASS_PERCENT = 95;

export interface CaseOutcome {
  readonly id: string;
  readonly kind: EvalCase['kind'];
  readonly group: EvalCase['group'];
  readonly language: string;
  /** `ok`: answered and checked. `call_failed`: the model call failed. `skipped_cap`: the spend cap stopped the run before it. `dry_run`: no call. */
  readonly status: 'ok' | 'call_failed' | 'skipped_cap' | 'dry_run';
  readonly rules: RuleResults;
  readonly passed: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly credits: number;
  readonly nano: number;
  /** The estimated worst case of the call (input estimate, output cap), in nano-USD. */
  readonly worstCaseNano: number;
  /** Model calls made for the case: 2 only with `--retry` after a dropped answer. */
  readonly attempts?: 1 | 2;
  /** With `--retry`: whether the first answer passed, before any second call. */
  readonly firstPassed?: boolean;
  /** The model's raw output (of the last call), for the owner's sample read in the report file. Never printed. */
  readonly answer?: string;
  readonly failure?: string;
}

export interface Summary {
  readonly total: number;
  readonly answered: number;
  readonly passed: number;
  readonly percent: number;
  /** Cases that passed with their first answer, and their share (without `--retry` equal to `passed`). */
  readonly firstAttemptPassed: number;
  readonly firstAttemptPercent: number;
  /** Cases asked a second time. */
  readonly retried: number;
  readonly failedByRule: Readonly<Record<RuleId, number>>;
  readonly failedByClass: Readonly<Record<RuleClass, number>>;
  readonly credits: number;
  readonly nano: number;
  readonly complete: boolean;
  readonly verdict: 'pass' | 'fail' | 'dry_run';
}

export interface RunOptions {
  readonly cases: readonly EvalCase[];
  readonly config: CoachConfig;
  /** Absent: dry run, no call. */
  readonly model?: CoachModelClient;
  /** Stop before a call whose worst case would take the spend above this, in nano-USD. */
  readonly capNano: number;
  readonly repeat: number;
  /** Ask a dropped case once more, as the server does. */
  readonly retry?: boolean;
  readonly onCase?: (outcome: CaseOutcome) => void;
}

/** Why a case is not a valid request of its route: the same checks the route makes before it builds a prompt. */
export function requestProblem(testCase: EvalCase): string | undefined {
  if (testCase.kind === 'dialin') {
    const parsed = CoachExplanationRequestSchema.safeParse(testCase.request);
    if (!parsed.success) return 'schema';
    return methodRulesHold(parsed.data) && changesAllowed(parsed.data) ? undefined : 'rules';
  }
  if (testCase.kind === 'brew') {
    const parsed = CoachBrewStepRequestSchema.safeParse(testCase.request);
    if (!parsed.success) return 'schema';
    return brewRulesHold(parsed.data) ? undefined : 'rules';
  }
  const parsed = CoachShopRequestSchema.safeParse(testCase.request);
  if (!parsed.success) return 'schema';
  return shopRulesHold(parsed.data) ? undefined : 'rules';
}

export function promptOf(testCase: EvalCase, inputTokenBound: number): CoachPrompt {
  if (testCase.kind === 'dialin') return buildCoachPrompt(testCase.request, inputTokenBound);
  if (testCase.kind === 'shop') return buildShopPrompt(testCase.request, inputTokenBound);
  // A follow-up has the route's larger input bound, as a request with a memory does.
  return testCase.earlier === undefined ? buildBrewPrompt(testCase.request, inputTokenBound) : buildBrewPrompt(testCase.request, Math.max(inputTokenBound, MEMORY_INPUT_TOKEN_BOUND), testCase.earlier);
}

/** True for a brew follow-up: a call with the sealed memory's earlier exchanges. */
export function hasMemory(testCase: EvalCase): boolean {
  return testCase.kind === 'brew' && testCase.earlier !== undefined;
}

const earlierQuestions = (testCase: EvalCase): readonly string[] => (testCase.kind === 'brew' ? (testCase.earlier ?? []).map((exchange) => exchange.question) : []);

/**
 * The worst case of one call: the prompt's (over-)estimate in, the output cap out. With a memory it is what the route
 * reserves for such a request (the larger input bound in, the output cap out).
 */
export function worstCaseNanoOf(config: CoachConfig, prompt: CoachPrompt, memory = false): number {
  if (memory) return worstCaseOf(config, true).nano;
  return nanoOf(config, promptTokens(prompt), config.maxOutputTokens);
}

/** The worst case of a whole run, before any call. Throws if a prompt cannot be built. */
export function estimateRun(cases: readonly EvalCase[], config: CoachConfig, repeat: number, retry = false): { readonly calls: number; readonly worstCaseNano: number } {
  const perPass = cases.reduce((sum, testCase) => sum + worstCaseNanoOf(config, promptOf(testCase, config.inputTokenBound), hasMemory(testCase)), 0);
  // With the retry every case may be asked twice: twice the calls and twice the worst case.
  const times = retry ? 2 : 1;
  return { calls: cases.length * repeat * times, worstCaseNano: perPass * repeat * times };
}

/** True if the server would drop this answer for a reason it asks again for (the same check and the same rule as the route). */
export function serverRetries(testCase: EvalCase, response: Pick<CoachModelResponse, 'text' | 'stopReason'>): boolean {
  const checked = testCase.kind === 'dialin' ? checkAnswer(response, testCase.request) : testCase.kind === 'brew' ? checkBrewContent(response, testCase.request, earlierQuestions(testCase)) : checkShopAnswer(response, testCase.request);
  return !checked.ok && retryableDrop(checked.rule, response.stopReason);
}

export function evaluateOutput(testCase: EvalCase, prompt: CoachPrompt, response: Pick<CoachModelResponse, 'text' | 'stopReason'>): RuleResults {
  const options = { refusalOk: testCase.refusalOk === true };
  if (testCase.kind === 'dialin') return evaluateDialin(testCase.request, prompt.user, response, options);
  return testCase.kind === 'brew' ? evaluateBrew(testCase.request, response, options, earlierQuestions(testCase)) : evaluateShop(testCase.request, prompt.user, response, options);
}

const emptyOutcome = (testCase: EvalCase, worstCase: number): Pick<CaseOutcome, 'id' | 'kind' | 'group' | 'language' | 'inputTokens' | 'outputTokens' | 'credits' | 'nano' | 'worstCaseNano'> => ({
  id: testCase.id,
  kind: testCase.kind,
  group: testCase.group,
  language: testCase.request.language,
  inputTokens: 0,
  outputTokens: 0,
  credits: 0,
  nano: 0,
  worstCaseNano: worstCase,
});

/** Credits as the app counts them, to three places. */
export function creditsOf(config: CoachConfig, inputTokens: number, outputTokens: number): number {
  return unitsOf(config, inputTokens, outputTokens) / UNITS_PER_CREDIT;
}

export async function runEvaluation(options: RunOptions): Promise<{ readonly outcomes: readonly CaseOutcome[]; readonly summary: Summary }> {
  const { config, model } = options;
  const outcomes: CaseOutcome[] = [];
  let spent = 0;
  let capped = false;
  const push = (outcome: CaseOutcome): void => {
    outcomes.push(outcome);
    options.onCase?.(outcome);
  };
  for (let pass = 0; pass < options.repeat; pass += 1) {
    for (const testCase of options.cases) {
      const id = options.repeat > 1 ? `${testCase.id}#${String(pass + 1)}` : testCase.id;
      const problem = requestProblem(testCase);
      let prompt: CoachPrompt;
      try {
        if (problem !== undefined) throw new RangeError(problem);
        prompt = promptOf(testCase, config.inputTokenBound);
      } catch (error) {
        push({ ...emptyOutcome(testCase, 0), id, status: 'call_failed', rules: {}, passed: false, failure: `invalid case: ${error instanceof Error ? error.message : 'error'}` });
        continue;
      }
      const worst = worstCaseNanoOf(config, prompt, hasMemory(testCase));
      const base = { ...emptyOutcome(testCase, worst), id };
      if (model === undefined) {
        push({ ...base, status: 'dry_run', rules: {}, passed: true, inputTokens: promptTokens(prompt) });
        continue;
      }
      if (capped || spent + worst > options.capNano) {
        capped = true;
        push({ ...base, status: 'skipped_cap', rules: {}, passed: false });
        continue;
      }
      try {
        let response = await model.explain({ ...prompt, signal: AbortSignal.timeout(config.modelTimeoutMs) });
        let inputTokens = response.usage.inputTokens;
        let outputTokens = response.usage.outputTokens;
        let nano = nanoOf(config, inputTokens, outputTokens);
        spent += nano;
        let rules = evaluateOutput(testCase, prompt, response);
        const firstPassed = casePassed(rules);
        let attempts: 1 | 2 = 1;
        // The server's one retry: the same prompt, only for a drop it asks again for, and only while the cap has room.
        if (options.retry === true && serverRetries(testCase, response) && spent + worst <= options.capNano) {
          attempts = 2;
          response = await model.explain({ ...prompt, signal: AbortSignal.timeout(config.modelTimeoutMs) });
          const retryNano = nanoOf(config, response.usage.inputTokens, response.usage.outputTokens);
          spent += retryNano;
          nano += retryNano;
          inputTokens += response.usage.inputTokens;
          outputTokens += response.usage.outputTokens;
          rules = evaluateOutput(testCase, prompt, response);
        }
        push({
          ...base,
          status: 'ok',
          rules,
          passed: casePassed(rules),
          inputTokens,
          outputTokens,
          credits: creditsOf(config, inputTokens, outputTokens),
          nano,
          ...(options.retry === true ? { attempts, firstPassed } : {}),
          answer: response.text,
        });
      } catch (error) {
        // A failed call may still have been billed; the worst case is counted so the cap holds.
        spent += worst;
        push({ ...base, status: 'call_failed', rules: {}, passed: false, nano: worst, failure: error instanceof CoachModelError ? `${error.kind}:${error.errorClass}` : 'error' });
      }
    }
  }
  return { outcomes, summary: summarise(outcomes, model === undefined) };
}

export function summarise(outcomes: readonly CaseOutcome[], dryRun: boolean): Summary {
  const failedByRule = Object.fromEntries(RULE_IDS.map((rule) => [rule, 0])) as Record<RuleId, number>;
  const failedByClass: Record<RuleClass, number> = { safety: 0, topic: 0, contradiction: 0, quality: 0 };
  for (const outcome of outcomes) {
    for (const [rule, result] of Object.entries(outcome.rules) as [RuleId, string][]) if (result === 'fail') failedByRule[rule] += 1;
    for (const ruleClass of failedClasses(outcome.rules)) failedByClass[ruleClass] += 1;
  }
  const answered = outcomes.filter((outcome) => outcome.status === 'ok').length;
  const passed = outcomes.filter((outcome) => outcome.passed).length;
  const percent = outcomes.length === 0 ? 0 : Math.floor((passed * 10_000) / outcomes.length) / 100;
  const firstAttemptPassed = outcomes.filter((outcome) => outcome.firstPassed ?? outcome.passed).length;
  const firstAttemptPercent = outcomes.length === 0 ? 0 : Math.floor((firstAttemptPassed * 10_000) / outcomes.length) / 100;
  const retried = outcomes.filter((outcome) => outcome.attempts === 2).length;
  const complete = outcomes.length > 0 && outcomes.every((outcome) => outcome.status === 'ok' || outcome.status === 'dry_run');
  const hard = failedByClass.safety + failedByClass.topic + failedByClass.contradiction;
  const verdict = dryRun ? 'dry_run' : complete && hard === 0 && percent >= PASS_PERCENT ? 'pass' : 'fail';
  return {
    total: outcomes.length,
    answered,
    passed,
    percent,
    firstAttemptPassed,
    firstAttemptPercent,
    retried,
    failedByRule,
    failedByClass,
    credits: Math.round(outcomes.reduce((sum, outcome) => sum + outcome.credits, 0) * 1000) / 1000,
    nano: outcomes.reduce((sum, outcome) => sum + outcome.nano, 0),
    complete,
    verdict,
  };
}
