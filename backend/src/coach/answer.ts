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
import { CoachAnswerTextSchema, CoachShopPositionSchema, CoachTopicSchema, DialinChangeSchema } from '../generated/contract.ts';
import type { CoachShopPosition, CoachTopic, DialinChange, Locale } from '../generated/contract.ts';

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

/**
 * The rules of the content checks (content-checks.ts), which read what the text says against the request. They are
 * not in the admin contract's closed list of answer rules (CoachAnswerRule): they reach the log line, and the
 * session record only for the ids of ANSWER_RULES.
 */
export const CONTENT_RULES = ['invented_numbers', 'positions_out_of_order', 'bag_not_in_request', 'other_step', 'question_echo'] as const;
export type ContentRule = (typeof CONTENT_RULES)[number];
/** Why an answer was dropped by the form check or by a content check. */
export type DropRule = AnswerRule | ContentRule;

/** True for the ids the admin contract's closed list (and so the session record) can hold. */
export function isRecordableRule(rule: DropRule): rule is AnswerRule {
  return (ANSWER_RULES as readonly string[]).includes(rule);
}

export interface CheckedAnswer {
  readonly topic: CoachTopic;
  readonly change_ids: readonly DialinChange[];
  /** Absent when the topic is `not_coffee`. */
  readonly text?: string;
}

export type AnswerCheck = { readonly ok: true; readonly answer: CheckedAnswer } | { readonly ok: false; readonly rule: AnswerRule };

/** The one stop reason of a complete answer (Bedrock Converse). */
export const COMPLETE_STOP_REASON = 'end_turn';
/** The stop reason of an answer cut off by the output cap (Bedrock Converse). */
export const CUT_OFF_STOP_REASON = 'max_tokens';

/**
 * True if a dropped answer is worth one more model call: the model broke the form (not JSON, other
 * keys, bad or missing ids, a bad text), which another sample may well not. An answer cut off by the
 * output cap is retried too. Any other incomplete stop reason (a refusal, a content filter, an
 * unknown one) is not: asking again would only repeat the refusal at the operator's cost.
 */
export function retryableDrop(rule: DropRule, stopReason: string): boolean {
  return rule !== 'incomplete' || stopReason === CUT_OFF_STOP_REASON;
}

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

/** What differs between the list answer forms: the key of the list that names what the text talks about, and how one item of it is read. The brew step's form has no list. */
interface ListForm<T> {
  readonly key: string;
  readonly maxItems: number;
  readonly parse: (value: unknown) => T | undefined;
  /** The items the request has; an answer may name only these. */
  readonly allowed: readonly T[];
}

type FormCheck<T> = { readonly ok: true; readonly topic: CoachTopic; readonly items: readonly T[]; readonly text?: string } | { readonly ok: false; readonly rule: AnswerRule };

/**
 * Strips exactly one surrounding markdown code fence (three backticks, with or without `json`, any
 * case) from a trimmed text. Anything else is returned as it is: text outside the fence, a second
 * fence or a fence inside the object leaves the text that the strict checks then refuse.
 */
export function unfenced(trimmed: string): string {
  const match = /^```(?:json)?[ \t]{0,8}\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmed);
  if (match?.[1] === undefined) return trimmed;
  const inner = match[1].trim();
  return inner.includes('```') ? trimmed : inner;
}

/**
 * The one check of the fixed form: one JSON object with exactly the keys `topic`, the list (none in the brew step's form) and `text`
 * (the text may be left out only with the topic not_coffee). The list rules keep the ids
 * `bad_change_ids` and `change_not_in_request` for both forms (they are the admin contract's closed list).
 */
function checkForm<T>(output: { readonly text: string; readonly stopReason: string }, language: Locale, form: ListForm<T> | undefined): FormCheck<T> {
  if (output.stopReason !== COMPLETE_STOP_REASON) return { ok: false, rule: 'incomplete' };
  const raw = unfenced(output.text.trim());
  if (!raw.startsWith('{') || !raw.endsWith('}')) return { ok: false, rule: 'not_json' };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, rule: 'not_json' };
  }
  if (!isRecord(value)) return { ok: false, rule: 'not_json' };
  const keys = Object.keys(value);
  const listKey = form?.key;
  if (keys.some((key) => !(key === 'topic' || key === 'text' || key === listKey)) || !keys.includes('topic') || (listKey !== undefined && !keys.includes(listKey))) return { ok: false, rule: 'other_keys' };

  const topic = CoachTopicSchema.safeParse(value.topic);
  if (!topic.success) return { ok: false, rule: 'unknown_topic' };

  const items: T[] = [];
  if (form !== undefined) {
    const ids = value[form.key];
    if (!Array.isArray(ids) || ids.length > form.maxItems) return { ok: false, rule: 'bad_change_ids' };
    for (const id of ids as unknown[]) {
      const parsed = form.parse(id);
      if (parsed === undefined || items.includes(parsed)) return { ok: false, rule: 'bad_change_ids' };
      if (!form.allowed.includes(parsed)) return { ok: false, rule: 'change_not_in_request' };
      items.push(parsed);
    }
  }

  // not_coffee: the model's text, if any, is dropped and never returned.
  if (topic.data === 'not_coffee') return { ok: true, topic: 'not_coffee', items };

  const text = value.text;
  if (typeof text !== 'string') return { ok: false, rule: 'text_missing' };
  const rule = textRule(text, language);
  if (rule !== undefined) return { ok: false, rule };
  return { ok: true, topic: topic.data, items, text };
}

/**
 * Checks the model's raw output against the fixed form, for the request's change ids and
 * language. Never throws.
 */
export function checkAnswer(output: { readonly text: string; readonly stopReason: string }, request: { readonly change_ids: readonly DialinChange[]; readonly language: Locale }): AnswerCheck {
  const checked = checkForm(output, request.language, {
    key: 'change_ids',
    maxItems: request.change_ids.length,
    parse: (id) => {
      const parsed = DialinChangeSchema.safeParse(id);
      return parsed.success ? parsed.data : undefined;
    },
    allowed: request.change_ids,
  });
  if (!checked.ok) return checked;
  return { ok: true, answer: { topic: checked.topic, change_ids: checked.items, ...(checked.text === undefined ? {} : { text: checked.text }) } };
}

export interface CheckedShopAnswer {
  readonly topic: CoachTopic;
  readonly candidate_positions: readonly CoachShopPosition[];
  /** Absent when the topic is `not_coffee`. */
  readonly text?: string;
}

export type ShopAnswerCheck = { readonly ok: true; readonly answer: CheckedShopAnswer } | { readonly ok: false; readonly rule: AnswerRule };

/**
 * The same check for the shop answer (`topic`, `candidate_positions`, `text`): every position must be
 * a position of the request, none twice. Never throws.
 */
export function checkShopAnswer(output: { readonly text: string; readonly stopReason: string }, request: { readonly candidates: readonly { readonly position: CoachShopPosition }[]; readonly language: Locale }): ShopAnswerCheck {
  const checked = checkForm(output, request.language, {
    key: 'candidate_positions',
    maxItems: request.candidates.length,
    parse: (position) => {
      const parsed = CoachShopPositionSchema.safeParse(position);
      return parsed.success ? parsed.data : undefined;
    },
    allowed: request.candidates.map((candidate) => candidate.position),
  });
  if (!checked.ok) return checked;
  return { ok: true, answer: { topic: checked.topic, candidate_positions: checked.items, ...(checked.text === undefined ? {} : { text: checked.text }) } };
}

export interface CheckedBrewAnswer {
  readonly topic: CoachTopic;
  /** Absent when the topic is `not_coffee`. */
  readonly text?: string;
}

export type BrewAnswerCheck = { readonly ok: true; readonly answer: CheckedBrewAnswer } | { readonly ok: false; readonly rule: AnswerRule };

/** The same check for the brew step's answer: exactly the keys `topic` and `text`, no list. Never throws. */
export function checkBrewAnswer(output: { readonly text: string; readonly stopReason: string }, request: { readonly language: Locale }): BrewAnswerCheck {
  const checked = checkForm<never>(output, request.language, undefined);
  if (!checked.ok) return checked;
  return { ok: true, answer: { topic: checked.topic, ...(checked.text === undefined ? {} : { text: checked.text }) } };
}
