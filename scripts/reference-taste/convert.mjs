// Converts the CQI cupping statistics into the taste reference set (M2-T91, ADR 0050).
//
// The inputs are two CSV files (arabica and robusta) of the public coffee-quality-database scrape of the
// Coffee Quality Institute site (January 2018, no licence stated). They are NOT in the repository and
// are treated as untrusted data: the rows carry farm, owner, company, lot and region text. The output
// keeps none of it: only vocabulary ids, counts and percentiles per group of at least 15 rows. It
// publishes no minimum and no maximum, no row and no score of a single lot. Nothing here is a rating or
// a community figure (invariants 1 and 4).
//
//   node scripts/reference-taste/convert.mjs <arabica.csv> <robusta.csv> [--out contracts/reference/taste.v1.json]
//
// The roast tendency table is hand authored (an estimate, see ROAST_TENDENCIES) and is merged in here so
// that the committed file is the whole reference set. Pure functions are exported for the tests.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../reference-recipes/convert.mjs';

export const VOCABULARY_VERSION = 4;
export const DATASET_VERSION = 1;

/**
 * A group is published only with at least this many rows. A range over a handful of lots would describe
 * (and so identify) those lots; 15 is the floor of the same kind as a k-anonymity threshold, and it keeps
 * the percentiles from resting on a few cuppers' scores.
 */
export const MIN_GROUP_N = 15;

/** CQI scores run 0 to 10, but a real cupped lot scores well above 5: lower values are entry errors (a lot with all zeros). */
export const MIN_PLAUSIBLE_SCORE = 5;
export const MAX_SCORE = 10;

/**
 * Our criterion id to the column names of the source (the robusta file uses the older names). Order is the order in the output.
 * Sweetness is NOT published: CQI scores it as a near-constant pass/fail value of 10, so a range would mislead (ADR 0050).
 * The robusta file's "Bitter...Sweet" is a different scale and is not mapped either.
 */
export const CRITERIA_COLUMNS = {
  aroma: ['Aroma', 'Fragrance...Aroma'],
  flavour: ['Flavor'],
  aftertaste: ['Aftertaste'],
  acidity: ['Acidity', 'Salt...Acid'],
  body: ['Body', 'Mouthfeel'],
  balance: ['Balance'],
  overall: ['Cupper.Points'],
};

export const SPECIES = { arabica: 'arabica', robusta: 'robusta' };

/**
 * Source country name to vocabulary v4 `origins` id. A country not listed is not guessed: the row is
 * dropped and the name is printed in the report. Regions the source folds into a country name map to
 * the region id where the vocabulary has one (Hawaii, Puerto Rico).
 */
export const ORIGIN_MAP = {
  Brazil: 'brazil',
  Burundi: 'burundi',
  China: 'china',
  Colombia: 'colombia',
  'Costa Rica': 'costa_rica',
  'Cote d?Ivoire': 'cote_d_ivoire',
  "Cote d'Ivoire": 'cote_d_ivoire',
  Ecuador: 'ecuador',
  'El Salvador': 'el_salvador',
  Ethiopia: 'ethiopia',
  Guatemala: 'guatemala',
  Haiti: 'haiti',
  Honduras: 'honduras',
  India: 'india',
  Indonesia: 'indonesia',
  Kenya: 'kenya',
  Laos: 'laos',
  Malawi: 'malawi',
  Mexico: 'mexico',
  Myanmar: 'myanmar',
  Nicaragua: 'nicaragua',
  Panama: 'panama',
  'Papua New Guinea': 'papua_new_guinea',
  Peru: 'peru',
  Philippines: 'philippines',
  Rwanda: 'rwanda',
  Taiwan: 'taiwan',
  'Tanzania, United Republic Of': 'tanzania',
  Thailand: 'thailand',
  Uganda: 'uganda',
  'United States': 'usa',
  'United States (Hawaii)': 'hawaii',
  'United States (Puerto Rico)': 'puerto_rico',
  Vietnam: 'vietnam',
  Zambia: 'zambia',
};

/**
 * Source processing string to vocabulary v4 `processes` id, or null for a row that stays in the species
 * and origin groups but joins no process group (the string is missing, "Other", or does not say one of
 * our processes). "Semi-washed / Semi-pulped" is not mapped: it is wet-hulled in some countries and
 * pulped natural in others. "Pulped natural / honey" is not mapped: the vocabulary has both ids and the
 * source does not say which. No process is guessed.
 */
export const PROCESS_MAP = {
  'Washed / Wet': 'washed',
  'Natural / Dry': 'natural',
};

/** The groups, most specific first. */
export const LEVELS = ['species_origin_process', 'species_origin', 'species_process', 'species'];

export const SOURCE_ID = 'cqi_cupping_2018_01';
export const LIMITS = ['specialty_graded_green_coffee', 'cupper_scores', 'not_home_drinker_ratings', 'no_roast_level'];

export const ROAST_ORDER = ['light', 'medium_light', 'medium', 'medium_dark', 'dark'];
export const DIMENSIONS = ['acidity', 'body', 'bitterness'];

/**
 * ESTIMATES, not data: the direction the roast takes (acidity falls, bitterness rises as the roast gets
 * darker; Münchow et al. 2020, eight descriptive-panel studies), interpolated between the light and the dark
 * end. `level` is the typical level, `also` an adjacent level when the tendency spans two. BODY is not
 * roast dependent: the same eight studies found no effect of roast colour or time on body, so every row says
 * medium with `roast_independent` and the card does not show a body tendency. The reasons are in
 * docs/decisions/0050. Process is left out on purpose (see there). Robusta overrides acidity and
 * bitterness at every roast; it has no body override (no measurement behind it).
 */
export const ROAST_TENDENCIES = {
  status: 'estimate_pending_expert_review',
  source_id: 'hand_authored_estimate_v1',
  by_roast: {
    light: { acidity: { level: 'high' }, body: { level: 'medium', roast_independent: true }, bitterness: { level: 'low' } },
    medium_light: { acidity: { level: 'medium', also: 'high' }, body: { level: 'medium', roast_independent: true }, bitterness: { level: 'low', also: 'medium' } },
    medium: { acidity: { level: 'medium' }, body: { level: 'medium', roast_independent: true }, bitterness: { level: 'medium' } },
    medium_dark: { acidity: { level: 'low', also: 'medium' }, body: { level: 'medium', roast_independent: true }, bitterness: { level: 'medium', also: 'high' } },
    dark: { acidity: { level: 'low' }, body: { level: 'medium', roast_independent: true }, bitterness: { level: 'high' } },
  },
  species_overrides: {
    robusta: { acidity: { level: 'low' }, bitterness: { level: 'high' } },
  },
};

export const ROAST_SCALE = {
  source_id: 'hand_authored_estimate_v1',
  levels: [
    { id: 'light', label_id: 'roast_scale.light', swatch: '#B98B54' },
    { id: 'medium_light', label_id: 'roast_scale.medium_light', swatch: '#96653A' },
    { id: 'medium', label_id: 'roast_scale.medium', swatch: '#70462A' },
    { id: 'medium_dark', label_id: 'roast_scale.medium_dark', swatch: '#4C2E1C' },
    { id: 'dark', label_id: 'roast_scale.dark', swatch: '#2C1B12' },
  ],
};

const toScore = (value) => {
  const text = String(value ?? '').trim();
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : null;
};

/** Linear-interpolated percentile of an ascending list, p in 0..1. */
const percentile = (sorted, p) => {
  if (sorted.length === 1) return sorted[0];
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
};
const oneDecimal = (value) => Number((Math.round(value * 10) / 10).toFixed(1));

/**
 * @param rows parsed CSV rows (both files together; each row has its own Species and columns)
 * @param origins the ids of vocabulary v4 `origins`, to check the map against
 * @param processes the ids of vocabulary v4 `processes`
 * @returns { groups, report }
 */
export function convert(rows, origins, processes) {
  for (const id of Object.values(ORIGIN_MAP)) if (!origins.includes(id)) throw new Error(`origin map names ${id}, which is not in vocabulary v${VOCABULARY_VERSION}`);
  for (const id of Object.values(PROCESS_MAP)) if (!processes.includes(id)) throw new Error(`process map names ${id}, which is not in vocabulary v${VOCABULARY_VERSION}`);
  const report = { rows: rows.length, kept: 0, dropped: {}, unmapped_countries: {}, rows_without_process_group: 0, score_cut: `scores below ${MIN_PLAUSIBLE_SCORE} or above ${MAX_SCORE} or missing drop the row`, min_group_n: MIN_GROUP_N };
  const drop = (reason) => {
    report.dropped[reason] = (report.dropped[reason] ?? 0) + 1;
  };
  const kept = [];
  for (const row of rows) {
    const species = SPECIES[String(row.Species ?? '').trim().toLowerCase()];
    if (!species) {
      drop('species_not_arabica_or_robusta');
      continue;
    }
    const country = String(row['Country.of.Origin'] ?? '').trim();
    const origin = ORIGIN_MAP[country];
    if (!origin) {
      drop('country_not_in_origin_map');
      const name = country === '' ? '(empty)' : country;
      report.unmapped_countries[name] = (report.unmapped_countries[name] ?? 0) + 1;
      continue;
    }
    const scores = {};
    let ok = true;
    for (const [criterion, columns] of Object.entries(CRITERIA_COLUMNS)) {
      const column = columns.find((name) => name in row);
      if (column === undefined) continue; // this file has no such criterion
      const score = toScore(row[column]);
      if (score === null || score < MIN_PLAUSIBLE_SCORE || score > MAX_SCORE) {
        ok = false;
        break;
      }
      scores[criterion] = score;
    }
    if (!ok) {
      drop('score_missing_or_implausible');
      continue;
    }
    const process = PROCESS_MAP[String(row['Processing.Method'] ?? '').trim()] ?? null;
    if (process === null) report.rows_without_process_group += 1;
    kept.push({ species, origin, process, scores });
  }
  report.kept = kept.length;

  const buckets = new Map();
  const add = (key, spec, row) => {
    if (!buckets.has(key)) buckets.set(key, { spec, rows: [] });
    buckets.get(key).rows.push(row);
  };
  for (const row of kept) {
    add(`species_origin_process|${row.species}|${row.origin}|${row.process}`, { level: 'species_origin_process', species: row.species, origin: row.origin, process: row.process }, row);
    add(`species_origin|${row.species}|${row.origin}`, { level: 'species_origin', species: row.species, origin: row.origin }, row);
    add(`species_process|${row.species}|${row.process}`, { level: 'species_process', species: row.species, process: row.process }, row);
    add(`species|${row.species}`, { level: 'species', species: row.species }, row);
  }
  const groups = [];
  report.withheld_groups = 0;
  for (const { spec, rows: members } of buckets.values()) {
    if ((spec.process === null) || members.length === 0) continue; // a null process is "no process group", never a group
    if (members.length < MIN_GROUP_N) {
      report.withheld_groups += 1;
      continue;
    }
    const criteria = {};
    for (const criterion of Object.keys(CRITERIA_COLUMNS)) {
      if (members[0].scores[criterion] === undefined) continue;
      const sorted = members.map((m) => m.scores[criterion]).sort((a, b) => a - b);
      criteria[criterion] = { p10: oneDecimal(percentile(sorted, 0.1)), median: oneDecimal(percentile(sorted, 0.5)), p90: oneDecimal(percentile(sorted, 0.9)) };
    }
    groups.push({ ...spec, n: members.length, criteria });
  }
  const key = (g) => [LEVELS.indexOf(g.level), g.species, g.origin ?? '', g.process ?? ''];
  groups.sort((a, b) => {
    const x = key(a);
    const y = key(b);
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
  return { groups, report };
}

export function buildDataset(arabicaCsv, robustaCsv, vocabulary) {
  const rows = [...parseCsv(arabicaCsv), ...parseCsv(robustaCsv)];
  const { groups, report } = convert(rows, vocabulary.origins.map((o) => o.id), vocabulary.processes.map((p) => p.id));
  return {
    dataset: {
      kind: 'reference_taste',
      format_version: DATASET_VERSION,
      vocabulary_version: VOCABULARY_VERSION,
      generated_from: { source_id: SOURCE_ID, collected: '2018-01' },
      limits: LIMITS,
      score_scale: { minimum: 0, maximum: MAX_SCORE },
      min_group_n: MIN_GROUP_N,
      group_levels: LEVELS,
      groups,
      roast_tendencies: ROAST_TENDENCIES,
      roast_scale: ROAST_SCALE,
    },
    report,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? args.splice(outIndex, 2)[1] : join(here, '..', '..', 'contracts', 'reference', `taste.v${DATASET_VERSION}.json`);
  const [arabica, robusta] = args;
  if (!arabica || !robusta) {
    console.error('usage: node scripts/reference-taste/convert.mjs <arabica.csv> <robusta.csv> [--out file]');
    process.exit(2);
  }
  const vocabularyDir = join(here, '..', '..', 'contracts', 'vocabulary', `v${VOCABULARY_VERSION}`);
  const bean = JSON.parse(readFileSync(join(vocabularyDir, 'bean.json'), 'utf8'));
  const { dataset, report } = buildDataset(readFileSync(arabica, 'utf8'), readFileSync(robusta, 'utf8'), bean);
  writeFileSync(out, `${JSON.stringify(dataset, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  console.log(`wrote ${dataset.groups.length} groups to ${out}`);
}
