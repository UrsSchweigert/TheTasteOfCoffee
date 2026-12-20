// Structural tests of the coach's session records (M15-T19; ADR 0078 addendum of 2026-12-09,
// section 7), as M16-T12 describes for the shelf statistics: the records are never read by an app
// route, an aggregate or the export; only the review store writes or deletes them; the review key
// stays inside the profile write and the store. They read the sources.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CoachReviewRepository } from '../../src/repository/coach-review-repository.ts';
import * as contract from '../../src/generated/contract.ts';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.startsWith('generated'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const matching = (pattern: RegExp): string[] => files.filter((f) => pattern.test(code(f))).map(rel).sort();
const STORE = 'repository/coach-review-repository.ts';

describe('the session records are reachable only through the review store (M15-T19)', () => {
  it('builds the record keys and names the record prefix in the store and keys.ts alone', () => {
    // The operator's list (sessions-read.ts) reads the index partition only: it never builds a record key or a review key partition.
    expect(matching(/\bcoachReviewRecordKey\b|\bcoachReviewPartition\b|\bcoachReviewIndexKey\b|PREFIX\.coachReview\b/)).toEqual([STORE, 'repository/keys.ts']);
    expect(matching(/\bCOACH_REVIEW_INDEX_PK\b/)).toEqual(['coach/sessions-read.ts', 'repository/keys.ts']);
    expect(matching(/COACH_REVIEW#|'REC#|`REC#/)).toEqual(['repository/keys.ts']);
    expect(matching(/\bCOACH_REVIEW_ITEM_TYPE\b|'COACH_REVIEW'/)).toEqual([STORE]);
  });

  it('the store is made in the two Lambda entries only, and imported by nothing else', () => {
    expect(matching(/new CoachReviewRepository\b/)).toEqual(['handlers/api.ts', 'handlers/coach.ts']);
    expect(matching(/coach-review-repository/)).toEqual(['handlers/api.ts', 'handlers/coach.ts']);
  });

  it('the store has no read of a record: its public methods are the write and the deletion, and it queries keys only', () => {
    const methods = Object.getOwnPropertyNames(CoachReviewRepository.prototype).filter((name) => name !== 'constructor').sort();
    expect(methods).toEqual(['deleteAllOf', 'record']);
    const store = code(join(SRC, STORE));
    expect(store.match(/new QueryCommand\(/g)).toHaveLength(1);
    expect(store).toMatch(/ProjectionExpression: 'pk, sk'/);
    expect(store).not.toMatch(/ScanCommand|BatchGetCommand|IndexName|gsi1pk = /);
  });

  it('the operator\'s list is the one reader: made in the admin read Lambda only, a Query on the index partition, no Scan, no write, no review key, no user id', () => {
    expect(matching(/new CoachSessionReader\b/)).toEqual(['handlers/admin-read.ts']);
    expect(matching(/coach\/sessions-read/)).toEqual(['admin/read-api.ts', 'handlers/admin-read.ts']);
    const reader = code(join(SRC, 'coach', 'sessions-read.ts'));
    expect(reader.match(/new QueryCommand\(/g)).toHaveLength(1);
    expect(reader).toMatch(/IndexName: 'gsi1'/);
    expect(reader).not.toMatch(/ScanCommand|BatchGetCommand|PutCommand|UpdateCommand|DeleteCommand|TransactWriteCommand|BatchWriteCommand|GetCommand/);
    expect(reader).not.toMatch(/COACH_REVIEW_KEY_ATTRIBUTE|coachReviewKey|coachReviewPartition|coachReviewRecordKey|\bUserId\b|userPk|console\.|\blog\(/);
    expect(reader).not.toMatch(/\.pk\b|\.sk\b|\bpk:|\bsk:/);
  });

  it('no app route, aggregate, ranking, nightly job or export can read a record: none of them knows the store, the port or the prefix', () => {
    const readers = files.filter((f) => {
      const name = rel(f);
      return (
        (name.startsWith('api/') && name !== 'api/router.ts' && name !== 'api/account.ts') ||
        name.startsWith('aggregation/') ||
        name.startsWith('admin/') ||
        name === 'api/export.ts' ||
        name === 'repository/scan.ts' ||
        name.startsWith('repository/aggregate') ||
        name === 'repository/ranking-read.ts' ||
        name === 'repository/admin-repository.ts' ||
        name === 'handlers/nightly-aggregates.ts' ||
        name === 'handlers/highlight-daily.ts'
      );
    });
    expect(readers.length).toBeGreaterThan(20);
    for (const file of readers) expect(code(file), rel(file)).not.toMatch(/coach-review|CoachReview|coachReview|COACH_REVIEW|coach\/review/);
  });

  it('the router and account deletion know the port only, and call nothing on it but deleteAllOf', () => {
    for (const name of ['api/router.ts', 'api/account.ts']) {
      const text = code(join(SRC, name));
      expect(text, name).toMatch(/import type \{ CoachReviewRecords \} from '\.\.\/coach\/review\.ts';/);
      expect(text, name).not.toMatch(/coach-review-repository|COACH_REVIEW/);
      const calls = text.match(/coachReview\.\w+\(/g) ?? [];
      expect(calls.length, name).toBeGreaterThan(0);
      for (const call of calls) expect(call, name).toBe('coachReview.deleteAllOf(');
    }
  });

  it('the nightly Scan keeps nothing but its own item kinds (a record under COACH_REVIEW# is skipped by its prefix)', () => {
    const scan = code(join(SRC, 'repository', 'scan.ts'));
    expect(scan).not.toMatch(/coachReview|COACH_REVIEW/);
  });

  it('the review key attribute is named in keys.ts and used only by the profile write and the store', () => {
    expect(matching(/\bCOACH_REVIEW_KEY_ATTRIBUTE\b/)).toEqual([STORE, 'repository/keys.ts', 'repository/repository-profile.ts']);
    expect(matching(/coachReviewKey/)).toEqual(['repository/keys.ts']);
  });

  it('no response schema of the app contract has the record shape (answer_rule, units, day and the review key)', () => {
    const shapes = Object.entries(contract as Record<string, unknown>)
      .filter(([name, value]) => name.endsWith('Schema') && typeof value === 'object' && value !== null && 'shape' in value)
      .map(([name, value]) => [name, Object.keys((value as { shape: Record<string, unknown> }).shape)] as const);
    expect(shapes.length).toBeGreaterThan(50);
    for (const [name, keys] of shapes) {
      expect(keys, name).not.toContain('answer_rule');
      expect(keys, name).not.toContain('coach_review_key');
      expect(keys, name).not.toContain('review_key');
      expect(keys.includes('units') && keys.includes('day'), name).toBe(false);
    }
  });

  it('nothing of the records is logged: no console call in the store or the port', () => {
    for (const name of [STORE, 'coach/review.ts']) expect(code(join(SRC, name)), name).not.toMatch(/console\.|\blog\(/);
  });
});
