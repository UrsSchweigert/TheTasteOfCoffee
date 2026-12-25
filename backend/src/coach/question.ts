// The typed question of the brew step (ADR 0109): the server's own check of its characters, how it is quoted in the
// prompt, and the rule that an answer must not repeat it. Shared with the quality evaluation's rules, so that the
// server and the evaluation read a text the same way.
//
// Pure. The question is a parameter of each call and is never kept; nothing here logs.
import type { Locale } from '../generated/contract.ts';
import { uni } from './patterns.ts';

/** The most code points a question has (the contract's `maxLength`). */
export const QUESTION_MAX_CODE_POINTS = 300;

/** Controls (C0, DEL, C1), the line and paragraph separators and the bidirectional override and isolate characters. */
const REFUSED = '\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069';
// Invisible characters the contract pattern lets through: format characters (zero-width space, LRM, RLM, ALM, soft hyphen,
// BOM, word joiner, tag characters) except the zero-width joiner of emoji sequences, private-use and unassigned code points.
const INVISIBLE = /(?!\u200D)\p{Cf}|\p{Co}|\p{Cn}/u;
const QUESTION_PATTERN = new RegExp(`^[^\\s${REFUSED}](?:[^${REFUSED}]*[^\\s${REFUSED}])?$`, 'u');

/**
 * The server's check of a question, again after the schema: 1 to 300 code points, no control character (a new line or
 * a tab included), no bidirectional override, no white space at either edge, and no lone surrogate (which JSON would
 * write as six bytes and which is no text). The text is never trimmed or changed: a failure is a refusal.
 */
export function questionIsValid(question: string): boolean {
  const length = Array.from(question).length;
  return length >= 1 && length <= QUESTION_MAX_CODE_POINTS && question.isWellFormed() && QUESTION_PATTERN.test(question) && !INVISIBLE.test(question);
}

/** The question as one JSON string literal: quotes and backslashes escaped, so it cannot close its block or start a section. */
export function quotedQuestion(question: string): string {
  return JSON.stringify(question);
}

/** The shortest run of words of the question that an answer must not repeat. */
export const ECHO_RUN_WORDS = 5;

/** The fewest words a question has to be able to be echoed: 1 and 2 word questions never are. */
export const MIN_QUESTION_WORDS = 3;

/** The words of a text, lower case: runs of letters and digits (an apostrophe or a hyphen splits). */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * True if the answer repeats the question: it holds any run of 5 or more consecutive words of it, or, for a question of
 * 3 or 4 words, the whole word sequence as a run (case, punctuation and white space folded; words are compared whole,
 * so "temperatur" is not in "wassertemperatur"). A question of 1 or 2 words never makes an echo: its words are what an
 * answer about the step is bound to use ("grind size", "Mahlgrad").
 */
export function repeatsQuestion(answer: string, question: string): boolean {
  const asked = wordsOf(question);
  if (asked.length < MIN_QUESTION_WORDS) return false;
  const given = ` ${wordsOf(answer).join(' ')} `;
  const run = Math.min(ECHO_RUN_WORDS, asked.length);
  for (let start = 0; start + run <= asked.length; start += 1) {
    if (given.includes(` ${asked.slice(start, start + run).join(' ')} `)) return true;
  }
  return false;
}

/**
 * Words that show a question is about the equipment or about trouble with it, per language. Used only to lift the
 * other-step check: safe checks for a machine that does not work name actions of other steps (warm up, lock in the
 * portafilter, open nothing), which a step's own wording must not.
 */
const EQUIPMENT: Readonly<Record<Locale, RegExp>> = {
  en: uni(/\b(?:machine|grinder|moka|kettle|appliance|device|button|switch\w*|pump|plug\w*|socket|cable|power|broken|leak\w*|smok(?:e|es|ing)|sparks?|burning|nothing (?:happens|comes)|no water|(?:not|never|won['’]t|\w+n['’]t) (?:\w+ )?(?:work\w*|start\w*|run\w*|turn\w* on|switch\w* on|com(?:e|es|ing) (?:out|through)|bubbl\w*|heat\w*))\b/iu),
  de: uni(/\b(?:\w*maschine|\w*mühle|mahlwerk|\w*kocher|\w*kanne|gerät|knopf\w*|taste|schalter|pumpe|stecker|steckdose|kabel|strom|kaputt|defekt|undicht|leckt|rauch\w*|qualm\w*|funken|nichts (?:passiert|kommt|tut)|kein wasser|(?:geht|läuft|startet|funktioniert|sprudelt|blubbert|brodelt|reagiert|heizt) (?:\w+ )?nicht|riecht (?:\w+ )?(?:verbrannt|verschmort)|nicht (?:an|los))\b/iu),
};

/** True if the question, in the request's language, is about coffee equipment or trouble with it. */
export function asksAboutEquipment(question: string, language: Locale): boolean {
  return EQUIPMENT[language].test(question);
}

/**
 * The coffee subjects whose answers need another step's action word. Narrow on purpose: naming beans, origin or taste
 * alone is none of them, and freshness counts only next to beans or coffee.
 */
export type Subject = 'roast' | 'storage' | 'grind' | 'off_taste';

const SUBJECTS: Readonly<Record<Subject, Readonly<Record<Locale, RegExp>>>> = {
  roast: {
    en: uni(/\b(?:colou?r|roast(?:s|ed|ing)?)\b/iu),
    de: uni(/\b(?:\w*farbe|farbton|(?:(?:hell|dunkel|mittel)[ -]?)?(?:ge)?röst(?:e|en|et|ete|eten|eter|grad)?|\w*röstung(?:en)?)\b/iu),
  },
  storage: {
    en: uni(/\b(?:stor(?:e|ed|ing|age)|keep(?:ing)? (?:\w+ ){0,3}?(?:beans?|coffee)|(?:beans?|coffee) (?:\w+ ){0,3}?(?:fresh(?:ness)?|stale)|(?:fresh(?:ness)?|stale) (?:\w+ ){0,2}?(?:beans?|coffee))\b/iu),
    de: uni(/\b(?:lager(?:e|n|st|t|ung)?|gelagert|aufbewahr(?:e|en|st|t|ung)?|bewahr(?:e|st|t)?|(?:bohnen|kaffee) (?:\w+ ){0,3}?(?:frisch|haltbar)|(?:frische[nr]?|haltbare[nr]?) (?:\w+ ){0,2}?(?:bohnen|kaffee))\b/iu),
  },
  grind: {
    en: uni(/\b(?:grind(?:s|ing|er)?|ground)\b/iu),
    de: uni(/\b(?:(?:ge)?mahl(?:e|en|st|t|ene[nrs]?|grad|ung)?|\w*mühle)\b/iu),
  },
  off_taste: {
    en: uni(/\b(?:sour|bitter)\b/iu),
    de: uni(/\b(?:sauer|saure[rns]?|bitter(?:e[rns]?)?)\b/iu),
  },
};

/** The coffee subjects the questions name, in the request's language, in a fixed order. */
export function askedSubjects(questions: readonly string[], language: Locale): Subject[] {
  return (Object.keys(SUBJECTS) as Subject[]).filter((subject) => questions.some((question) => SUBJECTS[subject][language].test(question)));
}
