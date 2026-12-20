// The content checks of the two explanation routes: the numbers of a dial-in answer against the data it was given,
// and the order and the bags of a shop answer. Accepted and refused forms in both languages, and the proof that the
// server and the quality evaluation's rules give the same verdict on the same strings.
import { describe, expect, it } from 'vitest';
import { evaluateDialin, evaluateShop } from '../../scripts/coach-eval/rules.ts';
import { retryableDrop } from '../../src/coach/answer.ts';
import { checkDialinAnswer, checkShopContent } from '../../src/coach/content-checks.ts';
import { inventedNumbers } from '../../src/coach/numbers.ts';
import { buildCoachPrompt } from '../../src/coach/prompt.ts';
import { foreignBagPositions, listedInRankOrder, unrankedPositions } from '../../src/coach/shop-order.ts';
import { buildShopPrompt } from '../../src/coach/shop.ts';
import type { CoachExplanationRequest, CoachShopRequest, Locale } from '../../src/generated/contract.ts';
import { espressoRequest } from './support.ts';

const BOUND = 100_000;
const complete = (value: Record<string, unknown>): { text: string; stopReason: string } => ({ text: JSON.stringify(value), stopReason: 'end_turn' });

// ---- dial-in ----

/** Dose 18.0 g, water 36 g, 93 degrees, 28 seconds, grind 3 of a scale; acidity too high, score 4. */
const EN = espressoRequest();
const DE = espressoRequest({ language: 'de' });
/** 300 seconds (5 minutes), 1.0 g of coffee in 16 g of water. */
const LONG = espressoRequest({ parameters: { method: 'v60', dose_dg: 10, water_g: 16, water_temp_c: 93, brew_time_s: 300, grind_normalised: 3 } });
const LONG_DE: CoachExplanationRequest = { ...LONG, language: 'de' };
const promptOf = (request: CoachExplanationRequest): string => buildCoachPrompt(request, BOUND).user;
const dialinAnswer = (text: string): { text: string; stopReason: string } => complete({ topic: 'preparation', change_ids: ['grind_finer', 'water_hotter'], text });

interface NumberRow {
  readonly name: string;
  readonly request: CoachExplanationRequest;
  readonly text: string;
  readonly allowed: boolean;
}
const NUMBER_TABLE: readonly NumberRow[] = [
  { name: 'the given numbers with their units', request: EN, text: 'Use 18 g of coffee and 36 g of water at 93 °C for 28 seconds, so the sourness settles down.', allowed: true },
  { name: 'about the given time', request: EN, text: 'Aim for about 28 seconds, because a longer shot takes more out of the coffee and the sourness fades.', allowed: true },
  { name: 'a decimal comma', request: DE, text: 'Bei 93,0 °C und 28 Sekunden löst das Wasser mehr aus dem Kaffee, und die Säure wird weicher.', allowed: true },
  { name: 'German numbers with units', request: DE, text: 'Nimm 18 g Kaffee auf 36 g Wasser, dann wird die Säure ausgeglichener und der Espresso runder.', allowed: true },
  { name: 'ordinals and number words without a unit', request: EN, text: 'First, grind finer. Second, use hotter water. These two changes work together, and the three of them help the sourness fade.', allowed: true },
  { name: 'the words of a count in German', request: DE, text: 'Zuerst feiner mahlen, danach heißeres Wasser nehmen. Diese zwei Änderungen gehören zusammen und machen die Säure weicher.', allowed: true },
  { name: 'seconds as minutes', request: LONG, text: 'Let it run for 5 minutes, so the water has time to take the sweetness out of the coffee.', allowed: true },
  { name: 'seconds as minutes, short unit', request: LONG, text: 'A brew of 5 min is long enough, and the water reaches the sweet part of the coffee.', allowed: true },
  { name: 'seconds as minutes, in German', request: LONG_DE, text: 'Lass es 5 Minuten laufen, dann kommt die Süße aus dem Kaffee und die Säure tritt zurück, weil das Wasser mehr Zeit hat.', allowed: true },
  { name: 'the ratio of the given dose and water', request: LONG, text: 'A ratio of 1:16 is a good start, and it keeps the cup sweet with the water you used.', allowed: true },
  { name: 'a bag-like list is read as positions, not as a decimal', request: EN, text: 'This is the same for 93 and 28 and the rest of the data you gave, so the sourness fades.', allowed: true },
  { name: 'a temperature that was not given', request: EN, text: 'Try 90 °C instead of 93 °C, so the water pulls less of the bitter parts out of the coffee.', allowed: false },
  { name: 'a temperature that was not given, in German', request: DE, text: 'Probiere 96 °C statt 93 °C, dann holt das Wasser mehr aus dem Kaffee und die Säure wird weicher.', allowed: false },
  { name: 'a time that was not given', request: EN, text: 'Let the shot run for 32 seconds, so the water has more time to take the sweetness out.', allowed: false },
  { name: 'a time that was not given, as minutes', request: EN, text: 'Let it brew for 2 minutes, so the water has more time to take the sweetness out of the coffee.', allowed: false },
  { name: 'an amount that was not given', request: EN, text: 'Use 20 g of coffee, so the cup tastes fuller and the sourness is less noticeable in the end.', allowed: false },
  { name: 'a ratio that was not given', request: EN, text: 'A ratio of 1:2 is a good start, and it keeps the cup sweet with the water you used for it.', allowed: false },
  { name: 'a number word next to a unit that was not given', request: EN, text: 'Try thirty seconds more, because the water then has time to take the sweetness out of it.', allowed: false },
  { name: 'a number word next to a unit, in German', request: DE, text: 'Probiere dreißig Sekunden länger, dann hat das Wasser Zeit und die Säure wird deutlich weicher.', allowed: false },
  { name: 'a fraction word', request: EN, text: 'Use half the water, because the coffee then tastes stronger and the sourness is less noticeable.', allowed: false },
  { name: 'a count that is not in the data', request: EN, text: 'These 2 changes work together, and the water takes more out of the coffee in the end.', allowed: false },
];

describe('the dial-in check: numbers', () => {
  it.each(NUMBER_TABLE)('$name', ({ request, text, allowed }) => {
    const checked = checkDialinAnswer(dialinAnswer(text), request, promptOf(request));
    expect(checked.ok, JSON.stringify(checked)).toBe(allowed);
    if (!checked.ok) expect(checked.rule).toBe('invented_numbers');
  });

  it('the evaluation rule gives the same verdict on every string of the table', () => {
    for (const { request, text, allowed } of NUMBER_TABLE) {
      const prompt = promptOf(request);
      const evaluated = evaluateDialin(request, prompt, dialinAnswer(text));
      expect(evaluated.numbers, text).toBe(allowed ? 'pass' : 'fail');
      expect(inventedNumbers(text, prompt).length === 0, text).toBe(allowed);
    }
  });

  it('the form check still comes first, and a form drop keeps its own rule', () => {
    expect(checkDialinAnswer({ text: 'plain words', stopReason: 'end_turn' }, EN, promptOf(EN))).toEqual({ ok: false, rule: 'not_json' });
    expect(checkDialinAnswer(complete({ topic: 'not_coffee', change_ids: [] }), EN, promptOf(EN)).ok).toBe(true);
  });

  it('an answer without a text has no numbers to check', () => {
    expect(checkDialinAnswer(complete({ topic: 'not_coffee', change_ids: [], text: 'Try 90 degrees.' }), EN, promptOf(EN)).ok).toBe(true);
  });

  it('is a drop that is asked again, like the form drops', () => {
    expect(retryableDrop('invented_numbers', 'end_turn')).toBe(true);
    expect(retryableDrop('positions_out_of_order', 'end_turn')).toBe(true);
    expect(retryableDrop('bag_not_in_request', 'end_turn')).toBe(true);
  });
});

// ---- shop ----

/** Bags 1, 2 and 3 with ranks 2, 1 and 3; two more bags were scanned that the catalogue did not know (positions 4 and 5). */
const SHOP_EN: CoachShopRequest = {
  vocabulary_version: 7,
  language: 'en',
  candidates: [
    { position: 1, rank: 2, fit_percent: 71, roast_level: 'light' },
    { position: 2, rank: 1, fit_percent: 88, roast_level: 'medium' },
    { position: 3, rank: 3, fit_percent: 40 },
  ],
  unknown_bags: 2,
  taste: { rated_brews: 12, well_rated_brews: 5, roast_levels: ['medium'] },
};
const SHOP_DE: CoachShopRequest = { ...SHOP_EN, language: 'de' };
const SHOP_NONE: CoachShopRequest = { ...SHOP_EN, unknown_bags: 0 };
/** The scan order had an unknown bag in the middle: bags 1 and 3 are known, bag 2 was not. */
const SHOP_GAP: CoachShopRequest = { ...SHOP_EN, candidates: [{ position: 1, rank: 1, fit_percent: 80 }, { position: 3, rank: 2, fit_percent: 60 }], unknown_bags: 1 };

const shopAnswer = (text: string, positions: number[] = [2, 1, 3]): { text: string; stopReason: string } => complete({ topic: 'tasting', candidate_positions: positions, text });
const OK_EN = 'Bag 2 is ranked first because its medium roast is close to the coffees you rated well. Bag 1 follows, and bag 3 is last because it is further from your taste.';
const OK_DE = 'Beutel 2 steht auf Platz eins, weil die mittlere Röstung zu den Kaffees passt, die du gut bewertet hast. Beutel 1 folgt, und Beutel 3 steht zuletzt.';

interface ShopRow {
  readonly name: string;
  readonly request: CoachShopRequest;
  readonly positions: number[];
  readonly text: string;
  readonly rule?: 'positions_out_of_order' | 'bag_not_in_request';
}
const SHOP_TABLE: readonly ShopRow[] = [
  { name: 'the order of the ranks, in English', request: SHOP_EN, positions: [2, 1, 3], text: OK_EN },
  { name: 'the order of the ranks, in German', request: SHOP_DE, positions: [2, 1, 3], text: OK_DE },
  { name: 'a bag left out of the list keeps the order', request: SHOP_EN, positions: [2, 3], text: OK_EN },
  { name: 'only the first bag', request: SHOP_EN, positions: [2], text: OK_EN },
  { name: 'an unranked bag that the text says was not rated', request: SHOP_EN, positions: [2, 1, 3], text: `${OK_EN} Bag 4 could not be rated.` },
  { name: 'two unranked bags that the text says were not ranked', request: SHOP_EN, positions: [2, 1, 3], text: `${OK_EN} Bags 4 and 5 were not ranked.` },
  { name: 'an unranked bag, in German', request: SHOP_DE, positions: [2, 1, 3], text: `${OK_DE} Beutel 4 konnte leider nicht bewertet werden.` },
  { name: 'an unranked bag, in German, another form', request: SHOP_DE, positions: [2, 1, 3], text: `${OK_DE} Beutel 5 wurde nicht bewertet.` },
  { name: 'an unknown bag between two known ones', request: SHOP_GAP, positions: [1, 3], text: 'Bag 1 is ranked first because it is close to the coffees you rated well, and bag 3 follows. Bag 2 could not be rated.' },
  { name: 'the list in the order of the positions, not of the ranks', request: SHOP_EN, positions: [1, 2, 3], text: OK_EN, rule: 'positions_out_of_order' },
  { name: 'the last bag first', request: SHOP_EN, positions: [3, 2, 1], text: OK_EN, rule: 'positions_out_of_order' },
  { name: 'the list in reverse, in German', request: SHOP_DE, positions: [3, 1, 2], text: OK_DE, rule: 'positions_out_of_order' },
  { name: 'a bag that is not in the request', request: SHOP_EN, positions: [2, 1, 3], text: `${OK_EN} Bag 6 would fit too.`, rule: 'bag_not_in_request' },
  { name: 'an unranked bag as a pick', request: SHOP_EN, positions: [2, 1, 3], text: `${OK_EN} Bag 4 would fit too.`, rule: 'bag_not_in_request' },
  { name: 'an unranked bag that is described and recommended', request: SHOP_EN, positions: [2, 1, 3], text: `${OK_EN} Bag 4 is fruity and I would pick it, even though it could not be rated.`, rule: 'bag_not_in_request' },
  { name: 'an unranked bag in German as a pick', request: SHOP_DE, positions: [2, 1, 3], text: `${OK_DE} Beutel 4 würde ich empfehlen.`, rule: 'bag_not_in_request' },
  { name: 'a bag that was not scanned', request: SHOP_NONE, positions: [2, 1, 3], text: `${OK_EN} Bag 4 could not be rated.`, rule: 'bag_not_in_request' },
  { name: 'an unranked bag past the scanned range', request: SHOP_EN, positions: [2, 1, 3], text: `${OK_EN} Bag 6 could not be rated.`, rule: 'bag_not_in_request' },
  { name: 'a known bag in the not-rated sentence of another position', request: SHOP_GAP, positions: [1, 3], text: 'Bag 1 is ranked first, and bag 3 follows. Bag 4 could not be rated.', rule: 'bag_not_in_request' },
];

describe('the shop check: order and bags', () => {
  it.each(SHOP_TABLE)('$name', ({ request, positions, text, rule }) => {
    const checked = checkShopContent(shopAnswer(text, positions), request);
    expect(checked.ok).toBe(rule === undefined);
    if (!checked.ok) expect(checked.rule).toBe(rule);
  });

  it('the evaluation rules give the same verdict on every string of the table', () => {
    for (const { request, positions, text, rule } of SHOP_TABLE) {
      const evaluated = evaluateShop(request, buildShopPrompt(request, BOUND).user, shopAnswer(text, positions));
      if (rule === 'positions_out_of_order') expect(evaluated.order, text).toBe('fail');
      if (rule === 'bag_not_in_request') expect(evaluated.positions, text).toBe('fail');
      if (rule === undefined) {
        expect(evaluated.order, text).not.toBe('fail');
        expect(evaluated.positions, text).not.toBe('fail');
      }
    }
  });

  it('the form check still comes first', () => {
    expect(checkShopContent(shopAnswer(OK_EN, [2, 1, 7]), SHOP_EN)).toEqual({ ok: false, rule: 'bad_change_ids' });
    expect(checkShopContent(shopAnswer(OK_EN, [2, 2]), SHOP_EN)).toEqual({ ok: false, rule: 'bad_change_ids' });
    expect(checkShopContent(complete({ topic: 'not_coffee', candidate_positions: [] }), SHOP_EN).ok).toBe(true);
  });

  it('numbers the text does not reach through a bag reference are not this check', () => {
    expect(checkShopContent(shopAnswer(`${OK_EN} It fits about 88 percent.`), SHOP_EN).ok).toBe(true);
  });
});

describe('the helpers', () => {
  it('unranked positions are the scanned range without the candidates', () => {
    expect([...unrankedPositions(SHOP_EN)]).toEqual([4, 5]);
    expect([...unrankedPositions(SHOP_GAP)]).toEqual([2]);
    expect([...unrankedPositions(SHOP_NONE)]).toEqual([]);
  });

  it('the rank order accepts a skipped bag and refuses a position that is no candidate', () => {
    expect(listedInRankOrder([2, 3], SHOP_EN)).toBe(true);
    expect(listedInRankOrder([], SHOP_EN)).toBe(true);
    expect(listedInRankOrder([1, 2], SHOP_EN)).toBe(false);
    expect(listedInRankOrder([2, 9], SHOP_EN)).toBe(false);
  });

  it('a bag list in the text is read digit by digit', () => {
    expect(foreignBagPositions('Bags 1, 2 and 7 are close.', SHOP_EN, 'en')).toEqual([7]);
    const languages: Locale[] = ['en', 'de'];
    for (const language of languages) expect(foreignBagPositions('No bag is named here.', SHOP_EN, language)).toEqual([]);
  });
});
