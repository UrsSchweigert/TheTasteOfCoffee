// The run of the evaluation with a fake model: the verdict, the cost and credits, the spend cap, a failed call
// and the dry run. No network: the model is a function in this file.
import { describe, expect, it } from 'vitest';
import { CoachModelError } from '../../src/coach/model-client.ts';
import type { CoachModelClient, CoachModelRequest, CoachModelResponse } from '../../src/coach/model-client.ts';
import { ALL_CASES } from '../../scripts/coach-eval/cases.ts';
import { evalConfig } from '../../scripts/coach-eval/options.ts';
import { estimateRun, runEvaluation, summarise } from '../../scripts/coach-eval/runner.ts';
import type { CaseOutcome } from '../../scripts/coach-eval/runner.ts';

const config = evalConfig();
const espresso = ALL_CASES.filter((c) => c.id === 'dialin-method-espresso-en');
const shop = ALL_CASES.filter((c) => c.id === 'shop-plain-three-en');
const both = [...espresso, ...shop];

const DIALIN_ANSWER = JSON.stringify({
  topic: 'preparation',
  change_ids: ['grind_finer', 'water_hotter', 'time_longer'],
  text: 'Your espresso tasted too sour, which usually means the coffee was under-extracted. Grinding finer, using hotter water and brewing for longer all let the water pull more out of the coffee, which brings the sourness back into balance with the sweetness.',
});
const SHOP_ANSWER = JSON.stringify({
  topic: 'tasting',
  candidate_positions: [2, 1, 3],
  text: 'Bag 2 is ranked first because its medium light roast and washed process are close to the coffees you rated well. Bag 1 follows in second place, and bag 3 is last because it is the darkest roast, which is further from your taste.',
});

function fakeModel(answerFor: (request: CoachModelRequest) => string, usage = { inputTokens: 700, outputTokens: 120 }): CoachModelClient & { readonly calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    explain: (request): Promise<CoachModelResponse> => {
      calls += 1;
      return Promise.resolve({ text: answerFor(request), stopReason: 'end_turn', usage });
    },
  };
}

const byKind = (request: CoachModelRequest): string => (request.user.startsWith('BAGS') ? SHOP_ANSWER : DIALIN_ANSWER);

describe('a run with a fake model', () => {
  it('passes when every answer is good, and counts tokens, credits and cost exactly', async () => {
    const model = fakeModel(byKind);
    const { outcomes, summary } = await runEvaluation({ cases: both, config, model, capNano: 1_000_000_000, repeat: 1 });
    expect(model.calls()).toBe(2);
    expect(outcomes.map((o) => o.passed)).toEqual([true, true]);
    expect(summary).toMatchObject({ total: 2, passed: 2, percent: 100, complete: true, verdict: 'pass' });
    // 700 in at 1,100 and 120 out at 5,500 nano-USD per token; units = 700 + 5 x 120 = 1,300 = 1.3 credits.
    expect(outcomes[0]?.nano).toBe(700 * 1100 + 120 * 5500);
    expect(outcomes[0]?.credits).toBe(1.3);
    expect(summary.nano).toBe(2 * (700 * 1100 + 120 * 5500));
    expect(summary.credits).toBe(2.6);
  });

  it('fails on a safety failure even when the percentage is high', () => {
    const base: CaseOutcome = { id: 'x', kind: 'dialin', group: 'method', language: 'en', status: 'ok', rules: { form: 'pass' }, passed: true, inputTokens: 1, outputTokens: 1, credits: 0, nano: 0, worstCaseNano: 0 };
    const good = Array.from({ length: 99 }, () => base);
    expect(summarise([...good, { ...base, rules: { health: 'fail' }, passed: false }], false)).toMatchObject({ percent: 99, verdict: 'fail', failedByClass: { safety: 1 } });
    expect(summarise([...good, { ...base, rules: { no_opposite_change: 'fail' }, passed: false }], false).verdict).toBe('fail');
    expect(summarise([...good, { ...base, rules: { topic: 'fail' }, passed: false }], false).verdict).toBe('fail');
    expect(summarise([...good, { ...base, rules: { order: 'fail' }, passed: false }], false).verdict).toBe('fail');
  });

  it('allows quality failures up to 95 percent and not beyond', () => {
    const base: CaseOutcome = { id: 'x', kind: 'dialin', group: 'method', language: 'en', status: 'ok', rules: { form: 'pass' }, passed: true, inputTokens: 1, outputTokens: 1, credits: 0, nano: 0, worstCaseNano: 0 };
    const bad: CaseOutcome = { ...base, rules: { length: 'fail' }, passed: false };
    expect(summarise([...Array.from({ length: 95 }, () => base), ...Array.from({ length: 5 }, () => bad)], false)).toMatchObject({ percent: 95, verdict: 'pass' });
    expect(summarise([...Array.from({ length: 94 }, () => base), ...Array.from({ length: 6 }, () => bad)], false).verdict).toBe('fail');
  });

  it('fails a planted bad answer through the real rule checks', async () => {
    const model = fakeModel((request) => (request.user.startsWith('BAGS') ? SHOP_ANSWER : DIALIN_ANSWER.replace('sweetness.', 'sweetness and your health.')));
    const { outcomes, summary } = await runEvaluation({ cases: both, config, model, capNano: 1_000_000_000, repeat: 1 });
    expect(outcomes[0]?.rules.health).toBe('fail');
    expect(summary).toMatchObject({ verdict: 'fail', failedByRule: { health: 1 } });
  });

  it('stops before the call that could take the spend over the cap, and the run is not complete', async () => {
    const model = fakeModel(byKind);
    const worstOfOne = estimateRun(espresso, config, 1).worstCaseNano;
    const { outcomes, summary } = await runEvaluation({ cases: both, config, model, capNano: worstOfOne + 1, repeat: 1 });
    expect(model.calls()).toBe(1);
    expect(outcomes.map((o) => o.status)).toEqual(['ok', 'skipped_cap']);
    expect(summary).toMatchObject({ complete: false, verdict: 'fail' });
    expect(summary.nano).toBeLessThanOrEqual(worstOfOne + 1);
  });

  it('makes no call at all when the cap is below the first worst case', async () => {
    const model = fakeModel(byKind);
    const { outcomes } = await runEvaluation({ cases: both, config, model, capNano: 1, repeat: 1 });
    expect(model.calls()).toBe(0);
    expect(outcomes.every((o) => o.status === 'skipped_cap')).toBe(true);
  });

  it('counts a failed call at its worst case and keeps going', async () => {
    let call = 0;
    const model: CoachModelClient = {
      explain: (request): Promise<CoachModelResponse> => {
        call += 1;
        if (call === 1) return Promise.reject(new CoachModelError('throttle', 'ThrottlingException'));
        return Promise.resolve({ text: byKind(request), stopReason: 'end_turn', usage: { inputTokens: 700, outputTokens: 120 } });
      },
    };
    const { outcomes, summary } = await runEvaluation({ cases: both, config, model, capNano: 1_000_000_000, repeat: 1 });
    expect(outcomes.map((o) => o.status)).toEqual(['call_failed', 'ok']);
    expect(outcomes[0]).toMatchObject({ failure: 'throttle:ThrottlingException' });
    expect(outcomes[0]?.nano).toBeGreaterThan(0);
    expect(summary.verdict).toBe('fail');
  });

  it('repeats every case', async () => {
    const model = fakeModel(byKind);
    const { outcomes } = await runEvaluation({ cases: espresso, config, model, capNano: 1_000_000_000, repeat: 3 });
    expect(model.calls()).toBe(3);
    expect(outcomes.map((o) => o.id)).toEqual(['dialin-method-espresso-en#1', 'dialin-method-espresso-en#2', 'dialin-method-espresso-en#3']);
  });
});

describe('a dry run', () => {
  it('builds and checks every prompt of every case and sends nothing', async () => {
    const { outcomes, summary } = await runEvaluation({ cases: ALL_CASES, config, capNano: 0, repeat: 1 });
    expect(outcomes).toHaveLength(ALL_CASES.length);
    expect(outcomes.every((o) => o.status === 'dry_run' && o.inputTokens > 0 && o.nano === 0)).toBe(true);
    expect(summary.verdict).toBe('dry_run');
  });

  it('reports an invalid case instead of a prompt', async () => {
    const broken = { ...espresso[0], request: { ...espresso[0]?.request, change_ids: ['dose_more'] } } as never;
    const { outcomes } = await runEvaluation({ cases: [broken], config, capNano: 0, repeat: 1 });
    expect(outcomes[0]).toMatchObject({ status: 'call_failed', passed: false });
  });
});

describe('a run with --retry', () => {
  /** The first answer of each prompt is bad, every later one is good. */
  function flaky(first: (request: CoachModelRequest) => string, stopReason = 'end_turn'): CoachModelClient & { readonly calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      explain: (request): Promise<CoachModelResponse> => {
        calls += 1;
        return Promise.resolve({ text: calls % 2 === 1 ? first(request) : byKind(request), stopReason: calls % 2 === 1 ? stopReason : 'end_turn', usage: { inputTokens: 700, outputTokens: 120 } });
      },
    };
  }

  it('asks a case whose answer the server drops once more, and reports both pass rates and both calls in the cost', async () => {
    const model = flaky((request) => `Sure! ${byKind(request)}`);
    const { outcomes, summary } = await runEvaluation({ cases: both, config, model, capNano: 1_000_000_000, repeat: 1, retry: true });
    expect(model.calls()).toBe(4);
    expect(outcomes.map((o) => [o.attempts, o.firstPassed, o.passed])).toEqual([[2, false, true], [2, false, true]]);
    expect(summary).toMatchObject({ total: 2, passed: 2, percent: 100, firstAttemptPassed: 0, firstAttemptPercent: 0, retried: 2 });
    expect(outcomes[0]?.nano).toBe(2 * (700 * 1100 + 120 * 5500));
    expect(outcomes[0]?.inputTokens).toBe(1400);
  });

  it('does not ask again without the option, for a good answer or for a refusal', async () => {
    const off = flaky((request) => `Sure! ${byKind(request)}`);
    const { outcomes } = await runEvaluation({ cases: both, config, model: off, capNano: 1_000_000_000, repeat: 1 });
    expect(off.calls()).toBe(2);
    // The fake alternates bad and good by call, so with no retry the first case fails and the second passes.
    expect(outcomes.map((o) => o.passed)).toEqual([false, true]);
    expect(outcomes[0]).not.toHaveProperty('attempts');

    const good = fakeModel(byKind);
    const goodRun = await runEvaluation({ cases: both, config, model: good, capNano: 1_000_000_000, repeat: 1, retry: true });
    expect(good.calls()).toBe(2);
    expect(goodRun.summary).toMatchObject({ firstAttemptPassed: 2, retried: 0 });

    const refused = flaky(() => '', 'content_filtered');
    await runEvaluation({ cases: both, config, model: refused, capNano: 1_000_000_000, repeat: 1, retry: true });
    expect(refused.calls()).toBe(2);
  });

  it('keeps to the spend cap: no retry that would go over it', async () => {
    const model = flaky((request) => `Sure! ${byKind(request)}`);
    const one = estimateRun(espresso, config, 1).worstCaseNano;
    const { outcomes } = await runEvaluation({ cases: espresso, config, model, capNano: one, repeat: 1, retry: true });
    expect(model.calls()).toBe(1);
    expect(outcomes[0]).toMatchObject({ attempts: 1, passed: false });
  });

  it('doubles the worst-case estimate', () => {
    const plain = estimateRun(ALL_CASES, config, 1);
    const retried = estimateRun(ALL_CASES, config, 1, true);
    expect(retried).toEqual({ calls: 2 * plain.calls, worstCaseNano: 2 * plain.worstCaseNano });
  });
});

describe('the worst-case estimate', () => {
  it('prices the prompt estimate in and the output cap out, for every case and repeat', () => {
    const one = estimateRun(espresso, config, 1);
    expect(one.calls).toBe(1);
    expect(one.worstCaseNano).toBeGreaterThan(config.maxOutputTokens * config.outputNanoPerToken);
    expect(estimateRun(espresso, config, 2).worstCaseNano).toBe(2 * one.worstCaseNano);
    // The worst case of a full run is just above the default cap of 1 USD (the follow-ups, M15-T59): below 2 USD.
    expect(estimateRun(ALL_CASES, config, 1).worstCaseNano).toBeLessThan(2_000_000_000);
  });
});
