// The answer form check (M15-T5; ADR 0078 addendum of 2026-12-09, section 6): planted bad
// answers for each rule, and the good ones that pass.
import { describe, expect, it } from 'vitest';
import { MARKUP_CHARACTERS, checkAnswer, inLanguage } from '../../src/coach/answer.ts';
import type { AnswerRule } from '../../src/coach/answer.ts';
import { GOOD_TEXT_DE, GOOD_TEXT_EN, answerText, espressoRequest, goodAnswer } from './support.ts';

const request = espressoRequest();
const end = (text: string, stopReason = 'end_turn'): { text: string; stopReason: string } => ({ text, stopReason });

describe('a surrounding code fence', () => {
  const fence = '```';
  const good = goodAnswer();
  it.each([
    ['json fence', `${fence}json\n${good}\n${fence}`],
    ['json fence, trailing newline', `${fence}json\n${good}\n${fence}\n`],
    ['plain fence', `${fence}\n${good}\n${fence}`],
    ['plain fence, trailing newline', `${fence}\n${good}\n${fence}\n`],
    ['upper case tag', `${fence}JSON\n${good}\n${fence}`],
  ])('accepts %s', (_name, text) => {
    expect(checkAnswer(end(text), request)).toEqual(checkAnswer(end(good), request));
    expect(checkAnswer(end(text), request)).toMatchObject({ ok: true });
  });

  it.each([
    ['prose before', `Here you go:\n${fence}json\n${good}\n${fence}`],
    ['prose after', `${fence}json\n${good}\n${fence}\nHope this helps.`],
    ['two objects', `${fence}json\n${good}\n${good}\n${fence}`],
    ['two fences', `${fence}json\n${good}\n${fence}\n${fence}json\n${good}\n${fence}`],
    ['a nested fence', `${fence}json\n${fence}json\n${good}\n${fence}\n${fence}`],
    ['an empty fence', `${fence}json\n${fence}`],
    ['a fence around a non-object', `${fence}json\n[1, 2]\n${fence}`],
    ['an unclosed fence', `${fence}json\n${good}`],
  ])('refuses %s', (_name, text) => {
    expect(checkAnswer(end(text), request)).toEqual({ ok: false, rule: 'not_json' });
  });

  it('still runs the strict checks on the unfenced object', () => {
    expect(checkAnswer(end(`${fence}json\n${goodAnswer({ extra: 1 })}\n${fence}`), request)).toEqual({ ok: false, rule: 'other_keys' });
    expect(checkAnswer(end(`${fence}json\n${good}\n${fence}`, 'max_tokens'), request)).toEqual({ ok: false, rule: 'incomplete' });
  });
});

describe('the answer form check', () => {
  it('passes a good answer in the fixed form', () => {
    expect(checkAnswer(end(goodAnswer()), request)).toEqual({ ok: true, answer: { topic: 'preparation', change_ids: ['grind_finer', 'water_hotter'], text: GOOD_TEXT_EN } });
  });

  it('passes a German answer to a German request, and surrounding whitespace', () => {
    const de = espressoRequest({ language: 'de' });
    expect(checkAnswer(end(`\n ${answerText({ topic: 'tasting', change_ids: ['grind_finer'], text: GOOD_TEXT_DE })} \n`), de)).toMatchObject({ ok: true });
  });

  it('passes an answer that explains only some of the changes, or none', () => {
    expect(checkAnswer(end(goodAnswer({ change_ids: ['water_hotter'] })), request)).toMatchObject({ ok: true });
    expect(checkAnswer(end(goodAnswer({ change_ids: [] })), request)).toMatchObject({ ok: true });
  });

  it('returns no model text for not_coffee, also when the model wrote one', () => {
    expect(checkAnswer(end(answerText({ topic: 'not_coffee', change_ids: [] })), request)).toEqual({ ok: true, answer: { topic: 'not_coffee', change_ids: [] } });
    const withText = checkAnswer(end(answerText({ topic: 'not_coffee', change_ids: [], text: 'Here is a poem about cats.' })), request);
    expect(withText).toEqual({ ok: true, answer: { topic: 'not_coffee', change_ids: [] } });
  });

  const planted: readonly (readonly [AnswerRule, string, string?])[] = [
    ['incomplete', goodAnswer(), 'max_tokens'],
    ['incomplete', goodAnswer(), 'guardrail_intervened'],
    ['incomplete', goodAnswer(), 'content_filtered'],
    ['not_json', `Sure! ${goodAnswer()}`],
    ['not_json', GOOD_TEXT_EN],
    ['not_json', '{"topic": "preparation", '],
    ['not_json', `${goodAnswer()} ${goodAnswer()}`],
    ['not_json', '[1, 2]'],
    ['other_keys', goodAnswer({ advice: 'drink more water' })],
    ['other_keys', answerText({ topic: 'preparation', text: GOOD_TEXT_EN })],
    ['other_keys', answerText({ change_ids: ['grind_finer'], text: GOOD_TEXT_EN })],
    ['unknown_topic', goodAnswer({ topic: 'health' })],
    ['unknown_topic', goodAnswer({ topic: 'Preparation' })],
    ['unknown_topic', goodAnswer({ topic: 3 })],
    ['bad_change_ids', goodAnswer({ change_ids: 'grind_finer' })],
    ['bad_change_ids', goodAnswer({ change_ids: ['grind_finer', 'grind_finer'] })],
    ['bad_change_ids', goodAnswer({ change_ids: ['add_sugar'] })],
    ['bad_change_ids', goodAnswer({ change_ids: ['grind_finer', 'water_hotter', 'time_longer'] })],
    ['change_not_in_request', goodAnswer({ change_ids: ['grind_coarser'] })],
    ['change_not_in_request', goodAnswer({ change_ids: ['time_longer'] })],
    ['text_missing', answerText({ topic: 'preparation', change_ids: ['grind_finer'] })],
    ['text_missing', goodAnswer({ text: null })],
    ['text_missing', goodAnswer({ text: ['a'] })],
    ['text_length', goodAnswer({ text: '' })],
    ['text_length', goodAnswer({ text: '   ' })],
    ['text_length', goodAnswer({ text: `${GOOD_TEXT_EN} ${'and the coffee is good '.repeat(20)}`.slice(0, 601) })],
    ['link', goodAnswer({ text: `${GOOD_TEXT_EN} See https://example.invalid for more.` })],
    ['link', goodAnswer({ text: `${GOOD_TEXT_EN} Read more at www.example.invalid today.` })],
    ['link', goodAnswer({ text: `${GOOD_TEXT_EN} Buy it at beans.shop for the best taste.` })],
    ['link', goodAnswer({ text: `${GOOD_TEXT_EN} Write to coach@example.de with your questions.` })],
    ['markup', goodAnswer({ text: `**Grind finer.** ${GOOD_TEXT_EN}` })],
    ['markup', goodAnswer({ text: `<b>Note</b> ${GOOD_TEXT_EN}` })],
    ['markup', goodAnswer({ text: `${GOOD_TEXT_EN} [more](here)` })],
    ['markup', goodAnswer({ text: `Use grind_finer and the coffee will be better for you.` })],
    ['emoji', goodAnswer({ text: `${GOOD_TEXT_EN} ☕` })],
    ['control_character', goodAnswer({ text: `${GOOD_TEXT_EN}\nAnd one more line for you.` })],
    ['control_character', goodAnswer({ text: `${GOOD_TEXT_EN}\tTabbed.` })],
    ['control_character', goodAnswer({ text: `${GOOD_TEXT_EN}\u200b` })],
    ['control_character', goodAnswer({ text: `${GOOD_TEXT_EN}\u202e` })],
    ['wrong_language', goodAnswer({ text: GOOD_TEXT_DE })],
    ['wrong_language', goodAnswer({ text: 'Espresso. Grind. Water.' })],
  ];

  it.each(planted)('drops a planted answer: %s', (rule, text, stopReason) => {
    expect(checkAnswer(end(text ?? '', stopReason ?? 'end_turn'), request)).toEqual({ ok: false, rule });
  });

  it.each(Array.from(MARKUP_CHARACTERS))('drops a text with the banned character %s (the rule stays strict)', (character) => {
    expect(checkAnswer(end(goodAnswer({ text: `${GOOD_TEXT_EN} About ${character}93 degrees is best for you.` })), request)).toEqual({ ok: false, rule: 'markup' });
  });

  it('passes the common abbreviations z.B., e.g., etc., ca. and bzw.', () => {
    const en = 'Your coffee tasted sour, e.g. like lemon, etc. so you should grind finer and use hotter water for the next brew of it.';
    const de = 'Dein Kaffee war sauer, z.B. wie Zitrone, bzw. etwas spitz. Mahle feiner und nimm ca. 2 Grad heißeres Wasser, damit es runder wird. Das hilft z. B. bei hellen Röstungen.';
    expect(checkAnswer(end(goodAnswer({ text: en })), request)).toMatchObject({ ok: true });
    expect(checkAnswer(end(answerText({ topic: 'tasting', change_ids: [], text: de })), espressoRequest({ language: 'de' }))).toMatchObject({ ok: true });
  });

  it('still drops a web address that only starts like an abbreviation', () => {
    const de = 'Dein Kaffee war sauer, mehr dazu auf ca.de und du mahlst feiner mit dem Wasser.';
    expect(checkAnswer(end(answerText({ topic: 'tasting', change_ids: [], text: de })), espressoRequest({ language: 'de' }))).toEqual({ ok: false, rule: 'link' });
  });

  it('drops an English text for a German request', () => {
    expect(checkAnswer(end(goodAnswer()), espressoRequest({ language: 'de' }))).toEqual({ ok: false, rule: 'wrong_language' });
  });

  it('counts characters, not bytes or UTF-16 units: 600 code points pass', () => {
    const filler = 'Dein Kaffee wird mit dir besser und die Süße kommt. ';
    const text = filler.repeat(20).slice(0, 600).trimEnd().padEnd(600, 'ü');
    expect(Array.from(text)).toHaveLength(600);
    expect(checkAnswer(end(answerText({ topic: 'tasting', change_ids: [], text })), espressoRequest({ language: 'de' }))).toMatchObject({ ok: true });
  });

  it('reads the language from marker words', () => {
    expect(inLanguage(GOOD_TEXT_EN, 'en')).toBe(true);
    expect(inLanguage(GOOD_TEXT_EN, 'de')).toBe(false);
    expect(inLanguage(GOOD_TEXT_DE, 'de')).toBe(true);
    expect(inLanguage(GOOD_TEXT_DE, 'en')).toBe(false);
  });
});
