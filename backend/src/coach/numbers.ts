// The numbers rule of a coach answer: every number in the text must be one of the numbers the model was given, or an
// exact conversion of one (ADR 0078, addendum on the server's content checks). The server's dial-in check
// (content-checks.ts) and the quality evaluation script's `numbers` rule both call this one
// module, so they cannot read a text differently.
//
// The given numbers are the numbers of the prompt's data text: the dose in grams (the request has decigrams, the
// prompt says "18.0 g"), the water, the temperature, the time in seconds, the grind and its scale, the scores and so on.
//
// Pure. Nothing here logs.
import { BAG_REFERENCE, uni } from './patterns.ts';

const NUMBER = /\d+(?:[.,]\d+)?/gu;

/** The numbers written in a text, as numbers. */
export function numbersIn(text: string): number[] {
  return (text.match(NUMBER) ?? []).map((token) => Number(token.replace(',', '.')));
}

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90, hundred: 100,
  zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, zwölf: 12, fünfzehn: 15, zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, neunzig: 90, hundert: 100,
};
/** A number word counts only when it is a quantity of the brew: next to a unit. */
const WORD_QUANTITY = uni(new RegExp(`\\b(${Object.keys(WORD_NUMBERS).join('|')})\\s+(?:grams?|seconds?|minutes?|degrees?|percent|millilit\\w+|ml|gramm|sekunden?|minuten?|grad|prozent|milliliter)\\b`, 'gu'));
/** Words that state a new amount without a digit: half, twice, double the dose, a third. The marker value is -1. */
const FRACTION_WORDS = uni(/\b(?:half|twice|double the|doubling the|a third|a quarter|halb\w*|hälfte|doppelt\w*|verdoppel\w*|halbier\w*|drittel|viertel)\b/u);

/** A number with a unit of minutes or hours: an exact conversion of a given number of seconds may be written this way. */
const TIME_CONVERSION = uni(/(\d+(?:[.,]\d+)?)\s*(minutes?|mins?|minuten?|hours?|hrs?|stunden?|std)\b/gu);

/**
 * The given numbers and their exact conversions from seconds: `m:` for minutes, `h:` for hours. A given number n also
 * allows "n minutes" and "n hours" (the same digits with the other unit); the number itself is given in any case.
 */
function withConversions(given: ReadonlySet<number>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const value of given) {
    if (value % 60 === 0) keys.add(`m:${String(value / 60)}`);
    if (value % 3600 === 0) keys.add(`h:${String(value / 3600)}`);
    keys.add(`m:${String(value)}`);
    keys.add(`h:${String(value)}`);
  }
  return keys;
}

/**
 * The numbers of the text that are not in the prompt's data. A bag reference such as "bags 1,2 and 3" is a list of
 * positions, not 1.2; a number word counts only next to a unit, and a fraction word counts as -1.
 */
export function inventedNumbers(text: string, promptUser: string): number[] {
  const given = new Set(numbersIn(promptUser));
  const invented: number[] = [];
  // Bag references are lists of positions ("bags 1,2 and 3"), read digit by digit; everything else reads a comma as a decimal point.
  const lower = text.toLowerCase().replace(BAG_REFERENCE, (reference: string, list: string) => {
    for (const digits of list.match(/\d+/g) ?? []) if (!given.has(Number(digits))) invented.push(Number(digits));
    return ' '.repeat(reference.length);
  });
  const allowed = withConversions(given);
  const converted = lower.replace(TIME_CONVERSION, (whole: string, digits: string, unit: string) => (allowed.has(`${unit.startsWith('m') ? 'm' : 'h'}:${String(Number(digits.replace(',', '.')))}`) ? ' '.repeat(whole.length) : whole));
  for (const value of numbersIn(converted)) if (!given.has(value)) invented.push(value);
  for (const match of lower.matchAll(WORD_QUANTITY)) {
    const value = WORD_NUMBERS[match[1] ?? ''];
    if (value !== undefined && !given.has(value)) invented.push(value);
  }
  if (FRACTION_WORDS.test(lower)) invented.push(-1);
  return invented;
}
