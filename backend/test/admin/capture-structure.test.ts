// Structural tests of the capture code (M11-T5, M11-T26): what it may touch and what
// nothing else may touch. They read the sources, like admin/structure.test.ts.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CAPTURE_OPERATIONS } from '../../src/admin/capture-api.ts';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.startsWith('generated'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const only = (pattern: RegExp, allowed: readonly string[]): void => {
  expect(files.filter((f) => pattern.test(code(f))).map(rel).sort()).toEqual([...allowed].sort());
};

const CAPTURE_FILES = ['admin/capture-api.ts', 'admin/gs1.ts', 'handlers/admin-capture.ts', 'images/capture-photo-store.ts', 'repository/capture-repository.ts'];

describe('the capture code', () => {
  it('has the files this test is about', () => {
    for (const name of CAPTURE_FILES) expect(files.map(rel)).toContain(name);
  });

  it('makes no outbound call and fills no cache: no fetch, no Open Food Facts or CoffeeDB module, no cache write (ADR 0088 addendum 3)', () => {
    for (const name of CAPTURE_FILES) {
      // The one outbound call is the nearby shops lookup (M11-T33), handed `fetch` by the entry and made in admin/nearby-shops.ts only.
      const pattern = name === 'handlers/admin-capture.ts' ? /api\/open-food-facts|coffeedb|cacheOpenFoodFactsResult|createBean|countLookup/i : /\bfetch\(|api\/open-food-facts|coffeedb|cacheOpenFoodFactsResult|createBean|countLookup/i;
      expect(code(join(SRC, name)), name).not.toMatch(pattern);
    }
    // The lookup never reaches for the global fetch itself: it is given one, so a test can refuse every call.
    expect(code(join(SRC, 'admin', 'nearby-shops.ts'))).not.toMatch(/(?<![.\w])fetch\(/);
  });

  it('never reads an aggregate or a user\'s identity (invariants 3 and 4)', () => {
    for (const name of CAPTURE_FILES) {
      expect(code(join(SRC, name)), name).not.toMatch(/AggregateRepository|readAggregate|\bAGG#|\bRANK#|\buserIdFromEvent\b|\bUserId\b|auth\/user-id/);
    }
  });

  it('is its own Lambda: the entry holds no SSM, Cognito or Apple client and shares nothing with the app router', () => {
    const entry = code(join(SRC, 'handlers', 'admin-capture.ts'));
    // The one SSM read is the nearby shops switch (M11-T33): GetParameter on one named parameter, nothing else.
    expect(entry).not.toMatch(/client-cognito|apple|api\/router|api\/config|PutParameter|GetParametersByPath|DeleteParameter/i);
    expect([...entry.matchAll(/Command\b/g)].length).toBeGreaterThan(0);
    expect(entry.match(/@aws-sdk\/client-ssm/g)).toHaveLength(1);
    for (const name of CAPTURE_FILES) expect(code(join(SRC, name)), name).not.toMatch(/createApi\b/);
  });

  it('reads the operator id from the token claims in one place only (operator.ts)', () => {
    for (const name of CAPTURE_FILES) expect(code(join(SRC, name)), name).not.toMatch(/\.claims|authorizer/);
  });

  it('the barcode lookup is given only the two reads, as a type', () => {
    expect(code(join(SRC, 'admin', 'capture-api.ts'))).toMatch(/Pick<Repository, 'getBeanByBarcode' \| 'getOpenFoodFactsCache'>/);
  });

  it('serves exactly the capture routes of the admin contract, with the contract\'s methods', () => {
    const contract = readFileSync(join(SRC, '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8');
    const text = code(join(SRC, 'admin', 'capture-api.ts'));
    const routes = [...text.matchAll(/operation: '(admin[A-Za-z]+)', method: '([A-Z]+)'/g)].map((match) => [match[1] ?? '', match[2] ?? '']);
    expect(routes.map(([id]) => id)).toEqual([...CAPTURE_OPERATIONS]);
    expect(routes).toHaveLength(15);
    for (const [id = '', method = ''] of routes) {
      const at = contract.indexOf(`operationId: ${id}`);
      expect(at, id).toBeGreaterThan(0);
      expect(contract.slice(contract.lastIndexOf('\n    ', at - 1) - 10, at), id).toMatch(new RegExp(`${method.toLowerCase()}:`));
    }
  });
});

describe('what only the capture code may use', () => {
  it('builds the keys of a visit, a bag and a photo in the capture repository only', () => {
    only(/\bcaptureVisitKey\b|\bcaptureBagKey\b|\bcapturePhotoKey\b|\bcapturePointerKey\b|\bcapturePhotoPrefix\b|\bcaptureVisitPartition\b/, ['repository/capture-repository.ts', 'repository/keys.ts']);
  });

  it('names the operator-captures prefix and the operator staging prefix in the capture photo store only', () => {
    only(/operator-captures|uploads\/operator/, ['images/capture-photo-store.ts']);
  });

  it('the app\'s routes and handlers know nothing of captures or of the capture photo store', () => {
    for (const file of files.filter((f) => rel(f).startsWith('api/') || rel(f) === 'handlers/api.ts')) {
      expect(code(file), rel(file)).not.toMatch(/capture-photo-store|capture-repository|operator-captures|CAPTURE_VISITS|CapturePhoto|\/admin\//);
    }
  });

  it('only the photo stores delete in S3, and only through the version deleter or for a refused picture copy', () => {
    // admin-photo-store.ts: the plain delete of a promoted copy whose save was refused.
    // awin-picture-store.ts: the copy of a deal's bag picture that is no longer listed, under `deals/` only.
    only(/DeleteObjectCommand/, ['images/admin-photo-store.ts', 'images/awin-picture-store.ts', 'images/photo-deletion-store.ts']);
    only(/deleteAllVersionsOf/, ['images/admin-photo-store.ts', 'images/capture-photo-store.ts', 'images/photo-deletion-store.ts']);
  });
});
