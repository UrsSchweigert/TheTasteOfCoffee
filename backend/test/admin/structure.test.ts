// Structural tests of the admin read code (M4-T36): what it may touch, and what
// no other code may touch. They read the sources, like the tests of ADR 0043.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
/** Source without comments, so prose that names a thing does not count. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

const READ_FILES = ['admin/operator.ts', 'admin/read-api.ts', 'admin/thresholds.ts', 'handlers/admin-read.ts', 'repository/admin-repository.ts'];
const ADMIN_FILES = files.filter((f) => READ_FILES.includes(rel(f)));

describe('the admin read code', () => {
  it('has the files this test is about', () => {
    expect(ADMIN_FILES.map(rel).sort()).toEqual(READ_FILES);
  });

  it('takes the coffee counts only through readRaterCounts, which keeps the rater minimum (invariant 4, ADR 0118)', () => {
    const users = files.filter((f) => /\breadRaterCounts\b/.test(code(f))).map(rel).sort();
    expect(users).toEqual(['repository/admin-coffees-read.ts', 'repository/aggregate-read.ts']);
  });

  it('reads no aggregate or ranking itself (invariant 4)', () => {
    for (const file of ADMIN_FILES) {
      expect(code(file), rel(file)).not.toMatch(/AggregateRepository|readAggregate|aggregate-read|aggregate-repository|ranking-read|\bAGG#|\bRANK#|PREFIX\.aggregate|PREFIX\.ranking|aggregateAllKey|aggregateMethodKey|aggregateTopKey|rankingKey/);
    }
  });

  it('never writes: no write command and no write method of the repositories', () => {
    for (const file of ADMIN_FILES) {
      expect(code(file), rel(file)).not.toMatch(/PutCommand|UpdateCommand|DeleteCommand|TransactWriteCommand|BatchWriteCommand|ScanCommand|\.append\(|createFeedback/);
    }
  });

  it('never makes or reads an app caller\'s identity: no UserId, no token subject of the app, no app repository', () => {
    for (const file of ADMIN_FILES) {
      expect(code(file), rel(file)).not.toMatch(/\buserIdFromEvent\b|\bUserId\b|auth\/user-id|\bnew Repository\b|\bSubscriptionRepository\b|\bCoffeeDbStore\b/);
    }
  });

  it('is its own Lambda: the entry holds no SSM, Cognito or Apple client, reaches S3 only through images/admin-photo-store.ts (the review photos, M8-T10) and shares nothing with the app router', () => {
    const entry = code(join(SRC, 'handlers', 'admin-read.ts'));
    // The one SSM read is the shelf statistics switch (ADR 0086 point 6): one client, the reader of that parameter, no other SSM call.
    expect(entry).not.toMatch(/client-s3|client-cognito|apple|api\/router|api\/config|PutParameter|GetParametersByPath|DeleteParameter|GetParameterCommand/i);
    expect(entry.match(/@aws-sdk\/client-ssm/g)).toHaveLength(1);
    expect(entry).toMatch(/shelfStatsSwitch\(/);
    expect(entry).not.toMatch(/coachReviewSwitch|COACH_REVIEW/);
    expect(entry).toMatch(/images\/admin-photo-store\.ts/);
    for (const file of ADMIN_FILES) expect(code(file), rel(file)).not.toMatch(/createApi\b/);
  });

  it('reads the operator\'s id from the token claims in one place only', () => {
    const claimReaders = ADMIN_FILES.filter((f) => /requestContext|\.claims/.test(code(f))).map(rel);
    // read-api.ts reads the request id for the log line and the method; the claims are read by operator.ts only.
    expect(claimReaders.filter((name) => code(join(SRC, name)).includes('claims'))).toEqual(['admin/operator.ts']);
  });

  it('answers only GET, and its routes are exactly the read routes of the admin contract it implements', () => {
    const text = code(join(SRC, 'admin', 'read-api.ts'));
    expect(text).toMatch(/method === 'GET'/);
    const contract = readFileSync(join(SRC, '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8');
    const ids = [...text.matchAll(/operation: '(admin[A-Za-z]+)'/g)].map((match) => match[1]);
    expect(ids.length).toBe(20);
    // The session list is gone with the review (ADR 0117).
    expect(text).not.toMatch(/coach_sessions|CoachSession/i);
    for (const id of ids) {
      // Each operationId of a route here is a `get` operation of the contract.
      const at = contract.indexOf(`operationId: ${String(id)}`);
      expect(at, String(id)).toBeGreaterThan(0);
      expect(contract.slice(contract.lastIndexOf('\n    ', at - 1) - 10, at), String(id)).toMatch(/get:/);
    }
  });
});

describe('what only the admin repository may use', () => {
  const only = (pattern: RegExp, allowed: readonly string[]): void => {
    const users = files.filter((f) => pattern.test(code(f))).map(rel).sort();
    expect(users).toEqual([...allowed].sort());
  };

  it('builds a key from an operator-typed account id (the app builds user keys from a UserId only)', () => {
    only(/\badminAccountPk\b|\badminTombstoneKey\b|\bauditAccountPartition\b/, ['repository/admin-repository.ts', 'repository/keys.ts']);
  });

  it('reads the feedback list index; the app\'s router and handler know nothing of the admin', () => {
    only(/FEEDBACK_INDEX_PK/, ['repository/admin-repository.ts', 'repository/keys.ts']);
    for (const name of ['api/router.ts', 'handlers/api.ts']) expect(code(join(SRC, name)), name).not.toMatch(/\/admin\b|operator|admin-repository|AdminRepository/i);
  });

  it('reads the moderated beans list; the writes of it are in the admin write repository (see write-structure.test.ts)', () => {
    only(/moderatedBeanKey|PREFIX\.moderatedBeans/, ['repository/admin-coffees-read.ts', 'repository/admin-repository.ts', 'repository/admin-write-repository.ts', 'repository/moderation-read.ts', 'repository/repository-shelf.ts', 'repository/keys.ts']);
  });
});
