// M19-T31: the admin read role's table statement carries a `dynamodb:LeadingKeys` condition, and the list in it is
// checked against the code. The key prefixes come from the key builders (backend/src/repository/keys.ts) of the
// modules the handler uses to read: the repository and store files that backend/src/handlers/admin-read.ts imports
// itself. The handler's bundle also reaches other files that use key builders (shared helpers, the barrel
// repository/index.ts); each of them is listed in NOT_READ with a reason, so a new one fails until a human decides.
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { ADMIN_READ_LEADING_KEYS } from '../src/admin.ts';
import { STAGES } from '../src/config.ts';
import { testApp } from './helpers.ts';
import { keyPrefixesUsedBy, reachableSourceFiles, sourceText } from './sdk-commands.ts';

const HANDLER = 'src/handlers/admin-read.ts';
const KEYS = 'src/repository/keys.ts';

/** Reachable files that use key builders but are not read modules of this handler. One reason each. */
const NOT_READ: Readonly<Record<string, string>> = {
  'src/repository/aggregate-read.ts': 'reached through repository/admin-coffees-read.ts for the counts of the coffee list, which reads BEAN#<id> items only (BEAN#* is in the list); its ranking and community reads are the API function\'s',
  'src/repository/repository-core.ts': 'the guarded transaction and read helpers that repository/contributor-store.ts imports; the admin reads take only its consistent read of a key their own module built (the tombstone key it can build is DELETED#<id>, which is in the list)',
  'src/repository/batch-get.ts': 'sends the keys its caller built and builds none (it imports the Key type only)',
  'src/repository/moderation-read.ts': 'reached through repository/editorial-list-store.ts, which checks that a coffee is not hidden or blocked (the list writes, and the free flag of the admin read); MODERATED_BEANS* is in the list',
  'src/repository/admin-write-repository.ts': 'reached through the repository/index.ts barrel; the write repository is built by no read route (M4-T37 routes get their own function)',
  'src/repository/awin-deal-store.ts': 'reached through the repository/index.ts barrel, by way of the write repository\'s deal removal; the admin read function is not given a deal store, so its role has no grant on AWIN_DEALS',
  'src/repository/audit-repository.ts': 'reached through the repository/index.ts barrel; the admin read store has its own audit queries',
  'src/repository/coach-repository.ts': 'reached through the repository/index.ts barrel; the coach is not served by this function',
  'src/repository/repository-shelf-community.ts': 'reached through the repository/index.ts barrel; the caller\'s own shelf and brews for GET /shelf_community (M4-T47) are the API function\'s, in the caller\'s partition; no admin route reads them',
  'src/repository/repository-sync.ts': 'reached through the repository/index.ts barrel; the change markers, deletion records and idempotency keys are the API function\'s, in the caller\'s partition (M19-T60, M19-T63); no admin route reads them',
  'src/repository/subscription-repository.ts': 'reached through the repository/index.ts barrel; the admin read store reads the subscription items itself',
  'src/repository/validation-repository.ts': 'reached through the repository/index.ts barrel; validation marks are written by the nightly job',
};

/** A derived prefix that the list holds narrower: of the CoffeeDB items the coffee list reads the kept record of a coffee only. */
const NARROWED: Readonly<Record<string, string>> = { 'CDB#*': 'CDB#COFFEE#*' };

/** The relative imports of a source file, as paths relative to backend/. */
function directImports(file: string): string[] {
  const dir = file.slice(0, file.lastIndexOf('/'));
  const found: string[] = [];
  for (const m of sourceText(file).matchAll(/^\s*(?:import|export)\s[^;]*?from\s+'(\.[^']+)'/gms)) {
    const parts = `${dir}/${m[1] ?? ''}`.split('/');
    const out: string[] = [];
    for (const p of parts) {
      if (p === '..') out.pop();
      else if (p !== '.') out.push(p);
    }
    found.push(out.join('/'));
  }
  return found;
}

async function classify(): Promise<{ read: string[]; other: string[] }> {
  const reachable = (await reachableSourceFiles('admin-read')).filter((f) => f !== KEYS);
  const users = reachable.filter((f) => /from\s+'[^']*\/keys\.ts'|from\s+'\.\/keys\.ts'/.test(sourceText(f)));
  const imported = new Set(directImports(HANDLER));
  return { read: users.filter((f) => imported.has(f)), other: users.filter((f) => !imported.has(f)) };
}

// The shelf statistics partition is deliberately not in this list: the separate ShelfStatsRead statement covers it, and the
// structural test of the statistics module (backend/test/shelf-stats/structure.test.ts) compares the partition constant.
describe('the admin read role and the key prefixes of its code', () => {
  it('has a read module for the table, and every other reachable key user is listed with a reason', async () => {
    const { read, other } = await classify();
    expect(read.sort()).toEqual([
      'src/repository/admin-coffees-read.ts',
      'src/repository/admin-repository.ts',
      'src/repository/contributor-store.ts',
      'src/repository/curated-store.ts',
      'src/repository/editorial-list-store.ts',
      'src/repository/tutorial-photo-read.ts',
      'src/repository/unverified-beans-read.ts',
      // Reads each listed coffee's catalogue name from its BEAN#<id> / META item (BEAN#* is already a prefix of the list).
      'src/shelf-stats/read.ts',
    ]);
    expect(other.sort()).toEqual(Object.keys(NOT_READ).sort());
    for (const reason of Object.values(NOT_READ)) expect(reason.length).toBeGreaterThan(20);
  }, 60_000);

  it('lists in ADMIN_READ_LEADING_KEYS exactly the partition-key prefixes of the read modules', async () => {
    const { read } = await classify();
    const derived = keyPrefixesUsedBy(read);
    // A partition key built inline (a literal, not a key builder) would be invisible to the derivation.
    expect(derived.rawPkLiterals).toEqual([]);
    expect([...ADMIN_READ_LEADING_KEYS]).toEqual(derived.prefixes.map((prefix) => NARROWED[prefix] ?? prefix));
  }, 60_000);

  it('lists wildcard patterns without duplicates, and none of the gsi1 partitions', () => {
    expect([...ADMIN_READ_LEADING_KEYS].every((p) => p.endsWith('*'))).toBe(true);
    expect(new Set(ADMIN_READ_LEADING_KEYS).size).toBe(ADMIN_READ_LEADING_KEYS.length);
    // The review queue and the feedback list are read through gsi1, not through the table statement.
    expect(ADMIN_READ_LEADING_KEYS).not.toContain('REVIEW#*');
    expect(ADMIN_READ_LEADING_KEYS).not.toContain('FEEDBACK#*');
    // The rating list (COACH_RATING#ALL) is an index partition too; a rating itself is in a USER# partition.
    expect(ADMIN_READ_LEADING_KEYS.filter((key) => key.startsWith('COACH_RATING'))).toEqual([]);
  });
});

describe.each(STAGES)('stage %s: the synthesised role', (stage) => {
  const core = testApp({ context: { stage } }).stages[0]?.core;
  if (core === undefined) throw new Error(`stage ${stage} missing`);
  interface Stmt { Sid?: string; Action: string | string[]; Condition?: unknown }
  const roles = Object.values(
    (Template.fromStack(core).toJSON() as { Resources: Record<string, { Type: string; Properties: { RoleName?: string; Policies?: { PolicyDocument: { Statement: Stmt[] } }[] } }> }).Resources,
  ).filter((r) => r.Type === 'AWS::IAM::Role');
  const statementsOf = (name: string): Stmt[] =>
    (roles.find((r) => r.Properties.RoleName === name)?.Properties.Policies ?? []).flatMap((p) => p.PolicyDocument.Statement);

  it('carries ForAllValues:StringLike on dynamodb:LeadingKeys on the Table statement of admin-read', () => {
    const table = statementsOf(`cupmark-${stage}-admin-read`).find((s) => s.Sid === 'Table');
    expect(table?.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [...ADMIN_READ_LEADING_KEYS] } });
  });

  it('keeps the index statement of admin-read as it was (the key of an index is not a table key)', () => {
    const index = statementsOf(`cupmark-${stage}-admin-read`).find((s) => s.Sid === 'FeedbackIndex');
    expect(index?.Action).toBe('dynamodb:Query');
    expect(index?.Condition).toBeUndefined();
  });

  it('changes no other role: no other function role has a LeadingKeys condition except the ones that had it before', () => {
    const withCondition = roles
      .filter((r) => (r.Properties.Policies ?? []).some((p) => p.PolicyDocument.Statement.some((s) => JSON.stringify(s.Condition ?? '').includes('dynamodb:LeadingKeys'))))
      .map((r) => r.Properties.RoleName)
      .sort();
    expect(withCondition).toEqual(
      [`cupmark-${stage}-admin-read`, `cupmark-${stage}-admin-write`, `cupmark-${stage}-coach`, `cupmark-${stage}-nightly-aggregates`, `cupmark-${stage}-pictures`, ...(stage === 'dev' ? [`cupmark-${stage}-highlight-daily`] : [])].sort(),
    );
  });
});
