// @vitest-environment node
// The page runs the one shared checker and the one fixture file of the contract (ADR 0092 point 4): the same reason ids
// as the lint and the server, so no second list of rules exists on the page.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_DIR } from '../scripts/build.ts';
import { checkStep, lengthOf, MAX_LENGTH, REASON_IDS } from '../src/tutorials/rules.ts';
import { seedInOneLanguage } from '../src/tutorials/model.ts';
import { REASON_TEXTS } from '../src/tutorials/strings.ts';

interface Fixtures {
  cases: { name: string; method: string; lang: 'en' | 'de'; safety: boolean; text: string; reasons: string[] }[];
  pairs: { name: string; method: string; safety: boolean; en: string; de: string; en_reasons: string[]; de_reasons: string[]; pair_reasons: string[] }[];
}
const fixtures = JSON.parse(readFileSync(join(ADMIN_DIR, '..', 'contracts', 'test', 'fixtures', 'tutorial-text-cases.v1.json'), 'utf8')) as Fixtures;
const rules = JSON.parse(readFileSync(join(ADMIN_DIR, '..', 'contracts', 'reference', 'tutorial-rules.v1.json'), 'utf8')) as { max_length: number; reasons: string[] };

describe('the shared checker on the page', () => {
  it('reads the limit and the reasons from the rules file', () => {
    expect(MAX_LENGTH).toBe(rules.max_length);
    expect(REASON_IDS).toEqual(rules.reasons);
  });

  it.each(fixtures.cases)('single text: $name', (c) => {
    // The two languages are checked on their own: the same text in both, the side of the case's language is read.
    const result = checkStep(c.method, c.safety, c.text, c.text);
    expect([...result[c.lang]].sort()).toEqual([...c.reasons].sort());
  });

  it.each(fixtures.pairs)('pair: $name', (p) => {
    const result = checkStep(p.method, p.safety, p.en, p.de);
    expect([...result.en].sort()).toEqual([...p.en_reasons].sort());
    expect([...result.de].sort()).toEqual([...p.de_reasons].sort());
    expect([...result.pair].sort()).toEqual([...p.pair_reasons].sort());
  });

  it('counts the length in code points, not UTF-16 units', () => {
    const text = '☕'.repeat(3) + '𝟘'.repeat(2);
    expect(text.length).toBe(7);
    expect(lengthOf(text)).toBe(5);
    expect(lengthOf('😀'.repeat(MAX_LENGTH))).toBe(MAX_LENGTH);
    expect(checkStep('v60', false, '😀'.repeat(MAX_LENGTH), 'Ok.').en).not.toContain('too_long');
    expect(checkStep('v60', false, '😀'.repeat(MAX_LENGTH + 1), 'Ok.').en).toContain('too_long');
  });

  it('has a plain sentence, in both languages, for every reason id of the rules file', () => {
    expect(Object.keys(REASON_TEXTS).sort()).toEqual([...rules.reasons].sort());
    for (const texts of Object.values(REASON_TEXTS)) {
      expect(texts.en.length).toBeGreaterThan(0);
      expect(texts.de.length).toBeGreaterThan(0);
    }
  });

  it('knows the rule "the shipped text in one language only is not allowed"', () => {
    expect(seedInOneLanguage('a', 'b', 'a', 'b')).toBeUndefined();
    expect(seedInOneLanguage('a', 'b', 'x', 'y')).toBeUndefined();
    expect(seedInOneLanguage('a', 'b', 'a', 'y')).toBe('en');
    expect(seedInOneLanguage('a', 'b', 'x', 'b')).toBe('de');
  });
});
