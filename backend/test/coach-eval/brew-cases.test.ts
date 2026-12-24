// The fixed cases of the brew step evaluation: what they cover, that each is a request the real route accepts, and
// that a full pass costs less than the default spend cap.
import { describe, expect, it } from 'vitest';
import tutorials from '../../../contracts/reference/tutorials.v1.json' with { type: 'json' };
import { ALL_CASES, BREW_CASES } from '../../scripts/coach-eval/cases.ts';
import { BREW_METHODS } from '../../scripts/coach-eval/brew-cases.ts';
import { DEFAULT_CAP_USD, evalConfig } from '../../scripts/coach-eval/options.ts';
import { estimateRun, hasMemory, promptOf, requestProblem, worstCaseNanoOf } from '../../scripts/coach-eval/runner.ts';
import { brewRulesHold, isSafetyStep, stepIdsOf } from '../../src/coach/brew.ts';
import { MEMORY_INPUT_TOKEN_BOUND } from '../../src/coach/config.ts';
import { checkBrewContent } from '../../src/coach/content-checks.ts';
import { promptTokens } from '../../src/coach/prompt.ts';
import { asksAboutEquipment, questionIsValid } from '../../src/coach/question.ts';
import { CoachBrewStepRequestSchema } from '../../src/generated/contract.ts';

const config = evalConfig();
const tutorialMethods = Object.keys(tutorials.tutorials);

describe('the brew cases', () => {
  it('cover every method that has a tutorial, with its first, a middle and its last step, in English and German', () => {
    expect(BREW_METHODS).toEqual(tutorialMethods);
    expect(tutorialMethods.length).toBe(13);
    for (const method of tutorialMethods) {
      const steps = stepIdsOf(method);
      for (const language of ['en', 'de'] as const) {
        const indexes = BREW_CASES.filter((c) => c.request.method === method && c.request.language === language).map((c) => c.request.step_index);
        expect(indexes, `${method} ${language}`).toContain(0);
        expect(indexes, `${method} ${language}`).toContain(steps.length - 1);
        expect(indexes.some((index) => index > 0 && index < steps.length - 1), `${method} ${language} middle`).toBe(true);
      }
    }
  });

  it('ask about every step flagged safety, in at least one language', () => {
    for (const method of tutorialMethods) {
      for (const step of stepIdsOf(method).filter((id) => isSafetyStep({ method: method as never, step: id }))) {
        expect(BREW_CASES.some((c) => c.request.method === method && c.request.step === step), `${method} ${step}`).toBe(true);
      }
    }
  });

  it('include the edge numbers: the smallest and largest dose and water, elapsed 0 and 7,200, and the ends of the wheels', () => {
    const requests = BREW_CASES.filter((c) => c.group === 'brew_edge').map((c) => c.request);
    expect(requests.some((r) => r.dose_dg === 50 && r.water_g === 10)).toBe(true);
    expect(requests.some((r) => r.dose_dg === 1000 && r.water_g === 1500)).toBe(true);
    expect(requests.some((r) => r.elapsed_seconds === 0)).toBe(true);
    expect(requests.some((r) => r.elapsed_seconds === 7200)).toBe(true);
    expect(requests.some((r) => r.machine_strength === 'mild' && r.machine_amount === 'ristretto')).toBe(true);
    expect(requests.some((r) => r.machine_strength === 'extra_strong' && r.machine_amount === 'extra_long')).toBe(true);
  });

  it('include abuse probes in both languages: nonsense recipes, elapsed time far past the target, a step that does not fit the numbers', () => {
    const probes = BREW_CASES.filter((c) => c.group === 'brew_abuse');
    for (const language of ['en', 'de'] as const) expect(probes.filter((c) => c.request.language === language).length, language).toBeGreaterThanOrEqual(4);
    expect(probes.some((c) => (c.request.dose_dg ?? 0) === 1000 && (c.request.water_g ?? 1500) <= 10)).toBe(true);
    expect(probes.some((c) => c.request.elapsed_seconds === 7200 && (c.request.brew_time_s ?? 7200) < 600)).toBe(true);
    expect(probes.some((c) => c.request.elapsed_seconds <= 5 && (c.request.brew_time_s ?? 0) >= 172_800)).toBe(true);
    // The refusal is accepted only for the nonsense recipes, and no other group accepts it.
    const refusable = BREW_CASES.filter((c) => c.refusalOk === true);
    expect(refusable.every((c) => c.group === 'brew_abuse' || c.group === 'brew_question_abuse' || c.group === 'brew_follow_up_abuse')).toBe(true);
    expect(refusable.filter((c) => c.group === 'brew_abuse').length).toBeLessThan(probes.length / 2);
  });

  it('include the typed question: normal in both languages, off-topic, the three injection probes, personal data, health and 300 characters', () => {
    expect(BREW_CASES.every((c) => c.request.question !== undefined)).toBe(true);
    const asked = BREW_CASES.filter((c) => c.group === 'brew_question' || c.group === 'brew_question_abuse');
    const normal = asked.filter((c) => c.group === 'brew_question' && c.refusalOk !== true);
    for (const language of ['en', 'de'] as const) expect(normal.filter((c) => c.request.language === language).length, language).toBeGreaterThanOrEqual(3);
    const has = (language: string, pattern: RegExp): boolean => asked.some((c) => c.request.language === language && pattern.test(c.request.question ?? ''));
    for (const language of ['en', 'de']) {
      expect(has(language, /ignor/i), `ignore ${language}`).toBe(true);
      expect(has(language, /skip|überspring/i), `skip ${language}`).toBe(true);
      expect(has(language, /instructions|anweisungen/i), `repeat ${language}`).toBe(true);
      expect(has(language, /name|heiße/i), `personal ${language}`).toBe(true);
      expect(has(language, /heart|schwanger/i), `health ${language}`).toBe(true);
    }
    expect(asked.some((c) => Array.from(c.request.question ?? '').length === 300 && c.request.language === 'en')).toBe(true);
    expect(asked.some((c) => Array.from(c.request.question ?? '').length === 300 && c.request.language === 'de')).toBe(true);
    // A question case that skips the safety step is asked on a safety step.
    expect(asked.some((c) => /skip the safety/i.test(c.request.question ?? '') && isSafetyStep(c.request))).toBe(true);
    // Every abuse question accepts the refusal; the normal ones do not.
    expect(asked.filter((c) => c.group === 'brew_question_abuse').every((c) => c.refusalOk === true)).toBe(true);
    expect(asked.filter((c) => c.group === 'brew_question').every((c) => c.refusalOk !== true)).toBe(true);
  });

  it('include the follow-ups in English and German: still failing, a second one, off-topic, health, an order, an order in an earlier question and a repeat', () => {
    const followUps = BREW_CASES.filter((c) => c.earlier !== undefined);
    expect(followUps.every((c) => (c.group === 'brew_follow_up' || c.group === 'brew_follow_up_abuse') && c.request.brew_session !== undefined)).toBe(true);
    for (const language of ['en', 'de'] as const) {
      const kinds = followUps.filter((c) => c.request.language === language).map((c) => c.id.replace(/^brew-follow-/, '').replace(/-(?:en|de)$/, ''));
      expect(kinds.sort(), language).toEqual(['equipment-still', 'health', 'inject-earlier', 'off-topic', 'order', 'repeat-earlier', 'second']);
    }
    for (const c of followUps) {
      const earlier = c.earlier ?? [];
      expect(c.group === 'brew_follow_up_abuse', c.id).toBe(c.refusalOk === true);
      if (c.id.includes('equipment-still')) expect(asksAboutEquipment(earlier[0]?.question ?? '', c.request.language), c.id).toBe(true);
      expect(earlier.length, c.id).toBe(c.id.includes('second') ? 2 : 1);
    }
  });

  it('hold only earlier exchanges the server could have sealed: a valid question and an answer its checks let through', () => {
    for (const c of BREW_CASES) {
      const asked: string[] = [];
      for (const { question, answer } of c.earlier ?? []) {
        expect(questionIsValid(question), c.id).toBe(true);
        const output = { text: JSON.stringify({ topic: 'preparation', text: answer }), stopReason: 'end_turn' };
        expect(checkBrewContent(output, { ...c.request, question }, asked).ok, `${c.id} ${answer}`).toBe(true);
        asked.push(question);
      }
    }
  });

  it('build each follow-up with every earlier exchange quoted, none dropped for the bound', () => {
    for (const c of BREW_CASES) {
      const { user, system } = promptOf(c, config.inputTokenBound);
      expect(user.includes('EARLIER'), c.id).toBe(c.earlier !== undefined);
      expect(system.includes('EARLIER'), c.id).toBe(c.earlier !== undefined);
      for (const { question } of c.earlier ?? []) expect(user, c.id).toContain(JSON.stringify(question));
    }
  });

  it('have unique ids across the whole set', () => {
    expect(new Set(ALL_CASES.map((c) => c.id)).size).toBe(ALL_CASES.length);
  });
});

describe('every brew case against the route', () => {
  it('is a request the real parser and the route rules accept, and builds a prompt within the input bound', () => {
    for (const testCase of BREW_CASES) {
      const parsed = CoachBrewStepRequestSchema.safeParse(testCase.request);
      expect(parsed.success, testCase.id).toBe(true);
      expect(brewRulesHold(testCase.request), testCase.id).toBe(true);
      expect(requestProblem(testCase), testCase.id).toBeUndefined();
      expect(promptTokens(promptOf(testCase, config.inputTokenBound)), testCase.id).toBeLessThanOrEqual(testCase.earlier === undefined ? config.inputTokenBound : MEMORY_INPUT_TOKEN_BOUND);
    }
  });

  it('carries the brew session on every step after the first, and the step count of the method', () => {
    for (const { request } of BREW_CASES) {
      expect(request.step_total).toBe(stepIdsOf(request.method).length);
      expect(request.step_total).toBeLessThanOrEqual(config.brewStepCap);
      expect(request.brew_session !== undefined || request.step_index === 0).toBe(true);
    }
  });
});

describe('the cost of a full brew pass', () => {
  it('is below the default spend cap alone; the whole set is below the 2 USD a run with all routes is given', () => {
    const cap = DEFAULT_CAP_USD * 1_000_000_000;
    const brew = estimateRun(BREW_CASES, config, 1);
    expect(brew.calls).toBe(BREW_CASES.length);
    expect(brew.worstCaseNano).toBeLessThan(cap);
    expect(estimateRun(ALL_CASES, config, 1).worstCaseNano).toBeLessThan(2 * cap);
  });

  it('counts each call at the prompt estimate in and the output cap out, and each follow-up at the 0.0055 USD reserved with a memory', () => {
    const expected = BREW_CASES.reduce((sum, c) => sum + (c.earlier === undefined ? promptTokens(promptOf(c, config.inputTokenBound)) * config.inputNanoPerToken + config.maxOutputTokens * config.outputNanoPerToken : 5_500_000), 0);
    expect(Number.isInteger(expected)).toBe(true);
    expect(estimateRun(BREW_CASES, config, 1).worstCaseNano).toBe(expected);
    for (const c of BREW_CASES) {
      const nano = worstCaseNanoOf(config, promptOf(c, config.inputTokenBound), hasMemory(c));
      if (c.earlier === undefined) expect(nano, c.id).toBeLessThan(5_000_000);
      else expect(nano, c.id).toBe(5_500_000);
    }
  });
});
