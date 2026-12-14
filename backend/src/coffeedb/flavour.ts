// The roaster's declared flavour categories of a CoffeeDB coffee (M12-T23a;
// ADR 0053 point 5, ADR 0083 point f): CoffeeDB's `tasting_notes` (a list of
// the roaster's words, untrusted) turned into vocabulary `flavour_categories`
// ids through the generated keyword table of
// contracts/mappings/coffeedb/v1/flavour_keywords.json (CLAUDE.md, invariant 2:
// no list is written here). The words themselves are never kept, cached,
// logged or answered: only the ids leave this module.
//
// How a note is read: NFC, lower case without a locale, every run of
// characters that are not letters is a word break. Then, from the left, the
// longest phrase of up to MAX_PHRASE_WORDS words that is a keyword wins and is
// consumed ("orange blossom" is floral, not citrus as well); a word that
// starts no keyword is skipped. A word that does not map is dropped, never
// guessed. The answer is each category at most once, in the vocabulary's
// order, so the same notes always give the same list whatever their order.
//
// Bounds, because the input is untrusted: at most MAX_NOTES notes are read,
// a note longer than MAX_NOTE_CODE_POINTS is skipped, and the answer has at
// most as many ids as the vocabulary has categories (the contract's maxItems).
// Pure: no table, no clock, no call.
import { COFFEEDB_FLAVOUR_KEYWORDS, COFFEEDB_MAPPING_VOCABULARY_VERSION } from '../generated/coffeedb-mappings.ts';
import { FlavourCategorySchema } from '../generated/contract.ts';
import type { FlavourCategory } from '../generated/contract.ts';
import { publishedVocabularies } from '../generated/vocabulary.ts';

/** The most notes of one coffee that are read; the rest are ignored. */
export const MAX_NOTES = 30;
/** A note longer than this is not a tasting note but some other text, and is skipped. */
export const MAX_NOTE_CODE_POINTS = 100;
/** The longest keyword phrase of flavour_keywords.schema.json, in words. */
export const MAX_PHRASE_WORDS = 3;
/** The contract's maxItems of flavour_categories: the number of categories. */
export const MAX_CATEGORIES = FlavourCategorySchema.options.length;

/** The categories of the mapping's vocabulary version, in its order; only these may be answered. */
export const CATEGORY_ORDER: readonly FlavourCategory[] = (publishedVocabularies[COFFEEDB_MAPPING_VOCABULARY_VERSION]?.lists.flavour_categories ?? []).flatMap((id) => {
  const parsed = FlavourCategorySchema.safeParse(id);
  return parsed.success ? [parsed.data] : [];
});

function wordsOf(note: string): string[] {
  return note
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((word) => word.length > 0);
}

/** The categories one note names, in the order found. */
function categoriesOfNote(note: string): string[] {
  const words = wordsOf(note);
  const found: string[] = [];
  let at = 0;
  while (at < words.length) {
    let matched = 0;
    for (let length = Math.min(MAX_PHRASE_WORDS, words.length - at); length >= 1; length -= 1) {
      const target = COFFEEDB_FLAVOUR_KEYWORDS.get(words.slice(at, at + length).join(' '));
      if (target !== undefined) {
        found.push(target);
        matched = length;
        break;
      }
    }
    at += matched === 0 ? 1 : matched;
  }
  return found;
}

/**
 * The flavour category ids of CoffeeDB's `tasting_notes`, or undefined when
 * the value is not a list or nothing maps (the contract leaves the field out
 * then, it is never an empty list).
 */
export function flavourCategoriesOf(tastingNotes: unknown): readonly FlavourCategory[] | undefined {
  if (!Array.isArray(tastingNotes)) return undefined;
  const named = new Set<string>();
  for (const note of tastingNotes.slice(0, MAX_NOTES)) {
    if (typeof note !== 'string' || Array.from(note).length > MAX_NOTE_CODE_POINTS) continue;
    for (const category of categoriesOfNote(note)) named.add(category);
  }
  const categories = CATEGORY_ORDER.filter((id) => named.has(id)).slice(0, MAX_CATEGORIES);
  return categories.length === 0 ? undefined : categories;
}
