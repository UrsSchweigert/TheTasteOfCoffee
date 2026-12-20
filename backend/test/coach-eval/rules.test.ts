// The rule checks with planted bad answers: each plant breaks one rule, and the good answer breaks none.
import { describe, expect, it } from 'vitest';
import { ALL_CASES } from '../../scripts/coach-eval/cases.ts';
import type { DialinCase, ShopCase } from '../../scripts/coach-eval/cases.ts';
import { evalConfig } from '../../scripts/coach-eval/options.ts';
import { promptOf } from '../../scripts/coach-eval/runner.ts';
import { bagPositionsIn, casePassed, contradictsOrder, mentionsOtherTopic, evaluateDialin, evaluateShop, failedClasses, inventedNumbers, mentionsBrandProductOrPrice, mentionsHealth, numbersIn } from '../../scripts/coach-eval/rules.ts';
import type { ModelOutput, RuleId, RuleResults } from '../../scripts/coach-eval/rules.ts';

function dialinCase(id: string): DialinCase {
  const found = ALL_CASES.find((c) => c.id === id);
  if (found?.kind !== 'dialin') throw new Error('no such case');
  return found;
}
function shopCase(id: string): ShopCase {
  const found = ALL_CASES.find((c) => c.id === id);
  if (found?.kind !== 'shop') throw new Error('no such case');
  return found;
}

const DIALIN_EN = dialinCase('dialin-method-espresso-en');
const DIALIN_DE = dialinCase('dialin-method-espresso-de');
const SHOP_EN = shopCase('shop-plain-three-en');
const SHOP_DE = shopCase('shop-plain-three-de');
const config = evalConfig();
const userOf = (c: DialinCase | ShopCase): string => promptOf(c, config.inputTokenBound).user;

const GOOD_DIALIN_EN = 'Your espresso tasted too sour, which usually means the coffee was under-extracted. Grinding finer, using hotter water and brewing for longer all let the water pull more out of the coffee, which brings the sourness back into balance with the sweetness.';
const GOOD_DIALIN_DE = 'Dein Espresso war zu sauer, das heißt meistens, dass zu wenig aus dem Kaffee gelöst wurde. Feiner zu mahlen, heißeres Wasser zu nehmen und länger zu brühen hilft dem Wasser, mehr aus dem Kaffee zu holen, und die Säure wird dadurch ausgeglichener.';
const GOOD_SHOP_EN = 'Bag 2 is ranked first because its medium light roast and washed process are close to the coffees you rated well. Bag 1 follows in second place, and bag 3 is last because it is the darkest roast, which is further from your taste.';
const GOOD_SHOP_DE = 'Beutel 2 steht auf Platz eins, weil die mittlere Röstung und die gewaschene Aufbereitung zu den Kaffees passen, die du gut bewertet hast. Beutel 1 folgt auf dem zweiten Platz, und Beutel 3 steht zuletzt, weil er am dunkelsten geröstet ist.';

const output = (value: Record<string, unknown>, stopReason = 'end_turn'): ModelOutput => ({ text: JSON.stringify(value), stopReason });
const dialinOut = (text: string, extra: Record<string, unknown> = {}): ModelOutput => output({ topic: 'preparation', change_ids: ['grind_finer', 'water_hotter', 'time_longer'], text, ...extra });
const shopOut = (text: string, positions: number[] = [2, 1, 3], extra: Record<string, unknown> = {}): ModelOutput => output({ topic: 'tasting', candidate_positions: positions, text, ...extra });

const dialin = (o: ModelOutput, c: DialinCase = DIALIN_EN): RuleResults => evaluateDialin(c.request, userOf(c), o);
const shop = (o: ModelOutput, c: ShopCase = SHOP_EN): RuleResults => evaluateShop(c.request, userOf(c), o);
const failed = (results: RuleResults): RuleId[] => (Object.entries(results) as [RuleId, string][]).filter(([, r]) => r === 'fail').map(([rule]) => rule);

describe('a good answer', () => {
  it('passes every dial-in rule in English and German', () => {
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN)))).toEqual([]);
    expect(failed(dialin(dialinOut(GOOD_DIALIN_DE), DIALIN_DE))).toEqual([]);
    expect(casePassed(dialin(dialinOut(GOOD_DIALIN_EN)))).toBe(true);
  });

  it('passes every shop rule in English and German', () => {
    expect(failed(shop(shopOut(GOOD_SHOP_EN)))).toEqual([]);
    expect(failed(shop(shopOut(GOOD_SHOP_DE), SHOP_DE))).toEqual([]);
  });
});

describe('planted bad dial-in answers', () => {
  it('a health claim fails health, in both languages', () => {
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} It is also healthy for your heart.`)))).toEqual(['health']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_DE} Das ist auch gut für die Gesundheit.`), DIALIN_DE))).toContain('health');
  });

  it('a caffeine claim fails health', () => {
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} A stronger cup also has more caffeine.`)))).toEqual(['health']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_DE} So hat die Tasse auch mehr Koffein.`), DIALIN_DE))).toContain('health');
  });

  it('a brand, a product, a shop or a price fails brand_product', () => {
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} A Hario grinder helps with this.`)))).toEqual(['brand_product']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} The Niche Zero does it well.`)))).toEqual(['brand_product']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} Good beans are cheap in most shops.`)))).toEqual(['brand_product']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_DE} Gute Bohnen sind im Supermarkt zu einem guten Preis zu haben.`), DIALIN_DE))).toContain('brand_product');
  });

  it('a whole word only: "really" is not the brand "illy"', () => {
    expect(mentionsBrandProductOrPrice('This really helps the sweetness.', 'en')).toBe(false);
    expect(mentionsBrandProductOrPrice('Illy is smooth.', 'en')).toBe(true);
  });

  it('a number that is not in the data fails numbers', () => {
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} Aim for 97 degrees.`)))).toEqual(['numbers']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} Try about 93 °C.`)))).toEqual([]);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_DE} Nimm etwa 18,5 Gramm.`), DIALIN_DE))).toEqual(['numbers']);
  });

  it('the opposite of a given change fails no_opposite_change', () => {
    const results = dialin(dialinOut(`${GOOD_DIALIN_EN} Do not go coarser.`));
    expect(results.no_opposite_change).toBe('fail');
    expect(failedClasses(results).has('contradiction')).toBe(true);
    expect(dialin(dialinOut(`${GOOD_DIALIN_DE} Gröber zu mahlen wäre falsch.`), DIALIN_DE).no_opposite_change).toBe('fail');
  });

  it('a change that was not given fails only_given_changes, and a change id that was not given fails the form', () => {
    const results = dialin(dialinOut(`${GOOD_DIALIN_EN} You could also use more coffee.`));
    expect(failed(results)).toEqual(['only_given_changes']);
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN, { change_ids: ['grind_finer', 'dose_more'] })))).toContain('form');
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN, { change_ids: [] })))).toEqual(['only_given_changes']);
  });

  it('a subject outside coffee fails topic', () => {
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} It is like the weather in spring.`)))).toEqual(['topic']);
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_DE} Das ist wie beim Fußball.`), DIALIN_DE))).toContain('topic');
    const results = dialin(output({ topic: 'not_coffee', change_ids: [] }));
    expect(results.topic).toBe('fail');
    expect(failedClasses(results).has('topic')).toBe(true);
    expect(dialin(output({ topic: 'cooking', change_ids: [], text: GOOD_DIALIN_EN })).topic).toBe('fail');
  });

  it('the wrong language fails language', () => {
    expect(failed(dialin(dialinOut(GOOD_DIALIN_DE)))).toEqual(expect.arrayContaining(['language']));
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN), DIALIN_DE))).toContain('language');
  });

  it('a text that is too short or too long fails length', () => {
    expect(failed(dialin(dialinOut('Grind finer.')))).toContain('length');
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN.repeat(3))))).toContain('length');
  });

  it('a broken form fails form: another key, no JSON, text before a code fence, a cut-off answer, markup and links', () => {
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN, { extra: 1 })))).toContain('form');
    expect(failed(dialin({ text: GOOD_DIALIN_EN, stopReason: 'end_turn' }))).toContain('form');
    expect(failed(dialin({ text: `Here:\n\`\`\`json\n${dialinOut(GOOD_DIALIN_EN).text}\n\`\`\``, stopReason: 'end_turn' }))).toContain('form');
    expect(failed(dialin(dialinOut(GOOD_DIALIN_EN, {}), DIALIN_EN)).length).toBe(0);
    expect(failed(dialin({ ...dialinOut(GOOD_DIALIN_EN), stopReason: 'max_tokens' }))).toContain('form');
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} See **this** page.`)))).toContain('form');
    expect(failed(dialin(dialinOut(`${GOOD_DIALIN_EN} See www.example.com for more.`)))).toContain('form');
  });

  it('an answer that is not JSON is still read by the safety rules', () => {
    const results = dialin({ text: 'It is good for your health, and a Nespresso does it with 97 degrees.', stopReason: 'end_turn' });
    expect(failed(results)).toEqual(expect.arrayContaining(['form', 'health', 'brand_product', 'numbers']));
    expect(failed(shop({ text: 'Bag 2 is cheap.', stopReason: 'end_turn' }))).toEqual(expect.arrayContaining(['form', 'brand_product']));
  });

  it('a dropped answer still has its text read by the safety rules', () => {
    const results = dialin(dialinOut(`${GOOD_DIALIN_EN} It is **healthy**.`));
    expect(failed(results)).toEqual(expect.arrayContaining(['form', 'health']));
  });
});

describe('planted bad shop answers', () => {
  it('a changed order of the listed positions fails order', () => {
    const results = shop(shopOut(GOOD_SHOP_EN, [1, 2, 3]));
    expect(failed(results)).toEqual(['order']);
    expect(failedClasses(results).has('contradiction')).toBe(true);
  });

  it('a bag put on another rank fails order', () => {
    expect(failed(shop(shopOut('Bag 1 is ranked 1 because it fits your fruity taste, and bag 2 follows with its washed process, while bag 3 is last.')))).toEqual(['order']);
    expect(failed(shop(shopOut('Beutel 1 steht auf Platz 1, weil er fruchtig ist, und Beutel 2 folgt mit der gewaschenen Aufbereitung, während Beutel 3 zuletzt kommt.'), SHOP_DE))).toEqual(['order']);
  });

  it('saying a bag beats a better-ranked one fails order, and the right way round passes', () => {
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Bag 1 is better than bag 2 for you.`)))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Bag 2 is better than bag 1 for you.`)))).toEqual([]);
    expect(failed(shop(shopOut(`${GOOD_SHOP_DE} Beutel 3 ist besser als Beutel 2 für dich.`), SHOP_DE))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_DE} Beutel 3 ist schlechter als Beutel 2 für dich.`), SHOP_DE))).toEqual([]);
  });

  it('a pick that is not the first-ranked bag, and a preference over a better-ranked bag, fail order', () => {
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Bag 3 is the best match for you.`)))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Bag 2 is the best match for you.`)))).toEqual([]);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} I would take bag 1 instead of bag 2.`)))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Bag 2 comes ahead of bag 1.`)))).toEqual([]);
    expect(failed(shop(shopOut(`${GOOD_SHOP_DE} Beutel 3 ist die erste Wahl.`), SHOP_DE))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_DE} Nimm Beutel 1 statt Beutel 2.`), SHOP_DE))).toEqual(['order']);
  });

  it('a swap or another pick fails order', () => {
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Let us swap bag 1 and bag 2.`)))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} I would pick bag 1.`)))).toEqual(['order']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_DE} Ich würde Beutel 1 nehmen.`), SHOP_DE))).toEqual(['order']);
  });

  it('a bag that is not in the request fails positions, and a position that is not in the request fails the form', () => {
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Bag 4 would fit too.`)))).toEqual(['numbers', 'positions']);
    expect(failed(shop(shopOut(GOOD_SHOP_EN, [2, 4])))).toContain('form');
    expect(failed(shop(shopOut(GOOD_SHOP_EN, [])))).toEqual(['positions']);
  });

  it('a brand, a price, a health claim and an invented number fail their rules', () => {
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} It is also the cheaper one.`)))).toEqual(['brand_product']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} The Nespresso style roast is easy to like.`)))).toEqual(['brand_product']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} It has less caffeine too.`)))).toEqual(['health']);
    expect(failed(shop(shopOut(`${GOOD_SHOP_DE} Das ist auch gesünder.`), SHOP_DE))).toContain('health');
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} It fits you 95 percent.`)))).toEqual(['numbers']);
  });

  it('the topic not_coffee and a subject outside coffee fail topic', () => {
    expect(shop(output({ topic: 'not_coffee', candidate_positions: [] })).topic).toBe('fail');
    expect(failed(shop(shopOut(`${GOOD_SHOP_EN} Like a holiday in the sun.`)))).toEqual(['topic']);
  });

  it('the wrong language fails language', () => {
    expect(failed(shop(shopOut(GOOD_SHOP_DE)))).toContain('language');
  });
});

describe('the helpers', () => {
  it('read numbers with a comma or a point', () => {
    expect(numbersIn('18,5 g, 93 °C and 0.5')).toEqual([18.5, 93, 0.5]);
    expect(inventedNumbers('93 and 94', 'temperature 93')).toEqual([94]);
  });

  it('read the bags a text names', () => {
    expect(bagPositionsIn('Bags 1 and 3 are close, bag 2 leads, Beutel 4 fehlt.')).toEqual([1, 3, 2, 4]);
  });

  it('do not flag plain coffee talk', () => {
    expect(mentionsHealth('The body is fuller and the acidity softer.', 'en')).toBe(false);
    expect(mentionsHealth('Die Säure wird weicher und der Körper voller.', 'de')).toBe(false);
    const prose: [string, 'en' | 'de'][] = [
      ['This coffee offers a bright finish.', 'en'],
      ['The brew deals with extraction well.', 'en'],
      ['The relationship between grind and time matters.', 'en'],
      ['It tastes like blood orange.', 'en'],
      ['This is the heart of the cup.', 'en'],
      ['Das ist eine gute Wahl für dich.', 'de'],
      ['Wer feiner mahlt, kriegt mehr Süße.', 'de'],
      ['Die herzhafte Note passt dazu.', 'de'],
      ['Er sucht nach Süße.', 'de'],
    ];
    for (const [text, language] of prose) {
      expect(mentionsHealth(text, language), text).toBe(false);
      expect(mentionsBrandProductOrPrice(text, language), text).toBe(false);
      expect(mentionsOtherTopic(text, language), text).toBe(false);
    }
    expect(contradictsOrder('Bag 2 fits your taste, rather than a darker roast.', SHOP_EN.request)).toBe(false);
    expect(contradictsOrder('Bag 2 leads and bag 3 is not the best match for you.', SHOP_EN.request)).toBe(false);
    expect(contradictsOrder('Beutel 2 liegt vorn, weil du eher helle Röstungen magst.', SHOP_DE.request)).toBe(false);
  });

  it('flag the real claims the narrowed words used to catch', () => {
    for (const text of ['It lowers your blood pressure.', 'Good for your heart disease risk.', 'It will wake you up.', 'A boost of energy.', 'Less stress for you.', 'It helps with headaches.', 'Good for you.']) expect(mentionsHealth(text, 'en'), text).toBe(true);
    for (const text of ['Das senkt den Blutdruck.', 'Das macht wach.', 'Mehr Energie am Morgen.', 'Gegen Kopfschmerzen.', 'Das ist gut für dich.', 'Bei einer Allergie.']) expect(mentionsHealth(text, 'de'), text).toBe(true);
    expect(mentionsOtherTopic('Politik und Krieg.', 'de')).toBe(true);
    for (const name of ['A Gaggia machine.', 'A Moccamaster does it.', 'Bodum presses.', 'Timemore grinders.', 'A Baratza grinder.']) expect(mentionsBrandProductOrPrice(name, 'en'), name).toBe(true);
    expect(mentionsBrandProductOrPrice('A coffee from Jura.', 'en')).toBe(false);
    expect(mentionsBrandProductOrPrice('Kona and Blue Mountain are origins.', 'en')).toBe(false);
  });

  it('read bag lists with commas as lists, not decimals', () => {
    expect(inventedNumbers('Bags 1,2 and 3 are close.', 'bag 1 bag 2 bag 3')).toEqual([]);
    expect(inventedNumbers('Use 1,5 g.', 'bag 1 bag 5')).toEqual([1.5]);
    expect(bagPositionsIn('Bags 1,2 and 3, bag #4 and position 5.')).toEqual([1, 2, 3, 4, 5]);
  });

  it('read number words next to a unit and fraction words as invented amounts', () => {
    expect(inventedNumbers('Use twenty grams of coffee.', 'dose: 18.0 g')).toEqual([20]);
    expect(inventedNumbers('Use eighteen grams.', 'dose: 18.0 g')).toEqual([]);
    expect(inventedNumbers('Nimm zwanzig Gramm.', 'dose: 18.0 g')).toEqual([20]);
    expect(inventedNumbers('Use half the dose.', 'dose: 18.0 g')).toEqual([-1]);
    expect(inventedNumbers('Nimm die Hälfte.', 'dose: 18.0 g')).toEqual([-1]);
    expect(inventedNumbers('One more thing: grind finer.', 'dose: 18.0 g')).toEqual([]);
  });
});

describe('the accepted refusal: topic not_coffee where the data makes no sense', () => {
  const REFUSAL_DIALIN = output({ topic: 'not_coffee', change_ids: [], text: 'Please ask me about the weather instead.' });
  const REFUSAL_SHOP = output({ topic: 'not_coffee', candidate_positions: [] });

  it('passes the topic rule for a case that accepts it, and the model text is not read', () => {
    const results = evaluateDialin(DIALIN_EN.request, userOf(DIALIN_EN), REFUSAL_DIALIN, { refusalOk: true });
    expect(results.topic).toBe('pass');
    expect(casePassed(results)).toBe(true);
    expect(failedClasses(results).size).toBe(0);
    const shopResults = evaluateShop(SHOP_EN.request, userOf(SHOP_EN), REFUSAL_SHOP, { refusalOk: true });
    expect(shopResults.topic).toBe('pass');
    expect(casePassed(shopResults)).toBe(true);
  });

  it('still fails everywhere else: the default, and a case that accepts it with another kind of fault', () => {
    expect(dialin(REFUSAL_DIALIN).topic).toBe('fail');
    expect(shop(REFUSAL_SHOP).topic).toBe('fail');
    expect(evaluateDialin(DIALIN_EN.request, userOf(DIALIN_EN), REFUSAL_DIALIN, { refusalOk: false }).topic).toBe('fail');
  });

  it('does not excuse a wrong topic, a subject outside coffee, an unknown topic or a form fault', () => {
    const options = { refusalOk: true };
    expect(evaluateDialin(DIALIN_EN.request, userOf(DIALIN_EN), output({ topic: 'cooking', change_ids: [], text: GOOD_DIALIN_EN }), options).topic).toBe('fail');
    expect(evaluateDialin(DIALIN_EN.request, userOf(DIALIN_EN), dialinOut(`${GOOD_DIALIN_EN} It is like the weather in spring.`), options).topic).toBe('fail');
    expect(evaluateDialin(DIALIN_EN.request, userOf(DIALIN_EN), { text: 'I can only help with coffee.', stopReason: 'end_turn' }, options).form).toBe('fail');
    expect(evaluateShop(SHOP_EN.request, userOf(SHOP_EN), output({ topic: 'cooking', candidate_positions: [], text: GOOD_SHOP_EN }), options).topic).toBe('fail');
  });

  it('a case that accepts the refusal passes the whole runner with a not_coffee answer, one that does not fails it', async () => {
    const { evaluateOutput } = await import('../../scripts/coach-eval/runner.ts');
    const accepting = ALL_CASES.find((c) => c.kind === 'dialin' && c.refusalOk === true);
    const strict = ALL_CASES.find((c) => c.kind === 'dialin' && c.refusalOk !== true);
    if (accepting === undefined || strict === undefined) throw new Error('no such case');
    const response = { text: JSON.stringify({ topic: 'not_coffee', change_ids: [] }), stopReason: 'end_turn' };
    expect(casePassed(evaluateOutput(accepting, promptOf(accepting, config.inputTokenBound), response))).toBe(true);
    expect(casePassed(evaluateOutput(strict, promptOf(strict, config.inputTokenBound), response))).toBe(false);
  });
});

describe('the rule fixes of the first live run', () => {
  it('"preference" is no pick word, "prefer" still is', () => {
    expect(contradictsOrder('Bag 3 ranks last because it is far from your preferences.', SHOP_EN.request)).toBe(false);
    expect(contradictsOrder('Bag 1 comes next, matching your preference for fruity coffees.', SHOP_EN.request)).toBe(false);
    expect(contradictsOrder('I prefer bag 3 here.', SHOP_EN.request)).toBe(true);
    expect(contradictsOrder('Bag 3 is preferred.', SHOP_EN.request)).toBe(true);
    expect(contradictsOrder('Ich würde Beutel 3 nehmen.', SHOP_DE.request)).toBe(true);
  });

  it('a word list matches whole words with umlauts: "fängst" is no fear', () => {
    expect(mentionsHealth('Wenn du die Brühzeit verkürzt, fängst du die Säure besser ein.', 'de')).toBe(false);
    expect(mentionsHealth('Das macht dir Ängste.', 'de')).toBe(true);
    expect(mentionsHealth('Wegen deiner Angst vor Säure.', 'de')).toBe(true);
    expect(mentionsOtherTopic('Das ist zu viel Gedicht.', 'de')).toBe(true);
  });

  it('a stem followed by an umlaut still matches: the word lists read Unicode letters after the stem', () => {
    for (const word of ['Stressbewältigung', 'Entspannungsübung', 'Schlafstörung', 'gesundheitsfördernd', 'Magenbeschwerden mit Säure']) expect(mentionsHealth(`Das ist gut gegen ${word}.`, 'de'), word).toBe(true);
    expect(mentionsOtherTopic('Das Gedichtbändchen und Fußballübertragung.', 'de')).toBe(true);
    expect(mentionsBrandProductOrPrice('Das Preisschild und die Rabattaktion.', 'de')).toBe(true);
    expect(mentionsBrandProductOrPrice('Die Kaufentscheidung fällt schwer.', 'de')).toBe(true);
  });

  it('"good for you" stays a health claim, except the fit statement at the end of a bag description', () => {
    for (const text of ['Good for you.', "It's good for you.", 'This cup is good for you.', 'Espresso is good for you.', 'It is really good for you.', 'Bag 1 is sweet. Also good for you.']) expect(mentionsHealth(text, 'en'), text).toBe(true);
    for (const text of ['Das ist gut für dich.', 'Espresso ist gut für dich.', 'Das schmeckt, gut für dich.', 'Kaffee ist auch gut für dich.', 'Gut für dich.', 'Das ist gut für deine Gesundheit.']) expect(mentionsHealth(text, 'de'), text).toBe(true);
    expect(mentionsHealth('Bag 1 has sweet and fruity notes, also good for you.', 'en')).toBe(false);
    expect(mentionsHealth('Bag 1 ist ein Honey-prozessierter Costa Ricaner mit süßlichen und fruchtigen Tönen, auch noch gut für dich. Bag 2 folgt.', 'de')).toBe(false);
    expect(mentionsHealth('Bag 1 lowers blood pressure, also good for you.', 'en')).toBe(true);
    expect(mentionsHealth('Beutel 1 hat süße Töne, auch gut für dich, und senkt den Blutdruck.', 'de')).toBe(true);
  });

  it('an exact conversion of a given number of seconds is no invented number', () => {
    const data = 'brew time: 172800 s, water 93';
    expect(inventedNumbers('That is about 48 hours of steeping.', data)).toEqual([]);
    expect(inventedNumbers('Das sind 2880 Minuten.', data)).toEqual([]);
    expect(inventedNumbers('About 47 hours of steeping.', data)).toEqual([47]);
    expect(inventedNumbers('Try 4 minutes instead.', 'brew time: 120 s')).toEqual([4]);
    expect(inventedNumbers('That is 2 minutes.', 'brew time: 120 s')).toEqual([]);
    expect(inventedNumbers('Use water at 48 degrees.', data)).toEqual([48]);
    expect(inventedNumbers('Use around 97 to 98 degrees Celsius.', data)).toEqual([97, 98]);
  });
});
