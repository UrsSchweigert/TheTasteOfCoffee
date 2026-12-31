// Operator shelf statistics (ADR 0086): finished_date on a shelf entry (M16-T1, openapi 0.44.0), the admin read route
// GET /admin/shelf_stats (M16-T4, admin 0.13.0) and the consent flag contribute_shelf_statistics (M16-T5, openapi 0.44.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileComponentSchemas, loadOpenApi } from '../lib/openapi.mjs';
import { compileAdminSchemas, loadAdminOpenApi } from '../lib/admin.mjs';

const app = loadOpenApi();
const admin = loadAdminOpenApi();
const appValidate = compileComponentSchemas(app);
const adminValidate = compileAdminSchemas(admin);
const ID = '01JD8Z5Y3V9Q6M2K4N7P8R0S1T';
const atLeast = (version, [maj, min]) => { const [a, b] = version.split('.').map(Number); return a > maj || (a === maj && b >= min); };
const flat = (text) => text.replace(/\s+/g, ' ');

// ---- M16-T1: finished_date ----

const entry = (extra) => ({ vocabulary_version: 7, bean_id: ID, purchase_date: '2026-12-01', ...extra });

test('the versions are at least 0.44.0 (app) and 0.14.0 (admin)', () => {
  assert.ok(atLeast(app.info.version, [0, 44]), app.info.version);
  assert.ok(atLeast(admin.info.version, [0, 14]), admin.info.version);
});

test('ShelfEntryInput.finished_date is an optional CalendarDate that needs finished', () => {
  const input = app.components.schemas.ShelfEntryInput;
  assert.ok(!input.required.includes('finished_date'));
  assert.equal(input.properties.finished_date.$ref, '#/components/schemas/CalendarDate');
  assert.deepEqual(input.dependentRequired, { finished_date: ['finished'] });
  assert.deepEqual(appValidate('ShelfEntryInput', entry({ finished: true, finished_date: '2026-12-17' })), []);
  assert.deepEqual(appValidate('ShelfEntryInput', entry({ finished: true })), []);
  assert.deepEqual(appValidate('ShelfEntryInput', entry({})), []);
  assert.notDeepEqual(appValidate('ShelfEntryInput', entry({ finished_date: '2026-12-17' })), [], 'no finished, no date');
  assert.notDeepEqual(appValidate('ShelfEntryInput', entry({ finished: true, finished_date: '17.12.2026' })), []);
  assert.notDeepEqual(appValidate('ShelfEntryInput', entry({ finished: true, finished_date: '2026-12-17T10:00:00Z' })), []);
  assert.notDeepEqual(appValidate('ShelfEntryInput', entry({ finished: true, finished_date: 'yesterday' })), []);
});

test('finished_date says: device date, can be faked, full replace; the added day is no field', () => {
  const text = flat(app.components.schemas.ShelfEntryInput.properties.finished_date.description);
  assert.match(text, /device's local calendar date/);
  assert.match(text, /faked/);
  assert.match(text, /full replace/);
  assert.match(text, /creation time/);
  assert.equal(app.components.schemas.ShelfEntryInput.properties.added_date, undefined);
});

test('the shelf entry answer carries finished_date and the export has the column after finished', () => {
  const values = app.components.schemas.ShelfEntry;
  assert.ok(JSON.stringify(values).includes('#/components/schemas/ShelfEntryInput'), 'ShelfEntry takes its values from ShelfEntryInput');
  const csv = app.paths['/export'].get.responses['200'].content['text/csv'];
  const cols = csv['x-csv-columns'];
  assert.equal(cols[cols.indexOf('finished') + 1], 'finished_date');
  const description = app.paths['/export'].get.description;
  assert.match(description, /\| `finished_date` \| shelf_entry \| CalendarDate/);
  assert.match(description, /price_band,finished,finished_date,position/);
});

// ---- M16-T5: contribute_shelf_statistics ----

test('Consent.contribute_shelf_statistics is an optional boolean, default false, independent of the aggregates flag', () => {
  const consent = app.components.schemas.Consent;
  assert.deepEqual(consent.required, ['contribute_to_aggregates']);
  const field = consent.properties.contribute_shelf_statistics;
  assert.equal(field.type, 'boolean');
  assert.equal(field.default, false);
  const text = flat(field.description);
  assert.match(text, /my shelf contents feed combined statistics per coffee that only the operator sees, without a name/i);
  assert.match(text, /omits the field sets it to false/);
  assert.match(text, /full replace/);
  assert.match(text, /independent/);
  const base = { locale: 'en', consent: { contribute_to_aggregates: false } };
  assert.deepEqual(appValidate('ProfileInput', base), []);
  assert.deepEqual(appValidate('ProfileInput', { ...base, consent: { contribute_to_aggregates: false, contribute_shelf_statistics: true } }), []);
  assert.deepEqual(appValidate('ProfileInput', { ...base, consent: { contribute_to_aggregates: true, contribute_shelf_statistics: false } }), []);
  assert.notDeepEqual(appValidate('ProfileInput', { ...base, consent: { contribute_to_aggregates: false, contribute_shelf_statistics: 'yes' } }), []);
  assert.notDeepEqual(appValidate('ProfileInput', { ...base, consent: { contribute_to_aggregates: false, shelf_statistics: true } }), []);
});

test('the profile export has the contribute_shelf_statistics column after sharing_opt_out', () => {
  const cols = app.paths['/export'].get.responses['200'].content['text/csv']['x-csv-columns'];
  assert.equal(cols[cols.indexOf('sharing_opt_out') + 1], 'contribute_shelf_statistics');
  assert.match(app.paths['/export'].get.description, /\| `contribute_shelf_statistics` \| profile \| boolean/);
  assert.match(app.paths['/export'].get.description, /columns: item_type,locale,contribute_to_aggregates,ai_coach,coach_review,sharing_opt_out,contribute_shelf_statistics,/);
});

// ---- M16-T4: GET /admin/shelf_stats ----

const stats = (extra) => ({
  bean_id: ID, people: 3, days_until_finished: { p5: 10, p25: 12.5, p50: 15, p75: 17.5, p95: 20, n: 3 }, ...extra,
});
const page = (items, extra) => ({ enabled: true, computed_at: '2026-12-18T02:00:00Z', items, ...extra });

test('GET /admin/shelf_stats is an admin read route and not in the app contract', () => {
  const op = admin.paths['/admin/shelf_stats'].get;
  assert.deepEqual(Object.keys(admin.paths['/admin/shelf_stats']), ['get']);
  assert.equal(op.operationId, 'adminListShelfStats');
  assert.deepEqual(Object.keys(op.responses).sort(), ['200', '400', '401', '403', '429']);
  assert.deepEqual(op.parameters.map((p) => p.$ref), ['#/components/parameters/Cursor', '#/components/parameters/Limit']);
  assert.ok(!Object.keys(app.paths).some((r) => r.includes('shelf_stats')));
  assert.ok(!Object.keys(app.components.schemas).some((n) => n.includes('ShelfStats')));
});

test('the shelf statistics schemas accept the documented shapes', () => {
  assert.deepEqual(adminValidate('AdminShelfStatsPage', page([stats()], { next_cursor: 'abc_-1' })), []);
  assert.deepEqual(adminValidate('AdminShelfStatsPage', { enabled: false, items: [] }), []);
  assert.deepEqual(adminValidate('AdminShelfStatsPage', page([stats({ days_until_finished: { n: 0 } })])), []);
  assert.deepEqual(adminValidate('AdminShelfStatsPage', page([stats({ days_until_finished: { p5: 4, p25: 4, p50: 4, p75: 4, p95: 4, n: 3 } })])), []);
});

test('the shelf statistics schemas refuse a mean, a median, a person, an entry id, a name and out-of-range numbers', () => {
  const bad = (item) => assert.notDeepEqual(adminValidate('AdminShelfStatsPage', page([item])), [], JSON.stringify(item));
  bad(stats({ mean: 12 }));
  bad(stats({ median: 12 }));
  bad(stats({ user_id: '3f2b8c1e-5d7a-4e9b-8c3d-2a1b4c5d6e7f' }));
  bad(stats({ shelf_entry_id: ID }));
  bad(stats({ name: '' }));
  bad(stats({ name: 'x'.repeat(151) }));
  bad(stats({ name: 42 }));
  bad(stats({ days_until_finished: { p5: 1, p25: 2, p50: 3, p75: 4, p95: 5, n: 2, mean: 3 } }));
  bad(stats({ days_until_finished: { p5: 1, p25: 2, p50: 3, p75: 4, n: 2 } }));
  bad(stats({ days_until_finished: { p5: -1, p25: 2, p50: 3, p75: 4, p95: 5, n: 2 } }));
  bad(stats({ days_until_finished: { p5: 1, p25: 2, p50: 3, p75: 4, p95: 5 } }));
  bad(stats({ people: -1 }));
  bad(stats({ people: 3.5 }));
  for (const people of [0, 1, 2]) bad(stats({ people }));
  for (const field of ['bags', 'finished_bags', 'finished_with_date', 'left_out']) bad(stats({ [field]: 3 }));
  bad(stats({ bean_id: 'ethiopia' }));
  const { days_until_finished, ...missing } = stats();
  bad(missing);
  assert.notDeepEqual(adminValidate('AdminShelfStatsPage', page([stats()], { total: 3 })), []);
  assert.notDeepEqual(adminValidate('AdminShelfStatsPage', { items: [] }), [], 'enabled is required');
});

test('an item may carry the catalogue name, optional, response only and marked as catalogue text', () => {
  assert.deepEqual(adminValidate('AdminShelfStatsPage', page([stats({ name: 'Ethiopia Guji' })])), []);
  assert.deepEqual(adminValidate('AdminShelfStatsPage', page([stats()])), []);
  const item = admin.components.schemas.AdminShelfStatsItem;
  assert.ok(!item.required.includes('name'));
  assert.equal(item.properties.name['x-free-text-from'], 'open_food_facts');
  assert.equal(item.properties.name.readOnly, true);
  assert.equal(item.properties.name.maxLength, 150);
});

test('no field of the statistics is a string except the bean id, the name, the timestamp and the cursor, and every number is bounded', () => {
  const names = ['AdminShelfStatsPage', 'AdminShelfStatsItem', 'ShelfDaysBoxplot', 'ShelfDays'];
  const walk = (node, path, seen = new Set()) => {
    if (node?.$ref) {
      const name = node.$ref.split('/').pop();
      if (seen.has(name)) return [];
      seen.add(name);
      return walk(admin.components.schemas[name], `${path}>${name}`, seen);
    }
    const out = [];
    if (node?.type === 'string') out.push(path);
    if (node?.type === 'number' || node?.type === 'integer') {
      assert.ok(node.minimum !== undefined && node.maximum !== undefined, `${path} needs bounds`);
    }
    for (const [key, child] of Object.entries(node?.properties ?? {})) out.push(...walk(child, `${path}.${key}`, seen));
    if (node?.items) out.push(...walk(node.items, `${path}[]`, seen));
    return out;
  };
  const strings = walk({ $ref: '#/components/schemas/AdminShelfStatsPage' }, 'page');
  const names2 = strings.map((s) => s.match(/(computed_at|next_cursor|bean_id|name)/)?.[1]);
  assert.deepEqual(names2.sort(), ['bean_id', 'computed_at', 'name', 'next_cursor']);
  for (const name of names) assert.ok(admin.components.schemas[name].additionalProperties === false || name === 'ShelfDays', name);
  const keys = JSON.stringify(Object.keys(admin.components.schemas.ShelfDaysBoxplot.properties));
  assert.equal(keys, JSON.stringify(['p5', 'p25', 'p50', 'p75', 'p95', 'n']));
});

test('the route description says the percentile method, no mean, exact numbers and the switch', () => {
  const text = flat(admin.paths['/admin/shelf_stats'].get.description);
  assert.match(text, /linear interpolation between the closest ranks/);
  assert.match(text, /rank = 1 \+ p \/ 100 x \(n - 1\)/);
  assert.match(text, /PERCENTILE\.INC/);
  assert.match(text, /no mean field/);
  assert.match(text, /fewer than 3 different people have on a shelf is not listed/);
  assert.match(text, /only when those bags come from at least 3 different people/);
  assert.equal(admin.components.schemas.AdminShelfStatsItem.properties.people.minimum, 3);
  assert.match(text, /enabled is false/);
  assert.match(text, /contribute_shelf_statistics/);
  assert.match(flat(admin.components.schemas.ShelfDaysBoxplot.description), /linear interpolation between the closest ranks/);
});
