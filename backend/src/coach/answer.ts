// The answer form check (M15-T5; ADR 0078 point 6 and the addendum of 2026-12-09, section 6).
// The model's output is parsed strictly as the fixed form: one JSON object with exactly the keys
// `topic`, `change_ids` and `text`, nothing before or after it. Anything else is an unusable
// answer and is dropped, never repaired: other or missing keys, an unknown topic, a change id
// that is not one of the request's (or repeated), a text that is missing, empty or over 600
// characters, a link or web address, markup, an emoji, a control character, the wrong language,
// and a stop reason other than a complete answer. With the topic `not_coffee` no model text is
// ever returned (the app shows its own fixed line).
//
// Pure, and nothing here logs: the rule that failed is a fixed id, never the text.
import { CoachAnswerTextSchema, CoachTopicSchema, DialinChangeSchema } from '../generated/contract.ts';
import type { CoachTopic, DialinChange, Locale } from '../generated/contract.ts';

/** Why an answer was dropped: one fixed id per rule. */
export const ANSWER_RULES = [
  'incomplete',
  'not_json',
  'other_keys',
  'unknown_topic',
  'bad_change_ids',
  'change_not_in_request',
  'text_missing',
  'text_length',
  'link',
  'markup',
  'emoji',
  'control_character',
  'wrong_language',
] as const;
export type AnswerRule = (typeof ANSWER_RULES)[number];

export interface CheckedAnswer {
  readonly topic: CoachTopic;
  readonly change_ids: readonly DialinChange[];
  /** Absent when the topic is `not_coffee`. */
  readonly text?: string;
}

export type AnswerCheck = { readonly ok: true; readonly answer: CheckedAnswer } | { readonly ok: false; readonly rule: AnswerRule };

/** The one stop reason of a complete answer (Bedrock Converse). */
export const COMPLETE_STOP_REASON = 'end_turn';

const KEYS = new Set(['topic', 'change_ids', 'text']);

const LINK = /(?:[a-z][a-z0-9+.-]*:\/\/|\bhttps?:|\bmailto:|\bwww\.|[^\s@]+@[^\s@]+\.[a-z]{2,}|\b[a-z0-9-]+\.(?:com|net|org|de|eu|at|ch|uk|io|co|info|shop|store|app|coffee|biz|me|ly)\b)/iu;
/** Markdown, HTML and template characters. A plain explanation needs none of them; `_` also catches an id copied into the text. */
export const MARKUP_CHARACTERS = '<>*_`#|~[]{}\\^=';
const MARKUP = new RegExp(`[${MARKUP_CHARACTERS.replace(/[\\\]^[-]/g, '\\$&')}]`, 'u');
/** Common abbreviations that end in a dot and are no web address; taken out before the link check, only where a space, a comma or the end follows. */
const ABBREVIATIONS = /\b(?:z\.\s?B\.|e\.g\.|i\.e\.|etc\.|ca\.|bzw\.)(?=[\s,;:)]|$)/giu;
const EMOJI = /\p{Extended_Pictographic}/u;
/** Control and format characters (line breaks, tabs, zero-width and direction marks) and the line and paragraph separators. */
const CONTROL = /[\p{Cc}\p{Cf}\u{2028}\u{2029}]/u;

/** Function words that mark each language. A text must use more of its own language's than of the other's. */
const MARKERS: Readonly<Record<Locale, ReadonlySet<string>>> = {
  en: new Set(['the', 'and', 'is', 'are', 'to', 'of', 'your', 'you', 'it', 'this', 'that', 'with', 'for', 'will', 'can', 'an', 'be', 'which', 'than', 'from', 'when', 'more', 'less', 'makes', 'make', 'because', 'helps', 'should', 'into', 'out']),
  de: new Set(['der', 'die', 'das', 'und', 'ist', 'sind', 'zu', 'mit', 'für', 'dein', 'deine', 'deinen', 'deinem', 'deiner', 'du', 'ein', 'eine', 'einen', 'nicht', 'mehr', 'weniger', 'wird', 'kann', 'auf', 'im', 'den', 'dem', 'des', 'wenn', 'als', 'auch', 'sich', 'oder', 'bei', 'von', 'weil', 'hilft', 'sollte', 'macht', 'dadurch', 'damit']),
};
/** The smallest number of marker words an explanation in the asked language must have. */
const MIN_MARKERS = 2;

function markerCount(words: readonly string[], language: Locale): number {
  return words.filter((word) => MARKERS[language].has(word)).length;
}

/** True if the text reads as `language`: enough of its marker words, and more of them than of the other language's. */
export function inLanguage(text: string, language: Locale): boolean {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const own = markerCount(words, language);
  const other = markerCount(words, language === 'en' ? 'de' : 'en');
  return own >= MIN_MARKERS && own > other;
}

/** The checks of the text itself, in a fixed order. */
function textRule(text: string, language: Locale): AnswerRule | undefined {
  if (!CoachAnswerTextSchema.safeParse(text).success || text.trim() === '') return 'text_length';
  if (CONTROL.test(text)) return 'control_character';
  if (LINK.test(text.replace(ABBREVIATIONS, ' '))) return 'link';
  if (MARKUP.test(text)) return 'markup';
  if (EMOJI.test(text)) return 'emoji';
  if (!inLanguage(text, language)) return 'wrong_language';
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks the model's raw output against the fixed form, for the request's change ids and
 * language. Never throws.
 */
export function checkAnswer(output: { readonly text: string; readonly stopReason: string }, request: { readonly change_ids: readonly DialinChange[]; readonly language: Locale }): AnswerCheck {
  if (output.stopReason !== COMPLETE_STOP_REASON) return { ok: false, rule: 'incomplete' };
  const raw = output.text.trim();
  if (!raw.startsWith('{') || !raw.endsWith('}')) return { ok: false, rule: 'not_json' };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, rule: 'not_json' };
  }
  if (!isRecord(value)) return { ok: false, rule: 'not_json' };
  const keys = Object.keys(value);
  if (keys.some((key) => !KEYS.has(key)) || !keys.includes('topic') || !keys.includes('change_ids')) return { ok: false, rule: 'other_keys' };

  const topic = CoachTopicSchema.safeParse(value.topic);
  if (!topic.success) return { ok: false, rule: 'unknown_topic' };

  const ids = value.change_ids;
  if (!Array.isArray(ids) || ids.length > request.change_ids.length) return { ok: false, rule: 'bad_change_ids' };
  const changes: DialinChange[] = [];
  for (const id of ids) {
    const parsed = DialinChangeSchema.safeParse(id);
    if (!parsed.success || changes.includes(parsed.data)) return { ok: false, rule: 'bad_change_ids' };
    if (!request.change_ids.includes(parsed.data)) return { ok: false, rule: 'change_not_in_request' };
    changes.push(parsed.data);
  }

  // not_coffee: the model's text, if any, is dropped and never returned.
  if (topic.data === 'not_coffee') return { ok: true, answer: { topic: 'not_coffee', change_ids: changes } };

  const text = value.text;
  if (typeof text !== 'string') return { ok: false, rule: 'text_missing' };
  const rule = textRule(text, request.language);
  if (rule !== undefined) return { ok: false, rule };
  return { ok: true, answer: { topic: topic.data, change_ids: changes, text } };
}
