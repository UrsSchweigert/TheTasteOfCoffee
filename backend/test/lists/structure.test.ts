// Editorial lists are the operator's pick, never an input of the community numbers: the repository is searched for every
// source that names them, and no aggregate or ranking code is among them (ADR 0083 point j, invariant 4).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((name) => name.split(sep).join('/'))
  .filter((name) => name.endsWith('.ts') && !name.startsWith('generated/'));
const code = (name: string): string => readFileSync(join(SRC, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const NAMES_LISTS = /editorial|EDITORIAL|listRoutes|['/]lists?\.ts'|\bdeps\.lists\b/;

/** Every source that may name the lists. A new one is added here on purpose. */
const ALLOWED = [
  'admin/read-api.ts',
  'admin/write-api.ts',
  'api/lists.ts',
  'api/router.ts',
  'api/routes/lists.ts',
  // The audit subject kind `editorial_list`: the id of a list in a record of an operator write.
  'audit/writer.ts',
  'handlers/admin-read.ts',
  'handlers/api.ts',
  'repository/admin-write-repository.ts',
  // The plan type of the operator writes names the audit subject kind.
  'repository/curated-store.ts',
  'repository/editorial-list-read.ts',
  'repository/editorial-list-store.ts',
  'repository/keys.ts',
];
const COMMUNITY = /^(aggregation\/|shelf-stats\/|handlers\/(nightly|highlight)|repository\/(aggregate|ranking|scan|existing-aggregates)|api\/(community|rankings|top-recipes|shelf-community))/;

describe('who reads the editorial lists', () => {
  it('only the list modules and the places that wire them', () => {
    expect(files.filter((name) => NAMES_LISTS.test(code(name))).sort()).toEqual(ALLOWED);
  });

  it('no aggregate or ranking code', () => {
    const community = files.filter((name) => COMMUNITY.test(name));
    expect(community.length).toBeGreaterThan(8);
    for (const name of community) expect(code(name), name).not.toMatch(NAMES_LISTS);
  });

  it('and the lists read no aggregate, ranking or user data', () => {
    for (const name of ['api/lists.ts', 'api/routes/lists.ts', 'repository/editorial-list-read.ts', 'repository/editorial-list-store.ts']) {
      expect(code(name), name).not.toMatch(/aggregate|ranking|AGG#|RANK#|userPk|PREFIX\.user/i);
    }
  });

  it('every write of a list is conditional', () => {
    const store = code('repository/editorial-list-store.ts');
    expect(store.match(/\bPut: \{/g)).toHaveLength(1);
    expect(store).toMatch(/ConditionExpression: 'attribute_not_exists\(pk\)'[\s\S]*ConditionExpression: '#revision = :read'/);
    expect(store).not.toMatch(/(?:Put|Update|Delete|BatchWrite|TransactWrite)Command/);
  });
});
