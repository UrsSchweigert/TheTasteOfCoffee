// The text rule of the two typed fields of a curated entry: a coffee's product
// name and a maker's name (ADR 0060, ADR 0069 point 4; contracts `CuratedName`
// and `CuratedMakerName`, `x-free-text: curated`).
//
// The server trims the ends, normalises to NFC, and then REFUSES empty text,
// text over the limit (counted in Unicode code points, as JSON Schema
// `maxLength` counts) and any control character. It never removes a character
// from the middle and never cuts: what an admin reviews is exactly what the
// person sent. This differs on purpose from imported Open Food Facts text
// (src/openfoodfacts/text.ts), which the server cleans and cuts because that
// text has no author to correct it.
//
// The refusal names only the kind of fault, never the text: the text is never
// logged (ADR 0069 point 4).
import { RepositoryError } from './errors.ts';

/** At most 80 code points (contract `CuratedName`). */
export const CURATED_NAME_MAX_CODE_POINTS = 80;
/** At most 60 code points (contract `CuratedMakerName`). */
export const CURATED_MAKER_MAX_CODE_POINTS = 60;

/**
 * Controls (Cc), line and paragraph separators (one line only), and the invisible and direction-changing characters that could make
 * an admin read something other than what was sent (byte order mark, zero-width space, bidirectional marks and overrides).
 */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\uFEFF\u200B\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/u;

/** The text was refused (API: 400). The message names the fault, not the text. */
export class CuratedTextError extends RepositoryError {
  public override readonly name = 'CuratedTextError';
}

/** The number of Unicode code points in `text`. */
export function codePoints(text: string): number {
  return Array.from(text).length;
}

/** The text as it is stored, or throws CuratedTextError. */
export function curatedText(raw: string, maxCodePoints: number): string {
  if (!raw.isWellFormed()) throw new CuratedTextError('the text is not well-formed Unicode');
  const text = raw.trim().normalize('NFC');
  if (text === '') throw new CuratedTextError('the text is empty');
  if (FORBIDDEN.test(text)) throw new CuratedTextError('the text has a control character');
  if (codePoints(text) > maxCodePoints) throw new CuratedTextError('the text is too long');
  return text;
}

export const curatedName = (raw: string): string => curatedText(raw, CURATED_NAME_MAX_CODE_POINTS);
export const curatedMakerName = (raw: string): string => curatedText(raw, CURATED_MAKER_MAX_CODE_POINTS);

/** True if `raw` passes the rule (for validation where the stored form is not needed). */
export function isCuratedText(raw: string, maxCodePoints: number): boolean {
  try {
    curatedText(raw, maxCodePoints);
    return true;
  } catch (error) {
    if (error instanceof CuratedTextError) return false;
    throw error;
  }
}
