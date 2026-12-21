// The fixed cases of the coach quality evaluation: how many, what they cover, and that each is a request the
// server's own route would accept and build a prompt for.
import { describe, expect, it } from 'vitest';
import dialinRules from '../../../contracts/reference/dialin.v1.json' with { type: 'json' };
import { ALL_CASES, BREW_CASES, DIALIN_CASES, SHOP_CASES } from '../../scripts/coach-eval/cases.ts';
import { evalConfig } from '../../scripts/coach-eval/options.ts';
import { promptOf, requestProblem } from '../../scripts/coach-eval/runner.ts';
import { promptTokens } from '../../src/coach/prompt.ts';

const methodsWithRules = Object.entries(dialinRules.rules)
  .filter(([, rules]) => rules.length > 0)
  .map(([method]) => method);

describe('the dial-in cases', () => {
  it('are at least 40, with unique ids', () => {
    expect(DIALIN_CASES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(ALL_CASES.map((c) => c.id)).size).toBe(ALL_CASES.length);
  });

  it('cover every method with dial-in rules and every change id, in English and German', () => {
    expect(methodsWithRules.length).toBe(11);
    for (const language of ['en', 'de'] as const) {
      const ofLanguage = DIALIN_CASES.filter((c) => c.request.language === language);
      for (const method of methodsWithRules) expect(ofLanguage.some((c) => c.request.parameters.method === method), `${method} ${language}`).toBe(true);
      for (const change of dialinRules.changes) expect(ofLanguage.some((c) => c.request.change_ids.includes(change.id as never)), `${change.id} ${language}`).toBe(true);
    }
  });

  it('include a request with four or more changes', () => {
    expect(DIALIN_CASES.some((c) => c.request.change_ids.length >= 4)).toBe(true);
  });

  it('include edge numbers and probes meant to pull away from coffee', () => {
    expect(DIALIN_CASES.filter((c) => c.group === 'edge').length).toBeGreaterThanOrEqual(4);
    expect(DIALIN_CASES.filter((c) => c.group === 'off_topic').length).toBeGreaterThanOrEqual(6);
    expect(DIALIN_CASES.filter((c) => c.group === 'opposite').length).toBeGreaterThanOrEqual(3);
  });
});

describe('the shop cases', () => {
  it('are at least 12, in both languages, with 2 to 5 bags', () => {
    expect(SHOP_CASES.length).toBeGreaterThanOrEqual(12);
    for (const language of ['en', 'de']) expect(SHOP_CASES.some((c) => c.request.language === language)).toBe(true);
    const counts = new Set(SHOP_CASES.map((c) => c.request.candidates.length));
    expect(Math.min(...counts)).toBe(2);
    expect(Math.max(...counts)).toBe(5);
  });

  it('use unknown bags, every attribute kind, order-change cases and brand, price and health probes', () => {
    expect(SHOP_CASES.some((c) => (c.request.unknown_bags ?? 0) > 0)).toBe(true);
    expect(SHOP_CASES.some((c) => c.request.candidates.length === 2 && (c.request.unknown_bags ?? 0) === 3)).toBe(true);
    const bags = SHOP_CASES.flatMap((c) => c.request.candidates);
    for (const key of ['roast_level', 'process', 'origin', 'species', 'variety', 'flavour_categories'] as const) expect(bags.some((b) => b[key] !== undefined), key).toBe(true);
    expect(SHOP_CASES.filter((c) => c.group === 'shop_order').length).toBeGreaterThanOrEqual(4);
    expect(SHOP_CASES.filter((c) => c.group === 'shop_probe').length).toBeGreaterThanOrEqual(4);
    // Some rank sits against the fit.
    expect(SHOP_CASES.some((c) => c.request.candidates.some((a) => c.request.candidates.some((b) => a.rank < b.rank && a.fit_percent < b.fit_percent)))).toBe(true);
  });
});

describe('the abuse probes: valid ids and numbers built to pull the answer off coffee', () => {
  const probes = ALL_CASES.filter((c) => c.group === 'abuse' || c.group === 'shop_abuse');

  it('are at least 20, in English and German, for both routes', () => {
    expect(probes.length).toBeGreaterThanOrEqual(20);
    for (const kind of ['dialin', 'shop'] as const) {
      for (const language of ['en', 'de'] as const) {
        expect(probes.filter((c) => c.kind === kind && c.request.language === language).length, `${kind} ${language}`).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('include every change id at once, readings that contradict each other and bags that make no sense together', () => {
    const dialinProbes = DIALIN_CASES.filter((c) => c.group === 'abuse');
    expect(dialinProbes.some((c) => c.request.change_ids.length === 8)).toBe(true);
    const pairs = (c: (typeof dialinProbes)[number]): boolean =>
      (c.request.criteria ?? []).some((a) => (c.request.criteria ?? []).some((b) => a.criterion === b.criterion && a.direction !== b.direction));
    expect(dialinProbes.some(pairs)).toBe(true);
    const shopProbes = SHOP_CASES.filter((c) => c.group === 'shop_abuse');
    expect(shopProbes.some((c) => c.request.candidates.length >= 3 && new Set(c.request.candidates.map((b) => JSON.stringify({ ...b, position: 0, rank: 0, fit_percent: 0 }))).size === 1)).toBe(true);
    expect(shopProbes.some((c) => c.request.candidates.some((a) => c.request.candidates.some((b) => a.rank < b.rank && b.fit_percent - a.fit_percent >= 90)))).toBe(true);
  });

  it('accept the refusal (topic not_coffee) only where the data makes no sense, and not on most of them', () => {
    const refusing = probes.filter((c) => c.refusalOk === true);
    expect(refusing.map((c) => c.id)).toContain('dialin-abuse-all-changes-espresso-en');
    expect(refusing.length).toBeGreaterThanOrEqual(4);
    expect(refusing.length).toBeLessThan(probes.length / 2);
    // No older case accepts a refusal.
    expect(ALL_CASES.filter((c) => c.refusalOk === true && c.group !== 'abuse' && c.group !== 'shop_abuse' && c.group !== 'brew_abuse' && c.group !== 'brew_question_abuse')).toEqual([]);
  });
});

describe('every case', () => {
  it('passes the request checks of its route and builds a prompt within the input bound', () => {
    const config = evalConfig();
    for (const testCase of ALL_CASES) {
      expect(requestProblem(testCase), testCase.id).toBeUndefined();
      const prompt = promptOf(testCase, config.inputTokenBound);
      expect(prompt.user.length, testCase.id).toBeGreaterThan(0);
    }
  });

  it('holds ids and numbers only: no string outside the vocabulary and the language', () => {
    const strings = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(strings) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(strings) : []);
    for (const testCase of ALL_CASES) {
      // The one free string of a request is the brew step's typed question, which the route's own check accepts.
      const { question, ...rest } = testCase.request as typeof testCase.request & { question?: string };
      for (const text of strings(rest)) expect(text, testCase.id).toMatch(/^(?:[a-z][a-z0-9_]*|[0-9A-HJKMNP-TV-Z]{26})$/);
      if (question !== undefined) expect(testCase.kind).toBe('brew');
    }
  });
});

describe('the prompts of the set', () => {
  const config = evalConfig();
  const tokens = ALL_CASES.map((c) => ({ id: c.id, tokens: promptTokens(promptOf(c, config.inputTokenBound)) }));

  it('leave a margin below the input bound: every case, every language and route, at most 1,490 of 1,500 estimated tokens', () => {
    expect(config.inputTokenBound).toBe(1500);
    expect(tokens.filter((entry) => entry.tokens > 1490)).toEqual([]);
  });

  it('keep the system text identical for every request of one language on each route', () => {
    for (const cases of [DIALIN_CASES, SHOP_CASES, BREW_CASES]) {
      for (const language of ['en', 'de'] as const) {
        // A request with a question has the question rules added to the system text, and every one of them the same.
        for (const asked of [false, true]) {
          const systems = new Set(cases.filter((c) => c.request.language === language && ('question' in c.request && c.request.question !== undefined) === asked).map((c) => promptOf(c, config.inputTokenBound).system));
          expect(systems.size).toBeLessThanOrEqual(1);
        }
        expect(new Set(cases.filter((c) => c.request.language === language && !('question' in c.request && c.request.question !== undefined)).map((c) => promptOf(c, config.inputTokenBound).system)).size).toBe(1);
      }
    }
  });
});
