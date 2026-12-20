// Pattern helpers shared by the server's content checks (numbers.ts, shop-order.ts) and the quality evaluation's
// rules (the evaluation script). One place, so that the server and the evaluation read a text the same way.
//
// Pure. Nothing here logs.

/**
 * `\b` in a JavaScript regular expression treats a letter such as ä or ö as a non-word character, so "ängst" would
 * match inside "fängst". `\w` is ASCII only too, so "gesund\w*" would stop at the ö of "gesundheitsfördernd". This swaps every
 * `\b` of a pattern for a boundary that knows Unicode letters and digits, and every `\w` for a Unicode letter, digit or underscore.
 */
const WORD_EDGE = '(?:(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])|(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]))';
export function uni(pattern: RegExp): RegExp {
  return new RegExp(pattern.source.replaceAll('\\b', WORD_EDGE).replace(/(?<!\\)\\w/g, '[\\p{L}\\p{N}_]'), pattern.flags);
}

/** A reference to bags by position: "bag 2", "bags 1, 2 and 3", "Beutel #4", "position 3". Group 1 is the list of numbers. */
export const BAG_REFERENCE = uni(/\b(?:bags?|beutel|tüten?|packung(?:en)?|position(?:en)?)\s+#?(\d+(?:\s*(?:,|und|and|&|oder|or)\s*#?\d+)*)/giu);

/** The bag positions the text refers to ("bags 1, 2 and 3", "bag #2", "position 4"). */
export function bagPositionsIn(text: string): number[] {
  return [...text.matchAll(BAG_REFERENCE)].flatMap((match) => (match[1] ?? '').match(/\d+/g) ?? []).map(Number);
}
