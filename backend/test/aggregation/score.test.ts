// The score conversion between vocabulary versions (M2-T133, ADR 0057): the
// cases of contracts/conversion/score_cases.json, the scales as generated from
// contracts/, straight-lining on converted values, and that no scale number is
// typed in backend/src/.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKEND_DIR, VOCABULARY_DIR } from '../../scripts/codegen/paths.ts';
import { LATEST_SCORE_VERSION, SCORE_UNITS_PER_BEAN } from '../../src/aggregation/config.ts';
import { rebuild } from '../../src/aggregation/rebuild/rebuild.ts';
import { RebuildInputError } from '../../src/aggregation/rebuild/types.ts';
import { scoreUnitsOf, toScoreUnits } from '../../src/aggregation/score.ts';
import { SCORE_SCALES } from '../../src/generated/vocabulary-facts.ts';
import { brew, entry, input, MIN, scores, T0 } from './rebuild-fixtures.ts';

interface Case {
  readonly from_version: number;
  readonly to_version: number;
  readonly score: number;
  readonly converted: number;
}
const cases = JSON.parse(readFileSync(join(BACKEND_DIR, '..', 'contracts', 'conversion', 'score_cases.json'), 'utf8')) as Case[];
const versions = Object.keys(SCORE_SCALES).map(Number);

describe('the generated scales', () => {
  it('hold the scale of every published vocabulary version, as in criteria.json', () => {
    const published = readdirSync(VOCABULARY_DIR)
      .flatMap((name) => /^v(\d+)$/.exec(name)?.[1] ?? [])
      .map(Number)
      .sort((a, b) => a - b);
    expect(versions).toEqual(published);
    for (const version of versions) {
      const file = JSON.parse(readFileSync(join(VOCABULARY_DIR, `v${String(version)}`, 'criteria.json'), 'utf8')) as { scale: unknown };
      expect(SCORE_SCALES[version]).toEqual(file.scale);
    }
    expect(LATEST_SCORE_VERSION).toBe(Math.max(...published));
  });
});

describe('toScoreUnits', () => {
  it('has the cases of the contract file, all of them onto a version with the latest scale (v7 and v8 have the same one, M12-T5)', () => {
    expect(cases.length).toBeGreaterThan(10);
    const latestScale = SCORE_SCALES[LATEST_SCORE_VERSION];
    expect(new Set(cases.map((c) => c.to_version))).toEqual(new Set([7, LATEST_SCORE_VERSION]));
    for (const c of cases) expect(SCORE_SCALES[c.to_version], `to v${String(c.to_version)}`).toEqual(latestScale);
  });

  it.each(cases)('v$from_version $score is $converted beans', ({ from_version: from, score, converted }) => {
    const units = toScoreUnits(score, from);
    expect(Number.isInteger(units)).toBe(true);
    expect(units).toBe(converted * SCORE_UNITS_PER_BEAN);
  });

  it('turns every v6 half step into an even number from 4 to 20', () => {
    const steps = Array.from({ length: 9 }, (_, i) => 1 + i / 2);
    expect(steps.map((s) => toScoreUnits(s, 6))).toEqual([4, 6, 8, 10, 12, 14, 16, 18, 20]);
  });

  it('turns every half step of versions 1 to 5 into a whole number of quarter beans from 4 to 20, in order', () => {
    for (const version of [1, 2, 3, 4, 5]) {
      const units = Array.from({ length: 19 }, (_, i) => toScoreUnits(1 + i / 2, version));
      expect(units).toEqual([4, 4, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    }
  });

  it.each([1, 1.5])('a v5 score of %s, below 2, gives 4 (one bean)', (score) => {
    expect(toScoreUnits(score, 5)).toBe(4);
  });

  it.each<[number, number]>([
    [8.25, 5],
    [0.5, 5],
    [10.5, 5],
    [0.5, 6],
    [5.5, 6],
    [8, 6],
    [4.25, 6],
    [Number.NaN, 5],
    [3, 0],
    [3, 9],
    [3, 99],
    [3, 5.5],
  ])('fails the run for the score %s of version %s', (score, version) => {
    expect(() => toScoreUnits(score, version)).toThrow(RebuildInputError);
  });

  it('converts all eight scores by one version', () => {
    expect(scoreUnitsOf(scores(1, 2, 3, 4, 7.5, 8, 9, 10), 5)).toEqual({ aroma: 4, flavour: 4, aftertaste: 6, acidity: 8, body: 15, sweetness: 16, balance: 18, overall: 20 });
  });

  it('the rebuild fails for a rating off the grid or range of its own version, or of an unknown version', () => {
    const run = (value: number, version: number): unknown =>
      rebuild(input({ brews: [brew({ id: 'a', at: T0, version: version as 6, rating: { scores: scores(value, 3, 3, 3, 3, 3, 3, 3) } })], shelfEntries: [entry()] }));
    expect(() => run(8, 6)).toThrow(RebuildInputError);
    expect(() => run(3, 9)).toThrow(RebuildInputError);
    expect(() => run(5, 6)).not.toThrow();
  });
});

describe('straight-lining compares converted values (ADR 0035 point 4, ADR 0057)', () => {
  const uniform = (value: number): { scores: ReturnType<typeof scores> } => ({ scores: scores(value, value, value, value, value, value, value, value) });
  /** `n` brews of one user, hours apart, all of version `version` with every score `value`. */
  const run = (prefix: string, from: number, n: number, version: 5 | 6, value: number): ReturnType<typeof brew>[] =>
    Array.from({ length: n }, (_, i) => brew({ id: `${prefix}${String(i)}`, at: T0 + (from + i) * 200 * MIN, version, rating: uniform(value) }));
  const verdicts = (brews: ReturnType<typeof brew>[]): { counted: number; straight: number } => {
    const { counts } = rebuild(input({ brews, shelfEntries: [entry()] }));
    return { counted: counts.brews_counted, straight: counts.reasons.straight_lining };
  };

  it('10 brews mixing v5 all-8 and v6 all-4 are one value: all rejected', () => {
    expect(verdicts([...run('a', 0, 5, 5, 8), ...run('b', 5, 5, 6, 4)])).toEqual({ counted: 0, straight: 10 });
  });

  it('the same with one differing value: all counted', () => {
    const different = brew({ id: 'z', at: T0 + 9 * 200 * MIN, version: 6, rating: { scores: scores(4, 4, 4, 4, 4, 4, 4, 4.5) } });
    expect(verdicts([...run('a', 0, 5, 5, 8), ...run('b', 5, 4, 6, 4), different])).toEqual({ counted: 10, straight: 0 });
  });

  it('raw-equal but converted-different values, v5 all-4 with v6 all-4: all counted', () => {
    expect(verdicts([...run('a', 0, 5, 5, 4), ...run('b', 5, 5, 6, 4)])).toEqual({ counted: 10, straight: 0 });
  });

  it('values below one bean are one value after conversion: v5 all-1, v5 all-2 and v6 all-1', () => {
    expect(verdicts([...run('a', 0, 4, 5, 1), ...run('b', 4, 3, 5, 2), ...run('c', 7, 3, 6, 1)])).toEqual({ counted: 0, straight: 10 });
  });
});

describe('no scale number is typed in backend/src/', () => {
  const src = join(BACKEND_DIR, 'src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((name) => name.split(sep).join('/'))
    .filter((name) => name.endsWith('.ts') && !name.startsWith('generated/'))
    .map((name) => ({ name: relative(src, join(src, name)), code: readFileSync(join(src, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '') }));

  /** A name about scores, scales or half points given a number: an assignment, a property or a comparison. */
  const typed = /\b(\w*(?:score|scale|half_?points?|(?:min|max)(?:imum)?_?beans?|beans?_?(?:min|max))\w*)\s*(?:=|:|[<>]=?|[=!]==)\s*-?\d/gi;
  /** Not a scale number: the unit of the stored sums (contracts/README.md). */
  const ALLOWED = new Set(['SCORE_UNITS_PER_BEAN']);

  it('finds the source files and would see a typed scale', () => {
    expect(files.length).toBeGreaterThan(40);
    for (const sample of ['const MAX_SCORE = 10;', '{ scale: 5 }', 'if (score > 10)', 'const MAX_BEANS=5']) {
      expect([...sample.matchAll(typed)].length, sample).toBe(1);
    }
  });

  it('no file gives a score or scale name a number', () => {
    const offenders = files.flatMap(({ name, code }) => [...code.matchAll(typed)].filter((m) => !ALLOWED.has(m[1] ?? '')).map((m) => `${name}: ${m[0]}`));
    expect(offenders).toEqual([]);
  });

  it('the conversion writes no number but 0 and 1', () => {
    const code = files.find((f) => f.name === join('aggregation', 'score.ts'))?.code ?? '';
    expect(code).toContain('SCORE_SCALES');
    expect([...code.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].map((m) => m[0]).filter((n) => n !== '0' && n !== '1')).toEqual([]);
  });
});
