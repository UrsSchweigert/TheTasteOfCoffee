// Structural tests of the operator shelf statistics (ADR 0086 point 2): which files may touch the statistics
// module and its key layout, that no app response schema has the statistics item's shape, and that the admin read
// side cannot write. They read the sources and the contracts, like the tests of ADR 0043.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = join(BACKEND, 'src');
const REPO = join(BACKEND, '..');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => join(SRC, name));
const rel = (file: string): string => relative(SRC, file).split(sep).join('/');
/** Source without comments, so prose that names a thing does not count. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

/** The files that may know the statistics: the module itself, the nightly job (writes), the admin read function and its route (read). */
const ALLOWED = ['admin/read-api.ts', 'handlers/admin-read.ts', 'handlers/nightly-aggregates.ts'];
const MODULE = files.filter((f) => rel(f).startsWith('shelf-stats/'));
/** What names the module or its keys. The partition text is in layout.ts only; the module is reached by its path. */
const NAMES_STATS = /shelf-stats\/|ADMIN#SHELFSTATS|SHELF_STATS_PARTITION|SHELF_STATS_BEAN_PREFIX|shelfStatsBeanKey|shelfStatsMetaKey|ShelfStatsStore|ShelfStatsReader|ShelfStatsRun|ShelfStatsAccumulator/;

describe('who may touch the statistics module and its key prefix', () => {
  it('has the module this test is about', () => {
    expect(MODULE.map(rel).sort()).toEqual(['shelf-stats/compute.ts', 'shelf-stats/layout.ts', 'shelf-stats/read.ts', 'shelf-stats/schema.ts', 'shelf-stats/store.ts']);
  });

  it('only the nightly job, the admin read function and its route name it; no app handler, the export, readAggregate or a paid route does', () => {
    const users = files.filter((f) => !rel(f).startsWith('shelf-stats/') && NAMES_STATS.test(code(f))).map(rel);
    expect(users.sort()).toEqual(ALLOWED);
  });

  it('the app side imports nothing of it, by any path: no file under api/, no app handler, no export, no aggregate read', () => {
    const app = files.filter((f) => rel(f).startsWith('api/') || ['handlers/api.ts', 'handlers/pictures.ts', 'handlers/tutorials-read.ts', 'handlers/coach.ts'].includes(rel(f)) || /aggregate-read|ranking-read|export/.test(rel(f)));
    expect(app.length).toBeGreaterThan(20);
    for (const file of app) expect(code(file), rel(file)).not.toMatch(NAMES_STATS);
    for (const file of app) expect(code(file), rel(file)).not.toMatch(/ADMIN#|shelf_stats|adminListShelfStats/);
  });

  it('the repository and the scan know a generic pass only, never the statistics module or its prefix', () => {
    for (const file of files.filter((f) => rel(f).startsWith('repository/'))) expect(code(file), rel(file)).not.toMatch(NAMES_STATS);
  });

  it('the partition text exists in one source file of the backend (layout.ts) and equals the infra constant', () => {
    expect(files.filter((f) => code(f).includes('ADMIN#SHELFSTATS')).map(rel)).toEqual(['shelf-stats/layout.ts']);
    const infra = readFileSync(join(REPO, 'infra', 'src', 'shelf-stats.ts'), 'utf8');
    expect(infra).toContain("export const SHELF_STATS_PARTITION = 'ADMIN#SHELFSTATS';");
  });
});

describe('the read side cannot write, and the write side is not reachable from the admin read function', () => {
  it('the reader and the shared schema hold no write, no Scan and no batch module', () => {
    for (const name of ['shelf-stats/read.ts', 'shelf-stats/schema.ts', 'shelf-stats/layout.ts', 'shelf-stats/compute.ts']) {
      expect(code(join(SRC, name)), name).not.toMatch(/PutCommand|UpdateCommand|DeleteCommand|TransactWriteCommand|BatchWriteCommand|ScanCommand|batch-write|aggregate-write|store\.ts/);
    }
  });

  it('the admin read function imports the reader, not the store', () => {
    const entry = code(join(SRC, 'handlers', 'admin-read.ts'));
    expect(entry).toMatch(/shelf-stats\/read\.ts/);
    expect(entry).not.toMatch(/shelf-stats\/store\.ts/);
    expect(code(join(SRC, 'admin', 'read-api.ts'))).not.toMatch(/shelf-stats\/store\.ts/);
  });

  it('the nightly job imports the store, not the reader, and writes the statistics only through the store', () => {
    const entry = code(join(SRC, 'handlers', 'nightly-aggregates.ts'));
    expect(entry).toMatch(/shelf-stats\/store\.ts/);
    expect(entry).not.toMatch(/shelf-stats\/read\.ts/);
  });

  it('the store writes only keys of its own partition', () => {
    const store = code(join(SRC, 'shelf-stats', 'store.ts'));
    expect(store).not.toMatch(/PREFIX\.|repository\/keys\.ts|aggregate-write/);
    const literal = [...store.matchAll(/\{\s*pk:\s*([^,}\s]+)/g)].map((m) => m[1]);
    expect(literal.length).toBeGreaterThan(0);
    for (const pk of literal) expect(pk).toBe('SHELF_STATS_PARTITION');
  });
});

/** The property names of every schema of an OpenAPI document. */
function schemaProperties(file: string): Map<string, Set<string>> {
  const doc = parse(readFileSync(file, 'utf8')) as { components: { schemas: Record<string, unknown> } };
  const found = new Map<string, Set<string>>();
  const walk = (name: string, value: unknown, into: Set<string>): void => {
    if (typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(name, item, into);
      return;
    }
    const record = value as Record<string, unknown>;
    if (typeof record.properties === 'object' && record.properties !== null) for (const key of Object.keys(record.properties)) into.add(key);
    for (const item of Object.values(record)) walk(name, item, into);
  };
  for (const [name, schema] of Object.entries(doc.components.schemas)) {
    const into = new Set<string>();
    walk(name, schema, into);
    found.set(name, into);
  }
  return found;
}

describe('no app response schema has the shape of the statistics item', () => {
  // The field set of AdminShelfStatsItem and of its boxplot, from the admin contract itself: never bare words such as n or bags.
  const admin = parse(readFileSync(join(REPO, 'contracts', 'admin.openapi.yaml'), 'utf8')) as { components: { schemas: Record<string, { properties: Record<string, unknown> }> } };
  const ITEM_FIELDS = Object.keys(admin.components.schemas.AdminShelfStatsItem?.properties ?? {});
  const BOX_FIELDS = Object.keys(admin.components.schemas.ShelfDaysBoxplot?.properties ?? {});

  it('reads the field sets from the contract', () => {
    expect(ITEM_FIELDS.sort()).toEqual(['bags', 'bean_id', 'days_until_finished', 'finished_bags', 'finished_with_date', 'left_out', 'name', 'people']);
    expect(BOX_FIELDS.sort()).toEqual(['n', 'p25', 'p5', 'p50', 'p75', 'p95']);
  });

  it('no schema of the app contract holds the distinctive fields of the item, or the five percentiles together', () => {
    const app = schemaProperties(join(REPO, 'contracts', 'openapi.yaml'));
    expect(app.size).toBeGreaterThan(100);
    const distinctive = ITEM_FIELDS.filter((field) => field !== 'bean_id' && field !== 'name' && field !== 'people' && field !== 'bags');
    for (const [name, properties] of app) {
      // Any two of the distinctive fields together is the item's shape; so is the whole boxplot.
      expect(distinctive.filter((field) => properties.has(field)).length, `${name} has fields of the statistics item`).toBeLessThan(2);
      expect(BOX_FIELDS.filter((field) => field !== 'n').every((field) => properties.has(field)), `${name} has the five percentiles`).toBe(false);
      expect(properties.has('days_until_finished'), name).toBe(false);
    }
  });

  it('the generated app schemas hold none of them either', () => {
    const generated = readFileSync(join(SRC, 'generated', 'contract.ts'), 'utf8');
    for (const field of ['finished_with_date', 'left_out', 'days_until_finished', 'AdminShelfStats', 'ShelfDaysBoxplot']) expect(generated, field).not.toContain(field);
  });

  it('the app contract has no path of the statistics', () => {
    expect(readFileSync(join(REPO, 'contracts', 'openapi.yaml'), 'utf8')).not.toMatch(/shelf_stats|shelfstats/i);
  });
});
