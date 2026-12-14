// Structural tests of the tutorial code (M10-T13 to M10-T17; ADR 0092): who may build the keys, no second copy of a list, no
// text in a log line or an audit call, no aggregate touched.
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
const only = (pattern: RegExp, allowed: readonly string[]): void => {
  expect(files.filter((f) => pattern.test(code(f))).map(rel).sort()).toEqual([...allowed].sort());
};

describe('the tutorial store', () => {
  it('is the only module that builds a tutorial item key (and the key builders)', () => {
    only(/\btutorial(?:Published|Draft|Revision|Counter|Picture|Confirmation)Key\b/, ['repository/keys.ts', 'repository/tutorial-store.ts']);
    // The one read of an upload item (does the photo exist and is it complete) is for the operator's photo route.
    only(/\btutorialUploadKey\b/, ['repository/keys.ts', 'repository/tutorial-photo-read.ts', 'repository/tutorial-store.ts']);
  });

  it('only the tutorial photo store and the operator\'s photo reader know the tutorial/ prefix; no app route reads it except the published-only picture route', () => {
    only(/\btutorialPhotoKey\b|\bTUTORIAL_PREFIX\b|['"`]tutorial\//, ['images/admin-photo-store.ts', 'images/tutorial-photo-store.ts']);
    // The picture route's code (api/tutorials.ts) and its function handler are the only app-side users of the reader.
    only(/\bTutorialPictureReader\b|\bgetTutorialPhoto\b|\bs3TutorialPictureReader\b/, ['api/tutorials.ts', 'handlers/tutorials-read.ts', 'images/tutorial-photo-store.ts']);
    for (const name of ['api/router.ts', 'handlers/api.ts', 'handlers/pictures.ts', 'api/catalogue-images.ts', 'api/catalogue-pictures.ts', 'handlers/admin-read.ts', 'handlers/admin-write.ts', 'handlers/admin-capture.ts']) {
      expect(code(join(SRC, name)), name).not.toMatch(/tutorial-photo-store|TutorialPhotoStore|TutorialPictureReader|getTutorialPhoto/);
    }
  });

  it('the operator\'s read Lambda reads the upload item only: no tutorial write code in its files', () => {
    for (const name of ['repository/tutorial-photo-read.ts', 'handlers/admin-read.ts']) {
      expect(code(join(SRC, name)), name).not.toMatch(/PutCommand|UpdateCommand|DeleteCommand|TransactWriteCommand|BatchWriteCommand|tutorial-store|TutorialStore/);
    }
  });

  it('reads the limits, the safety words and the step lists from contracts/ and keeps no list of its own', () => {
    const reference = code(join(SRC, 'tutorials', 'reference.ts'));
    expect(reference).toMatch(/contracts\/lib\/tutorial-check\.mjs/);
    expect(reference).toMatch(/tutorial-rules\.v1\.json/);
    expect(reference).toMatch(/tutorials\.v1\.json/);
    expect(reference).toMatch(/tutorial-texts\.v1\.json/);
    for (const file of files.filter((f) => rel(f).startsWith('tutorials/') || rel(f).includes('tutorial'))) {
      expect(code(file), rel(file)).not.toMatch(/\b160\b|heiß|dampf|flamme|hitze|pressure|steam/i);
    }
  });

  it('takes the safety flag from the reference file: no request field is ever called safety', () => {
    for (const file of files.filter((f) => rel(f).includes('tutorial'))) expect(code(file), rel(file)).not.toMatch(/body\.safety|input\.safety|request\.safety/);
  });

  it('never touches an aggregate, a ranking or a user', () => {
    for (const file of files.filter((f) => rel(f).includes('tutorial'))) {
      expect(code(file), rel(file)).not.toMatch(/AggregateRepository|readAggregate|aggregate-read|aggregate-repository|ranking-read|\bAGG#|\bRANK#|aggregateAllKey|rankingKey|userIdFromEvent|\bUserId\b|auth\/user-id/);
    }
  });

  it('every write of the store is conditional and carries its audit record', () => {
    const text = code(join(SRC, 'repository', 'tutorial-store.ts'));
    const writes = text.match(/\b(?:Put|Delete)\s*:\s*\{/g)?.length ?? 0;
    expect(writes).toBeGreaterThan(0);
    expect(text.match(/ConditionExpression/g)?.length ?? 0).toBeGreaterThanOrEqual(writes);
    // Only transactions write; nothing sends a single put, update or delete.
    expect(text).not.toMatch(/new (?:Put|Update|Delete|BatchWrite)Command\(/);
    expect(text.match(/new TransactWriteCommand\(/g)?.length).toBe(1);
  });

  it('never puts a text into an audit record: the audit call takes the method id, the decision and a count', () => {
    const text = code(join(SRC, 'repository', 'tutorial-store.ts'));
    expect(text).not.toMatch(/AuditRecordSchema\.parse\(\{[^}]*(?:text|message)/);
    expect(text).not.toMatch(/#audit\([^)]*text/i);
  });
});
