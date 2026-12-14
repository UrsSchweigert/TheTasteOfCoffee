// The roaster's tasting notes as flavour category ids (M12-T23a, src/coffeedb/flavour.ts).
// Every word below is made up for the test or one of our own keywords.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_CATEGORIES, MAX_NOTES, MAX_NOTE_CODE_POINTS, flavourCategoriesOf } from '../../src/coffeedb/flavour.ts';
import { COFFEEDB_FLAVOUR_KEYWORDS, COFFEEDB_MAPPING_VOCABULARY_VERSION } from '../../src/generated/coffeedb-mappings.ts';
import { FlavourCategorySchema } from '../../src/generated/contract.ts';
import { publishedVocabularies } from '../../src/generated/vocabulary.ts';

const CONTRACT_KEYWORDS = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', '..', '..', 'contracts', 'mappings', 'coffeedb', 'v1', 'flavour_keywords.json'), 'utf8'),
) as { vocabulary_version: number; keywords: { keyword: string; target_id: string }[] };

const ORDER = publishedVocabularies[COFFEEDB_MAPPING_VOCABULARY_VERSION]?.lists.flavour_categories ?? [];

describe('flavourCategoriesOf', () => {
  it('maps English and German words to category ids', () => {
    expect(flavourCategoriesOf(['peach'])).toEqual(['fruity']);
    expect(flavourCategoriesOf(['Pfirsich'])).toEqual(['fruity']);
    expect(flavourCategoriesOf(['Dark chocolate', 'Haselnuss', 'Zitrone'])).toEqual(['citrus', 'chocolate', 'nutty']);
    expect(flavourCategoriesOf(['Geröstete Nüsse'])).toEqual(['nutty']);
  });

  it('is undefined when nothing maps, when the list is empty, or when the value is not a list', () => {
    for (const value of [['xylophone', 'mysterious'], [], [''], ['   '], undefined, null, 'peach', 42, { notes: ['peach'] }]) {
      expect(flavourCategoriesOf(value), JSON.stringify(value)).toBeUndefined();
    }
  });

  it('drops an unknown word and keeps the known ones, never guessing', () => {
    expect(flavourCategoriesOf(['xylophone', 'cherry', 'blackish'])).toEqual(['fruity']);
    // "black" alone is no keyword; "dark" alone neither.
    expect(flavourCategoriesOf(['black', 'dark'])).toBeUndefined();
    // A part of a word is not the word.
    expect(flavourCategoriesOf(['lemony'])).toBeUndefined();
  });

  it('prefers the longest phrase and consumes it', () => {
    expect(flavourCategoriesOf(['orange blossom'])).toEqual(['floral']);
    expect(flavourCategoriesOf(['orange'])).toEqual(['citrus']);
    expect(flavourCategoriesOf(['black tea'])).toEqual(['herbal']);
    expect(flavourCategoriesOf(['black currant'])).toEqual(['fruity']);
    // Phrases inside a longer note, separated by punctuation, hyphens or other words.
    expect(flavourCategoriesOf(['Notes of orange-blossom, red wine & cane sugar.'])).toEqual(['floral', 'sweet', 'fermented']);
  });

  it('reads case and Unicode forms alike', () => {
    expect(flavourCategoriesOf(['GERÖSTETE NÜSSE'])).toEqual(['nutty']);
    // Decomposed ö (o + combining diaeresis) is the same word after NFC.
    expect(flavourCategoriesOf(['geröstete nüsse'])).toEqual(['nutty']);
  });

  it('is deterministic: the same notes in any order give the same list, in the vocabulary\'s order, each id once', () => {
    const notes = ['cocoa', 'jasmine', 'lemon', 'peach', 'cinnamon', 'kakao', 'Jasmin'];
    const expected = ['fruity', 'citrus', 'floral', 'chocolate', 'spicy'];
    expect(flavourCategoriesOf(notes)).toEqual(expected);
    expect(flavourCategoriesOf([...notes].reverse())).toEqual(expected);
    expect(flavourCategoriesOf([...notes, ...notes])).toEqual(expected);
  });

  it('skips items that are not text and notes that are too long', () => {
    expect(flavourCategoriesOf([null, 7, { word: 'peach' }, ['peach'], 'lemon'])).toEqual(['citrus']);
    const long = `peach ${'x'.repeat(MAX_NOTE_CODE_POINTS)}`;
    expect(flavourCategoriesOf([long])).toBeUndefined();
    const edge = `peach ${'x'.repeat(MAX_NOTE_CODE_POINTS - 6)}`;
    expect(Array.from(edge)).toHaveLength(MAX_NOTE_CODE_POINTS);
    expect(flavourCategoriesOf([edge])).toEqual(['fruity']);
  });

  it('reads at most MAX_NOTES notes', () => {
    const filler = Array.from({ length: MAX_NOTES }, () => 'xylophone');
    expect(flavourCategoriesOf([...filler, 'peach'])).toBeUndefined();
    expect(flavourCategoriesOf([...filler.slice(1), 'peach'])).toEqual(['fruity']);
  });

  it('answers at most every category once, within the contract\'s bound, also for a huge input', () => {
    const oneKeywordPerCategory = ORDER.map((category) => CONTRACT_KEYWORDS.keywords.find((row) => row.target_id === category)?.keyword ?? '');
    const all = flavourCategoriesOf(oneKeywordPerCategory);
    expect(all).toEqual(ORDER);
    expect(all).toHaveLength(MAX_CATEGORIES);
    expect(MAX_CATEGORIES).toBe(13);
    const huge = Array.from({ length: 10_000 }, (_, n) => oneKeywordPerCategory[n % oneKeywordPerCategory.length]);
    expect(flavourCategoriesOf(huge)?.length).toBeLessThanOrEqual(MAX_CATEGORIES);
    for (const id of all ?? []) expect(FlavourCategorySchema.safeParse(id).success).toBe(true);
  });

  it('every keyword of the contract maps to its own target, alone', () => {
    expect(COFFEEDB_FLAVOUR_KEYWORDS.size).toBe(CONTRACT_KEYWORDS.keywords.length);
    expect(CONTRACT_KEYWORDS.vocabulary_version).toBe(COFFEEDB_MAPPING_VOCABULARY_VERSION);
    for (const { keyword, target_id: target } of CONTRACT_KEYWORDS.keywords) {
      expect(flavourCategoriesOf([keyword]), keyword).toEqual([target]);
    }
  });
});
