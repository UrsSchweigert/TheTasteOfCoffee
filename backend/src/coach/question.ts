// The typed question of the brew step (ADR 0109): the server's own check of its characters, how it is quoted in the
// prompt, and the rule that an answer must not repeat it. Shared with the quality evaluation's rules, so that the
// server and the evaluation read a text the same way.
//
// Pure. The question is a parameter of each call and is never kept; nothing here logs.

/** The most code points a question has (the contract's `maxLength`). */
export const QUESTION_MAX_CODE_POINTS = 300;

/** Controls (C0, DEL, C1), the line and paragraph separators and the bidirectional override and isolate characters. */
const REFUSED = '\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069';
const QUESTION_PATTERN = new RegExp(`^[^\\s${REFUSED}](?:[^${REFUSED}]*[^\\s${REFUSED}])?$`, 'u');

/**
 * The server's check of a question, again after the schema: 1 to 300 code points, no control character (a new line or
 * a tab included), no bidirectional override, no white space at either edge, and no lone surrogate (which JSON would
 * write as six bytes and which is no text). The text is never trimmed or changed: a failure is a refusal.
 */
export function questionIsValid(question: string): boolean {
  const length = Array.from(question).length;
  return length >= 1 && length <= QUESTION_MAX_CODE_POINTS && question.isWellFormed() && QUESTION_PATTERN.test(question);
}

/** The question as one JSON string literal: quotes and backslashes escaped, so it cannot close its block or start a section. */
export function quotedQuestion(question: string): string {
  return JSON.stringify(question);
}

/** The shortest run of words of the question that an answer must not repeat. */
export const ECHO_RUN_WORDS = 5;

/** Lower case with every run of white space as one space. */
function folded(text: string): string {
  return text.toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** The words of a text, lower case: runs of letters and digits (an apostrophe or a hyphen splits). */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * True if the answer repeats the question: it holds the whole question (case and white space folded), or any run of
 * 5 or more consecutive words of it (case, punctuation and white space folded). A question of fewer than 5 words is
 * only repeated by the whole question, with its own punctuation: a short question's words are what an answer is about.
 */
export function repeatsQuestion(answer: string, question: string): boolean {
  const whole = folded(question);
  if (whole.length === 0) return false;
  if (folded(answer).includes(whole)) return true;
  const asked = wordsOf(question);
  if (asked.length < ECHO_RUN_WORDS) return false;
  const given = ` ${wordsOf(answer).join(' ')} `;
  for (let start = 0; start + ECHO_RUN_WORDS <= asked.length; start += 1) {
    if (given.includes(` ${asked.slice(start, start + ECHO_RUN_WORDS).join(' ')} `)) return true;
  }
  return false;
}
