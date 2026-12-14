// Structural tests of the admin tutorial code (M10-T14, M10-T16): what it may touch and what no other code may touch.
// They read the sources, like write-structure.test.ts and structure.test.ts.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { TUTORIAL_OPERATIONS, TUTORIAL_ROUTES } from '../../src/admin/tutorial-api.ts';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
/** Source without comments, so prose that names a thing does not count. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

const TUTORIAL_FILES = ['admin/tutorial-api.ts', 'handlers/admin-tutorials.ts'];

describe('the admin tutorial code', () => {
  it('has the files this test is about', () => {
    expect(files.map(rel).filter((name) => /admin\/tutorial-api|admin-tutorials/.test(name)).sort()).toEqual([...TUTORIAL_FILES].sort());
  });

  it('the route module touches no table: no command, no key builder, no repository class', () => {
    expect(code(join(SRC, 'admin', 'tutorial-api.ts'))).not.toMatch(/Command\b|Repository\b|[a-z]Key\(|PREFIX|\.append\(|createAudit/);
  });

  it('only the tutorials entry builds the store, and the app\'s router and handler know nothing of the admin tutorials', () => {
    expect(files.filter((f) => /new TutorialStore\b/.test(code(f))).map(rel).sort()).toEqual(['handlers/admin-tutorials.ts', 'handlers/tutorials-read.ts']);
    for (const name of ['api/router.ts', 'handlers/api.ts', 'handlers/admin-read.ts', 'handlers/admin-write.ts']) expect(code(join(SRC, name)), name).not.toMatch(/admin\/tutorial-api|tutorial-store|TutorialStore/);
  });

  it('reads the operator\'s id from the token claims in operator.ts only, and no app caller\'s identity', () => {
    for (const name of TUTORIAL_FILES) expect(code(join(SRC, name)), name).not.toMatch(/\.claims|\buserIdFromEvent\b|\bUserId\b|auth\/user-id|\bnew Repository\b|\bSubscriptionRepository\b/);
    expect(code(join(SRC, 'admin', 'tutorial-api.ts'))).toMatch(/operatorFromEvent\(event, deps\.operatorClientId\)/);
  });

  it('is its own Lambda: no SSM, Cognito or Apple client, no app router', () => {
    for (const name of TUTORIAL_FILES) expect(code(join(SRC, name)), name).not.toMatch(/client-ssm|client-cognito|apple|api\/config|createApi\b|createAdminReadApi|createAdminWriteApi/i);
  });

  it('never reads an aggregate or a ranking (invariant 4)', () => {
    for (const name of TUTORIAL_FILES) {
      expect(code(join(SRC, name)), name).not.toMatch(/AggregateRepository|readAggregate|aggregate-read|aggregate-repository|ranking-read|\bAGG#|\bRANK#|aggregateAllKey|rankingKey/);
    }
  });

  it('logs no request body and no text', () => {
    const text = code(join(SRC, 'admin', 'tutorial-api.ts'));
    expect(text).not.toMatch(/console\.|log\([^)]*(?:body|text|param)/i);
  });
});

describe('the routes are those of the admin contract', () => {
  const contract = parse(readFileSync(join(SRC, '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8')) as {
    paths: Record<string, Record<string, { operationId?: string }>>;
  };
  const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
    Object.entries(item).flatMap(([method, operation]) => (operation.operationId === undefined ? [] : [{ path, method: method.toUpperCase(), id: operation.operationId }])),
  );

  it('serves exactly the tutorial operations of the contract, each under its own path and method', () => {
    const declared = operations.filter((operation) => operation.path.startsWith('/admin/tutorials'));
    expect([...TUTORIAL_OPERATIONS].sort()).toEqual(declared.map((operation) => operation.id).sort());
    for (const route of TUTORIAL_ROUTES) {
      const found = declared.find((operation) => operation.id === route.operation);
      expect(found?.method, route.operation).toBe(route.method);
      // The contract's path template as the route's pattern: every {parameter} is one path part.
      const template = (found?.path ?? '').replace(/\{[a-z_]+\}/g, '([^/]{1,64})');
      expect(route.pattern.source.replace(/\\\//g, '/'), route.operation).toBe(`^${template}$`);
    }
  });

  it('every route that changes something is behind the operator check and says so in the contract (own-record writes have no dry run; publish and, since M10-T26a, the picture withdrawal have one)', () => {
    const writes = operations.filter((operation) => operation.path.startsWith('/admin/tutorials') && operation.method !== 'GET').map((operation) => operation.id);
    expect(writes).toHaveLength(10);
    expect(operations.filter((operation) => operation.id.endsWith('DryRun') && operation.path.startsWith('/admin/tutorials')).map((operation) => operation.id).sort()).toEqual(['adminPublishTutorialDryRun', 'adminWithdrawTutorialPictureDryRun']);
  });
});
