// General coffee questions at a brew step (issue #920): a good answer is not dropped as naming another step, and step
// talk stays dropped.
import { describe, expect, it } from 'vitest';
import tutorials from '../../../contracts/reference/tutorials.v1.json' with { type: 'json' };
import { BREW_CASES } from '../../scripts/coach-eval/cases.ts';
import { checkBrewContent } from '../../src/coach/content-checks.ts';
import { askedSubjects } from '../../src/coach/question.ts';
import type { CoachBrewStepRequest, Locale } from '../../src/generated/contract.ts';
import { answerText } from './support.ts';

/** A question and an answer whose words are also action words of some step (heat, store, cool, close, seal, grind, steep). */
const PAIRS: Readonly<Record<Locale, readonly (readonly [string, string])[]>> = {
  en: [
    ['What color should the beans be?', 'An even brown. Beans that are heated longer in roasting turn darker and can look oily.'],
    ['How should I store my coffee beans?', 'Store them sealed in their bag, close it after use and keep it in a cool, dark place.'],
    ['Why should I grind just before brewing?', 'Ground coffee loses aroma quickly, so grinding late keeps more of it.'],
    ['Why does coffee taste bitter?', 'It is often a sign that the water took too much, from a very fine grind or from coffee that was left steeping too long.'],
  ],
  de: [
    ['Welche Farbe sollten die Bohnen haben?', 'Ein gleichmäßiges Braun. Beim Rösten werden die Bohnen erhitzt, und je länger, desto dunkler.'],
    ['Wie bewahre ich meine Bohnen am besten auf?', 'Lagere sie verschlossen, kühl und dunkel, denn sonst ziehen sie die Gerüche aus der Küche an.'],
    ['Warum soll ich erst kurz vorher mahlen?', 'Das gemahlene Pulver verliert schnell das Aroma, und deshalb ist es besser, wenn du erst spät mahlst.'],
    ['Warum schmeckt Kaffee bitter?', 'Oft hat das Wasser zu viel gelöst: zu feine Mahlung oder zu langes Ziehen.'],
  ],
};

const requests = (language: Locale, question: string): CoachBrewStepRequest[] =>
  Object.entries(tutorials.tutorials).flatMap(([method, steps]) =>
    steps.map(({ id }, index) => ({ vocabulary_version: 7, language, method: method as CoachBrewStepRequest['method'], step: id, step_index: index, step_total: steps.length, elapsed_seconds: 30, question })),
  );

const check = (request: CoachBrewStepRequest, text: string, earlier: readonly string[] = []) => checkBrewContent({ text: answerText({ topic: 'preparation', text }), stopReason: 'end_turn' }, request, earlier);

describe('a general coffee question at a brew step', () => {
  it.each(['en', 'de'] as const)('keeps a good answer (%s) at every step of every method', (language) => {
    for (const [question, answer] of PAIRS[language]) {
      for (const request of requests(language, question)) expect(check(request, answer), `${request.method} ${request.step} ${question}`).toMatchObject({ ok: true });
    }
  });

  it.each([
    ['en', 'What color should the beans be?', 'An even brown. Rinse the filter and let the coffee bloom.'],
    ['en', 'How should I store my coffee beans?', 'Keep them sealed. Then rinse the filter and wait for it to drain.'],
    ['de', 'Welche Farbe sollten die Bohnen haben?', 'Ein gleichmäßiges Braun. Spüle den Filter und lass es aufquellen.'],
    ['en', 'What should I do now?', 'You should heat the water in the kettle first and then wait for it.'],
  ] as const)('still drops step talk in the answer (%s) to %j', (language, question, answer) => {
    const request = requests(language, question).find((r) => r.method === 'v60' && r.step === 'pour_slowly');
    if (request === undefined) throw new Error('no such request');
    expect(check(request, answer)).toEqual({ ok: false, rule: 'other_step' });
  });

  it.each([
    ['en', 'v60', 'pour_slowly', 'How many beans?', 'You should heat the water in the kettle first and then grind the beans.'],
    ['en', 'v60', 'pour_slowly', 'How should it taste?', 'You should heat the water in the kettle first and then wait for it.'],
    ['en', 'french_press', 'wait', 'How many beans do I need for this?', 'You should warm the press first and then stir the coffee well.'],
    ['en', 'cold_brew', 'steep', 'Do these beans taste good?', 'You should grind the beans coarse first and then add the water to it.'],
    ['en', 'v60', 'pour_slowly', 'Why is it so bitter?', 'You should heat the water in the kettle first and then rinse the filter.'],
    ['en', 'v60', 'pour_slowly', 'Is fresh water important here?', 'Then you wait for the drain and serve it straight away from the pot.'],
    ['de', 'v60', 'pour_slowly', 'Wie viele Bohnen brauche ich?', 'Du solltest zuerst das Wasser erhitzen und dann die Bohnen mahlen.'],
    ['de', 'v60', 'pour_slowly', 'Wie soll das schmecken?', 'Du solltest zuerst das Wasser erhitzen und dann den Filter spülen.'],
    ['de', 'french_press', 'wait', 'Sind das gute Bohnen?', 'Du solltest zuerst die Kanne wärmen und dann den Kaffee gut umrühren.'],
  ] as const)('a %s question at %s %s that mentions beans or taste (%j) does not let the answer prepare another step', (language, method, step, question, answer) => {
    const request = requests(language, question).find((r) => r.method === method && r.step === step);
    if (request === undefined) throw new Error('no such request');
    expect(check(request, answer)).toEqual({ ok: false, rule: 'other_step' });
  });

  it.each([
    ['de', 'Ist das erfrischend?'],
    ['de', 'Was ist die Ablagerung in der Kanne?'],
    ['de', 'Was tröstet mich?'],
    ['en', 'How many beans?'],
    ['en', 'Is fresh water important?'],
  ] as const)('reads no subject in the %s question %j', (language, question) => {
    expect(askedSubjects([question], language)).toEqual([]);
  });

  it('counts an earlier question, so a follow-up keeps the subject', () => {
    const request = requests('en', 'And why is that?').find((r) => r.method === 'v60' && r.step === 'pour_slowly');
    if (request === undefined) throw new Error('no such request');
    const answer = 'Because the beans are heated longer in roasting.';
    expect(check(request, answer)).toEqual({ ok: false, rule: 'other_step' });
    expect(check(request, answer, ['What color should the beans be?'])).toMatchObject({ ok: true });
  });

  it('is in the evaluation in both languages, and accepts no refusal', () => {
    const cases = BREW_CASES.filter((c) => c.id.startsWith('brew-question-general-'));
    for (const language of ['en', 'de'] as const) expect(cases.filter((c) => c.request.language === language).length).toBeGreaterThanOrEqual(5);
    for (const { id, refusalOk } of cases) expect(refusalOk, id).toBeUndefined();
  });
});
