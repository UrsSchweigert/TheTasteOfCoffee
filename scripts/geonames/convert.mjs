#!/usr/bin/env node
// Converts the GeoNames cities1000 dump to contracts/reference/cities.v1.tsv (M7-T83, ADR 0070 point 5).
// Usage: node scripts/geonames/convert.mjs <path-to-cities1000.txt> [output.tsv]
// The dump stays outside the repository. Deterministic: same input, same bytes.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ALT_MIN_POPULATION = 100000; // ADR 0070 size fallback: 50000 gave 8.4 MB, over the 6 MB limit
export const HEADER = [
  '# Source: GeoNames cities1000 (https://www.geonames.org/), converted by scripts/geonames/convert.mjs',
  '# Licence: Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/)',
  '# Credit: Contains data from GeoNames (geonames.org), CC BY 4.0',
  '# Reference data, not vocabulary. A new GeoNames file becomes cities.v2, never an edit of this file.',
  '# Coordinates rounded to 0.01 degrees. Alternate names (Latin script, "|" separated) only for places of 100000 people or more.',
  '# Alternate names without an uppercase letter (machine romanisations) and all-capital codes of 2 to 4 letters (MUC, NUE) are left out.',
  '# Layout (size, ADR 0070 limit of 6 MB): a line "=XX" starts the places of country XX; rows follow the line starting "name".',
  '# Columns (tab separated): name, ascii_name (empty when equal to name), lat, lon, population (empty when 0), alternate_names (trailing empty fields are left out)',
];
export const COLUMNS = ['name', 'ascii_name', 'lat', 'lon', 'population', 'alternate_names'];

// Same fold as the app: case, diacritics, "ß" to "ss", hyphens to spaces, collapsed spaces.
export function normalise(s) {
  return s
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[-\s]+/g, ' ')
    .trim();
}

const LATIN = /^[\p{Script=Latin}\p{M}\s'.\-’]+$/u;
export const isLatin = (s) => LATIN.test(s) && /\p{Script=Latin}/u.test(s);

export function round2(v) {
  const r = Math.round(Number(v) * 100) / 100;
  return (Object.is(r, -0) ? 0 : r).toFixed(2);
}

const clean = (s) => s.replace(/[\t\r\n|]/g, ' ').trim();

export function alternates(name, ascii, raw, population) {
  if (population < ALT_MIN_POPULATION || !raw) return [];
  const seen = new Set([normalise(name), normalise(ascii)]);
  const out = [];
  for (const a of raw.split(',').map(clean)) {
    if (!a || !isLatin(a) || !/\p{Lu}/u.test(a) || /^\p{Lu}{2,4}$/u.test(a)) continue;
    const n = normalise(a);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(a);
  }
  return out.sort(cmp);
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function convert(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const f = line.split('\t');
    if (f.length < 15) throw new Error(`malformed line (${f.length} fields): ${line.slice(0, 60)}`);
    const population = Number.parseInt(f[14], 10) || 0;
    const name = clean(f[1]);
    const ascii = clean(f[2]);
    rows.push({
      name, ascii, cc: f[8].trim(), lat: round2(f[4]), lon: round2(f[5]), population,
      alts: alternates(name, ascii, f[3], population),
    });
  }
  rows.sort((a, b) =>
    cmp(a.cc, b.cc) || b.population - a.population || cmp(a.ascii, b.ascii) || cmp(a.name, b.name) ||
    cmp(a.lat, b.lat) || cmp(a.lon, b.lon));
  const lines = [...HEADER, COLUMNS.join('\t')];
  let cc = null;
  for (const r of rows) {
    if (r.cc !== cc) {
      cc = r.cc;
      lines.push(`=${cc}`);
    }
    lines.push([r.name, r.ascii === r.name ? '' : r.ascii, r.lat, r.lon, r.population || '', r.alts.join('|')].join('\t').replace(/\t+$/, ''));
  }
  return lines.join('\n') + '\n';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [input, output] = process.argv.slice(2);
  if (!input) {
    console.error('usage: node scripts/geonames/convert.mjs <path-to-cities1000.txt> [output.tsv]');
    process.exit(2);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const out = output ?? join(root, 'contracts', 'reference', 'cities.v1.tsv');
  writeFileSync(out, convert(readFileSync(input, 'utf8')));
  console.log(`wrote ${out}`);
}
