// Tests for scripts/reference-taste/convert.mjs and the committed taste reference set (M2-T91, ADR 0050).
// Run: node --test scripts/reference-taste.test.mjs (no dependencies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRITERIA_COLUMNS, LEVELS, MIN_GROUP_N, ORIGIN_MAP, PROCESS_MAP, buildDataset, convert } from './reference-taste/convert.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vocab = (name) => JSON.parse(readFileSync(join(root, 'contracts', 'vocabulary', 'v4', `${name}.json`), 'utf8'));
const bean = vocab('bean');
const criteria = vocab('criteria');
const origins = bean.origins.map((o) => o.id);
const processes = bean.processes.map((p) => p.id);
const speciesIds = bean.species.map((s) => s.id);
const roastIds = bean.roast_levels.map((r) => r.id);
const criterionIds = criteria.criteria.map((c) => c.id);
const dimensionIds = criteria.intensity_dimensions.map((d) => d.id);
const levelIds = criteria.intensity_levels.map((l) => l.id);

const ARABICA_COLUMNS = ['Species', 'Country.of.Origin', 'Farm.Name', 'Lot.Number', 'Processing.Method', 'Aroma', 'Flavor', 'Aftertaste', 'Acidity', 'Body', 'Balance', 'Sweetness', 'Cupper.Points'];
const arabica = (o = {}) => ({ Species: 'Arabica', 'Country.of.Origin': 'Colombia', 'Farm.Name': 'Finca Secreta', 'Lot.Number': 'LOT-777', 'Processing.Method': 'Washed / Wet', Aroma: '7.5', Flavor: '7.5', Aftertaste: '7.5', Acidity: '7.5', Body: '7.5', Balance: '7.5', Sweetness: '10', 'Cupper.Points': '7.5', ...o });
const many = (n, o = {}, f = (i) => ({})) => Array.from({ length: n }, (_, i) => arabica({ ...o, ...f(i) }));

test('the maps name only ids of vocabulary v4', () => {
  for (const id of Object.values(ORIGIN_MAP)) assert.ok(origins.includes(id), id);
  for (const id of Object.values(PROCESS_MAP)) assert.ok(processes.includes(id), id);
  for (const id of Object.keys(CRITERIA_COLUMNS)) assert.ok(criterionIds.includes(id), id);
  assert.throws(() => convert([], [], processes), /origin map names/);
});

test('a group needs at least 15 rows: 14 are withheld, 15 are published', () => {
  assert.equal(MIN_GROUP_N, 15);
  assert.equal(convert(many(14), origins, processes).groups.length, 0);
  const { groups } = convert(many(15), origins, processes);
  assert.deepEqual(groups.map((g) => [g.level, g.n]), [['species_origin_process', 15], ['species_origin', 15], ['species_process', 15], ['species', 15]]);
});

test('groups are most specific first, and a row joins every level it fits', () => {
  const rows = [...many(15), ...many(15, { 'Processing.Method': 'Natural / Dry' }), ...many(15, { 'Country.of.Origin': 'Kenya' })];
  const { groups } = convert(rows, origins, processes);
  const levelIndexes = groups.map((g) => LEVELS.indexOf(g.level));
  assert.deepEqual(levelIndexes, [...levelIndexes].sort((a, b) => a - b));
  const species = groups.find((g) => g.level === 'species');
  assert.equal(species.n, 45);
  assert.equal(groups.find((g) => g.level === 'species_origin' && g.origin === 'colombia').n, 30);
  assert.equal(groups.find((g) => g.level === 'species_process' && g.process === 'natural').n, 15);
  const input = [...rows].reverse();
  assert.deepEqual(convert(input, origins, processes).groups, groups, 'the order of the input does not matter');
});

test('statistics are p10, median and p90 to one decimal, with no minimum or maximum', () => {
  const rows = many(21, {}, (i) => ({ Flavor: (6 + i * 0.1).toFixed(1), 'Cupper.Points': '8' }));
  const [g] = convert(rows, origins, processes).groups;
  assert.deepEqual(g.criteria.flavour, { p10: 6.2, median: 7, p90: 7.8 });
  assert.deepEqual(g.criteria.overall, { p10: 8, median: 8, p90: 8 });
  assert.deepEqual(Object.keys(g.criteria.flavour), ['p10', 'median', 'p90']);
  assert.deepEqual(Object.keys(g.criteria), ['aroma', 'flavour', 'aftertaste', 'acidity', 'body', 'balance', 'overall']);
});

test('rows with a missing or implausible score are dropped, with the count', () => {
  const rows = [...many(15), arabica({ Flavor: '0' }), arabica({ 'Cupper.Points': '' }), arabica({ Body: '4.99' }), arabica({ Aroma: '10.5' }), arabica({ Aroma: 'n/a' })];
  const { groups, report } = convert(rows, origins, processes);
  assert.equal(report.dropped.score_missing_or_implausible, 5);
  assert.equal(groups.find((g) => g.level === 'species').n, 15);
});

test('an unmapped country is dropped and listed, never guessed; an unmapped process joins no process group', () => {
  const rows = [...many(15), ...many(3, { 'Country.of.Origin': 'Japan' }), arabica({ 'Country.of.Origin': '' }), ...many(15, { 'Processing.Method': 'Semi-washed / Semi-pulped' }), ...many(15, { 'Processing.Method': '' }), ...many(15, { 'Processing.Method': 'Pulped natural / honey' })];
  const { groups, report } = convert(rows, origins, processes);
  assert.deepEqual(report.unmapped_countries, { Japan: 3, '(empty)': 1 });
  assert.equal(report.dropped.country_not_in_origin_map, 4);
  assert.equal(report.rows_without_process_group, 45);
  assert.deepEqual(groups.filter((g) => g.process !== undefined).map((g) => g.process), ['washed', 'washed']);
  assert.equal(groups.find((g) => g.level === 'species_origin').n, 60, 'rows of unmapped process still count for species and origin');
  assert.ok(!groups.some((g) => g.process === null || g.process === 'unknown'));
});

test('the robusta file has its own column names; sweetness is not published for any species', () => {
  const robusta = (o = {}) => ({ Species: 'Robusta', 'Country.of.Origin': 'India', 'Processing.Method': '', 'Fragrance...Aroma': '8', Flavor: '7.8', Aftertaste: '7.7', 'Salt...Acid': '7.9', 'Bitter...Sweet': '7.6', Mouthfeel: '8.1', Balance: '7.6', 'Cupper.Points': '7.5', ...o });
  const { groups } = convert(Array.from({ length: 15 }, () => robusta()), origins, processes);
  const species = groups.find((g) => g.level === 'species');
  assert.deepEqual(Object.keys(species.criteria), ['aroma', 'flavour', 'aftertaste', 'acidity', 'body', 'balance', 'overall']);
  assert.equal(species.criteria.acidity.median, 7.9);
  assert.equal(species.criteria.body.median, 8.1);
  assert.equal(species.criteria.overall.median, 7.5);
});

test('other species are dropped', () => {
  const { report } = convert(many(15, { Species: 'Liberica' }), origins, processes);
  assert.equal(report.dropped.species_not_arabica_or_robusta, 15);
});

test('no raw text leaks into the output: only ids, numbers and fixed constants', () => {
  const csv = `${ARABICA_COLUMNS.join(',')}\n${many(15).map((r) => ARABICA_COLUMNS.map((k) => r[k]).join(',')).join('\n')}\n`;
  const { dataset } = buildDataset(csv, 'Species,Country.of.Origin\n', bean);
  const text = JSON.stringify(dataset);
  for (const leak of ['Finca', 'Secreta', 'LOT-777', 'Washed', 'Colombia', 'Arabica']) assert.ok(!text.includes(leak), leak);
  assert.equal(dataset.kind, 'reference_taste');
  assert.equal(dataset.vocabulary_version, 4);
  assert.doesNotMatch(text, /"(min|max|minimum_score|maximum_score|rater|raters|rating|ratings)"/);
});

// ---- the committed set ----

const committed = JSON.parse(readFileSync(join(root, 'contracts', 'reference', 'taste.v1.json'), 'utf8'));
const ID = /^[a-z][a-z0-9_]*$/;

test('the committed set is on vocabulary v4 with its blocks', () => {
  assert.equal(committed.kind, 'reference_taste');
  assert.equal(committed.format_version, 1);
  assert.equal(committed.vocabulary_version, 4);
  assert.deepEqual(Object.keys(committed.generated_from).sort(), ['collected', 'source_id']);
  assert.match(committed.generated_from.collected, /^\d{4}-\d{2}$/);
  assert.ok(Array.isArray(committed.limits) && committed.limits.length >= 4);
  for (const l of committed.limits) assert.match(l, ID);
  assert.equal(committed.min_group_n, 15);
  assert.deepEqual(committed.group_levels, LEVELS);
  assert.deepEqual(committed.score_scale, { minimum: 0, maximum: 10 });
});

test('every group is on vocabulary ids, has n >= 15 and ordered, sane percentiles', () => {
  assert.ok(committed.groups.length > 0);
  let last = -1;
  const seen = new Set();
  for (const g of committed.groups) {
    const index = LEVELS.indexOf(g.level);
    assert.ok(index >= last, 'most specific first');
    last = index;
    const shape = { species_origin_process: ['species', 'origin', 'process'], species_origin: ['species', 'origin'], species_process: ['species', 'process'], species: ['species'] }[g.level];
    assert.deepEqual(Object.keys(g).filter((k) => !['level', 'n', 'criteria'].includes(k)), shape);
    assert.ok(speciesIds.includes(g.species));
    if (g.origin !== undefined) assert.ok(origins.includes(g.origin), g.origin);
    if (g.process !== undefined) assert.ok(processes.includes(g.process) && g.process !== 'unknown', g.process);
    const id = JSON.stringify([g.level, g.species, g.origin, g.process]);
    assert.ok(!seen.has(id), `duplicate group ${id}`);
    seen.add(id);
    assert.ok(Number.isInteger(g.n) && g.n >= committed.min_group_n, `${id}: n`);
    assert.deepEqual(Object.keys(g.criteria), ['aroma', 'flavour', 'aftertaste', 'acidity', 'body', 'balance', 'overall'], `${id}: the 7 criteria, no sweetness`);
    assert.equal(g.criteria.sweetness, undefined);
    for (const [c, s] of Object.entries(g.criteria)) {
      assert.ok(criterionIds.includes(c), c);
      assert.deepEqual(Object.keys(s), ['p10', 'median', 'p90']);
      assert.ok(s.p10 <= s.median && s.median <= s.p90, `${id}.${c}`);
      for (const v of Object.values(s)) assert.ok(v >= 0 && v <= 10 && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9, `${id}.${c}: ${v}`);
    }
  }
  // a more specific group only exists with a species group to fall back to
  for (const g of committed.groups) assert.ok(committed.groups.some((s) => s.level === 'species' && s.species === g.species));
});

test('the tendency table is complete for 5 roast levels x 3 dimensions, on vocabulary ids, and marked an estimate', () => {
  const t = committed.roast_tendencies;
  assert.equal(t.status, 'estimate_pending_expert_review');
  assert.match(t.source_id, ID);
  assert.deepEqual(Object.keys(t.by_roast), roastIds);
  const check = (entry, where) => {
    assert.ok(levelIds.includes(entry.level), where);
    assert.deepEqual(Object.keys(entry).filter((k) => k !== 'level' && k !== 'also' && k !== 'roast_independent'), [], where);
    if (entry.roast_independent !== undefined) assert.equal(entry.roast_independent, true, where);
    if (entry.also !== undefined) assert.equal(Math.abs(levelIds.indexOf(entry.also) - levelIds.indexOf(entry.level)), 1, `${where}: also is adjacent`);
  };
  for (const roast of roastIds) {
    assert.deepEqual(Object.keys(t.by_roast[roast]), dimensionIds, roast);
    for (const d of dimensionIds) check(t.by_roast[roast][d], `${roast}.${d}`);
  }
  for (const [species, o] of Object.entries(t.species_overrides)) {
    assert.ok(speciesIds.includes(species));
    assert.deepEqual(Object.keys(o), ['acidity', 'bitterness'], 'an override has no body: body does not depend on the roast');
    for (const d of Object.keys(o)) check(o[d], `${species}.${d}`);
  }
  assert.deepEqual(t.species_overrides.robusta, { acidity: { level: 'low' }, bitterness: { level: 'high' } });
  // body does not move with the roast (Münchow et al. 2020): every roast says medium and roast_independent
  for (const roast of roastIds) assert.deepEqual(t.by_roast[roast].body, { level: 'medium', roast_independent: true }, `${roast}.body`);
  // the direction the roast takes: acidity never rises and bitterness never falls as the roast gets darker (body is roast independent and is asserted as such above)
  const rank = (e) => levelIds.indexOf(e.level) + (e.also ? (levelIds.indexOf(e.also) - levelIds.indexOf(e.level)) / 2 : 0);
  for (let i = 1; i < roastIds.length; i += 1) {
    assert.ok(rank(t.by_roast[roastIds[i]].acidity) <= rank(t.by_roast[roastIds[i - 1]].acidity), 'acidity falls');
    assert.ok(rank(t.by_roast[roastIds[i]].bitterness) >= rank(t.by_roast[roastIds[i - 1]].bitterness), 'bitterness rises');
  }
});

test('the roast scale has the five levels in order with hex colours and label ids', () => {
  const { levels } = committed.roast_scale;
  assert.deepEqual(levels.map((l) => l.id), roastIds);
  for (const l of levels) {
    assert.match(l.swatch, /^#[0-9A-F]{6}$/);
    assert.equal(l.label_id, `roast_scale.${l.id}`);
  }
  assert.deepEqual(levels.map((l) => l.swatch), ['#B98B54', '#96653A', '#70462A', '#4C2E1C', '#2C1B12']);
});

test('the committed set holds ids, numbers and fixed constants only: no text, link or rating', () => {
  const strings = [];
  const walk = (v, path) => {
    if (typeof v === 'string') strings.push([path, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
      assert.match(k, ID, `key ${k}`);
      walk(x, `${path}.${k}`);
    }
  };
  walk(committed, '$');
  for (const [path, s] of strings) assert.match(s, /^(#[0-9A-F]{6}|\d{4}-\d{2}|[a-z][a-z0-9_.]*)$/, `${path}: ${s}`);
  const text = JSON.stringify(committed);
  assert.doesNotMatch(text, /https?:|www\.|@/i);
  assert.doesNotMatch(text, /"(min|max|rating|ratings|rater|raters|aggregate)"/i);
  // every string value that names something is a known id or constant
  const known = new Set([...speciesIds, ...origins, ...processes, ...roastIds, ...criterionIds, ...dimensionIds, ...levelIds, ...LEVELS, ...committed.limits, 'reference_taste', 'estimate_pending_expert_review', committed.generated_from.source_id, committed.roast_tendencies.source_id, committed.roast_scale.source_id]);
  for (const [path, s] of strings) {
    if (/^(#|\d{4}-)/.test(s) || s.startsWith('roast_scale.')) continue;
    assert.ok(known.has(s), `${path}: ${s}`);
  }
});
