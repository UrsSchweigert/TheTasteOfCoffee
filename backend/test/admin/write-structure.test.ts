// Structural tests of the admin write code (M4-T37): what it may touch and what
// no other code may touch. They read the sources, like the tests of ADR 0043 and
// structure.test.ts (the read side).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { CURATED_PHOTO_OPERATIONS } from '../../src/admin/curated-photo-api.ts';
import { TUTORIAL_OPERATIONS } from '../../src/admin/tutorial-api.ts';
import { WRITE_OPERATIONS } from '../../src/admin/write-api.ts';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
/** Source without comments, so prose that names a thing does not count. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

const WRITE_REPOSITORY = 'repository/admin-write-repository.ts';
const WRITE_FILES = ['admin/write-api.ts', 'handlers/admin-write.ts', WRITE_REPOSITORY];
const only = (pattern: RegExp, allowed: readonly string[]): void => {
  expect(files.filter((f) => pattern.test(code(f))).map(rel).sort()).toEqual([...allowed].sort());
};

describe('the admin write code', () => {
  it('has the files this test is about', () => {
    expect(files.map(rel).filter((name) => /admin-write|write-api/.test(name)).sort()).toEqual([...WRITE_FILES].sort());
  });

  it('builds the write-only keys (confirmation, closed decision, stored threshold) in the admin write repository alone', () => {
    only(/\badminConfirmationKey\b|\badminClosedKey\b|\bthresholdKey\b|PREFIX\.adminConfirmation|PREFIX\.adminClosed/, [WRITE_REPOSITORY, 'repository/keys.ts']);
  });

  it('reads the stored thresholds in the admin repositories only', () => {
    only(/\bthresholdPartition\b/, ['repository/admin-repository.ts', 'repository/keys.ts']);
  });

  it('is the only module that writes the moderation items and the placement registry', () => {
    // Writers are those that name the key builder next to a write command; the app's shelf create only checks the item inside a transaction.
    const writers = files.filter((f) => /moderatedBeanKey|placementRegistryKey/.test(code(f)) && /\bPutCommand\b|\bDeleteCommand\b|\bUpdateCommand\b|Put:|Delete:|Update:/.test(code(f))).map(rel).sort();
    // M19-T36: the app repository's code moved into files per family; the shelf file holds the ConditionCheck, the counters file the registry read.
    expect(writers).toEqual([WRITE_REPOSITORY, 'repository/repository-counters.ts', 'repository/repository-shelf.ts'].sort());
    // repository.ts holds the registry only for its read, and the moderation item only as a ConditionCheck.
    const app = code(join(SRC, 'repository', 'repository-shelf.ts'));
    expect(app).not.toMatch(/Item:\s*\{[^}]*moderatedBeanKey/);
    expect(app.match(/moderatedBeanKey/g)?.length).toBe(2);
    // The one use is the ConditionCheck builder, which only the shelf create and replace put into their transactions.
    expect(app).toMatch(/Key: moderatedBeanKey\(beanId\),\s*ConditionExpression: 'attribute_not_exists\(pk\) OR #state <> :blocked'/);
    expect(app.match(/ConditionCheck: beanNotBlocked\(/g)?.length).toBe(2);
  });

  it('only the write entry builds the write repository, and the app\'s router and handler know nothing of the admin write', () => {
    only(/new AdminWriteRepository\b/, ['handlers/admin-write.ts']);
    for (const name of ['api/router.ts', 'handlers/api.ts', 'handlers/admin-read.ts']) expect(code(join(SRC, name)), name).not.toMatch(/admin-write|AdminWriteRepository|write-api/);
  });

  it('the route module touches no table: no command, no key builder, no repository class', () => {
    expect(code(join(SRC, 'admin', 'write-api.ts'))).not.toMatch(/Command\b|Repository\b|[a-z]Key\(|PREFIX|\.append\(|createAudit/);
  });

  it('reads the operator\'s id from the token claims in operator.ts only, and no app caller\'s identity anywhere', () => {
    for (const name of WRITE_FILES) {
      const text = code(join(SRC, name));
      expect(text, name).not.toMatch(/\.claims|\buserIdFromEvent\b|\bUserId\b|auth\/user-id|\bnew Repository\b|\bSubscriptionRepository\b/);
    }
    expect(code(join(SRC, 'admin', 'write-api.ts'))).toMatch(/operatorFromEvent\(event, deps\.operatorClientId\)/);
  });

  it('never reads an aggregate or a ranking (invariant 4: nothing in an admin write response shows one)', () => {
    for (const name of WRITE_FILES) {
      expect(code(join(SRC, name)), name).not.toMatch(/AggregateRepository|readAggregate|aggregate-read|aggregate-repository|ranking-read|\bAGG#|\bRANK#|PREFIX\.aggregate|PREFIX\.ranking|aggregateAllKey|aggregateMethodKey|aggregateTopKey|rankingKey/);
    }
  });

  it('is its own Lambda: the entry holds no SSM, Cognito or Apple client, reaches S3 only through images/admin-photo-store.ts (the photos of a decided submission, M8-T10) and shares nothing with the app router', () => {
    const entry = code(join(SRC, 'handlers', 'admin-write.ts'));
    expect(entry).not.toMatch(/client-s3|client-ssm|client-cognito|apple|api\/router|api\/config/i);
    expect(entry).toMatch(/images\/admin-photo-store\.ts/);
    for (const name of WRITE_FILES) expect(code(join(SRC, name)), name).not.toMatch(/createApi\b|createAdminReadApi/);
  });

  it('every applied write spends its confirmation and writes its audit record in the same transaction: each apply method has both', () => {
    const text = code(join(SRC, WRITE_REPOSITORY));
    const applies = [...text.matchAll(/public async apply[A-Za-z]+\(/g)].length;
    expect(applies).toBe(9);
    // The five first writes spend and audit in their own method; the four curated ones (M8-T10) all go through #applyPlan, which does it once.
    expect(text.match(/this\.#applyPlan\(/g)?.length).toBe(4);
    expect(text.match(/this\.#spend\(/g)?.length).toBe(applies - 4 + 1);
    expect(text.match(/\.\.\.this\.#auditPuts\(/g)?.length).toBe(applies - 4 + 1);
    // One transaction per write; nothing else sends a write command.
    expect(text.match(/new TransactWriteCommand\(/g)?.length).toBe(1);
    expect(text.match(/new PutCommand\(/g)?.length).toBe(1);
    expect(text).not.toMatch(/new (?:Update|Delete|BatchWrite)Command\(|AuditRepository|\.append\(/);
  });

  it('every write is conditional: each Put and Delete of the repository carries a ConditionExpression', () => {
    const text = code(join(SRC, WRITE_REPOSITORY));
    const writes = text.match(/\b(?:Put|Delete)\s*:\s*\{|new PutCommand\(/g)?.length ?? 0;
    const conditions = text.match(/ConditionExpression/g)?.length ?? 0;
    expect(writes).toBeGreaterThan(0);
    expect(conditions).toBeGreaterThanOrEqual(writes);
  });

  it('writes no string that a caller could type into a record: the audit record takes ids only (invariant 1)', () => {
    const text = code(join(SRC, WRITE_REPOSITORY));
    expect(text).not.toMatch(/message|free.?text|\.note\b/i);
  });
});

describe('the routes are those of the admin contract, and only those this task owns', () => {
  const contract = parse(readFileSync(join(SRC, '..', '..', 'contracts', 'admin.openapi.yaml'), 'utf8')) as {
    paths: Record<string, { post?: { operationId: string } }>;
  };
  const posts = Object.entries(contract.paths).flatMap(([path, item]) => (item.post === undefined ? [] : [{ path, id: item.post.operationId }]));

  it('each route of the module is a POST operation of the contract, under that operationId', () => {
    expect(WRITE_OPERATIONS).toHaveLength(18);
    for (const operation of WRITE_OPERATIONS) {
      const found = posts.find((post) => post.id === operation);
      expect(found, operation).toBeDefined();
      expect(operation.endsWith('DryRun') === (found?.path.endsWith('/dry_run') ?? false), operation).toBe(true);
    }
  });

  it('every other POST of the contract belongs to a later task (M7, M8), named here so a new one is noticed', () => {
    const later = new Set([
      'adminSetBrandRoasterLink',
      'adminSetBrandRoasterLinkDryRun',
      'adminSetContributor',
      'adminSetContributorDryRun',
      // M11 (ADR 0088): the capture routes (M11-T5) and the capture picture (M11-T22).
      'adminStartVisit',
      'adminCreateCapture',
      'adminCreateCapturePhoto',
      'adminCompleteCapturePhoto',
      'adminChooseCapturePicture',
      'adminCapturePictureDryRun',
      // M11-T4 (ADR 0088 points 9 and 10): the analysis start and the capture proposal decision, with their dry runs.
      'adminStartAnalysis',
      'adminStartAnalysisDryRun',
      'adminDecideCaptureProposal',
      'adminDecideCaptureProposalDryRun',
      // The editorial list edit and publication, each with a dry run: in the contract, not served yet.
      'adminEditList',
      'adminEditListDryRun',
      'adminPublishList',
      'adminPublishListDryRun',
    ]);
    // The tutorial routes (M10-T14, M10-T16) are served by their own Lambda (src/admin/tutorial-api.ts), like the capture routes;
    // the package photo routes (ADR 0118 point 13) are in the write Lambda but not confirmed writes (src/admin/curated-photo-api.ts).
    const open = posts.map((post) => post.id).filter((id) => !WRITE_OPERATIONS.includes(id) && !later.has(id) && !TUTORIAL_OPERATIONS.includes(id) && !CURATED_PHOTO_OPERATIONS.includes(id));
    expect(open).toEqual([]);
  });
});
