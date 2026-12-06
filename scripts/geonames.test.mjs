// Tests for scripts/geonames/convert.mjs (M7-T83, ADR 0070 point 5). Run: node --test scripts/geonames.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALT_MIN_POPULATION, HEADER, convert, normalise, round2 } from './geonames/convert.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// GeoNames columns: id, name, ascii, alternates, lat, lon, class, code, country, cc2, admin1..4, population, elevation, dem, tz, date
const line = (name, ascii, alts, lat, lon, cc, pop) =>
  ['1', name, ascii, alts, lat, lon, 'P', 'PPL', cc, '', '', '', '', '', String(pop), '', '', 'Europe/Berlin', '2024-01-01'].join('\t');

const sample = [
  line('Kleinstadt', 'Kleinstadt', 'Smalltown,Kleine Stadt', '47.123456', '8.987654', 'CH', 5000),
  line('Munich', 'Munich', 'München,Muenchen,MUENCHEN,Munchen,Мюнхен,慕尼黑,Munich', '48.13743', '11.57549', 'DE', 1505005),
  line('Köln', 'Koeln', 'Cologne,Köln,Koeln,Keulen', '50.93333', '6.95', 'DE', 1000000),
  line('Dorf', 'Dorf', '', '-0.004', '-0.005', 'AT', 0),
].join('\n') + '\n';

const rows = (out) => out.split('\n').filter((l) => l && !l.startsWith('#'));

test('rounds coordinates to 0.01 degrees and never prints negative zero', () => {
  assert.equal(round2('48.13743'), '48.14');
  assert.equal(round2('11.57549'), '11.58');
  assert.equal(round2('-0.004'), '0.00');
  assert.equal(round2('-77.274'), '-77.27');
});

test('normalise folds case, diacritics, sharp s and hyphens', () => {
  assert.equal(normalise('Nürnberg'), 'nurnberg');
  assert.equal(normalise('Straße-Ost'), 'strasse ost');
});

test('header names source, licence and credit', () => {
  const out = convert(sample);
  assert.deepEqual(out.split('\n').slice(0, HEADER.length), HEADER);
  const head = HEADER.join('\n');
  assert.match(head, /GeoNames/);
  assert.match(head, /Creative Commons Attribution 4\.0/);
  assert.match(head, /Contains data from GeoNames \(geonames\.org\), CC BY 4\.0/);
});

test('alternate names only from the population threshold, Latin script, deduplicated after normalisation', () => {
  const r = rows(convert(sample));
  const munich = r.find((l) => l.startsWith('Munich\t')).split('\t');
  // München and Munchen fold to one; MUENCHEN duplicates Muenchen; Cyrillic and Han dropped; own name dropped.
  assert.equal(munich[5], 'Muenchen|München');
  const small = r.find((l) => l.startsWith('Kleinstadt\t')).split('\t');
  assert.equal(small.length, 5);
  assert.equal(small.slice(2, 5).join(' '), '47.12 8.99 5000');
  assert.ok(ALT_MIN_POPULATION >= 50000);
});

test('alternate names without an uppercase letter and all-capital codes of 2 to 4 letters are dropped', () => {
  const out = convert(line('Stadt', 'Stadt', 'sainta stadt,Stadtia,MUC,NUE,ZOO,Stadt Gross,ABCDE', '1', '2', 'DE', 200000) + '\n');
  const row = rows(out).find((l) => l.startsWith('Stadt\t')).split('\t');
  assert.equal(row[5], 'ABCDE|Stadt Gross|Stadtia');
  assert.match(HEADER.join('\n'), /uppercase/);
});

test('compact layout: country sections, ascii only when different, empty population left out, sorted', () => {
  const r = rows(convert(sample));
  assert.deepEqual(r.filter((l) => l.startsWith('=')), ['=AT', '=CH', '=DE']);
  assert.equal(r[r.indexOf('=AT') + 1], 'Dorf\t\t0.00\t0.00');
  const koeln = r.find((l) => l.startsWith('Köln\t')).split('\t');
  assert.equal(koeln[1], 'Koeln');
  assert.equal(koeln[5], 'Cologne|Keulen');
  const de = r.slice(r.indexOf('=DE') + 1);
  assert.ok(de[0].startsWith('Munich\t'), 'most people first within a country');
});

test('deterministic: same input, same bytes, regardless of input order', () => {
  const reversed = sample.trim().split('\n').reverse().join('\n') + '\n';
  assert.equal(convert(sample), convert(sample));
  assert.equal(convert(reversed), convert(sample));
});

test('malformed input throws', () => {
  assert.throws(() => convert('a\tb\n'), /malformed/);
});

test('committed table is at most 6,000,000 bytes and carries the header', () => {
  const file = join(root, 'contracts', 'reference', 'cities.v1.tsv');
  assert.ok(existsSync(file));
  assert.ok(statSync(file).size <= 6000000);
  const text = readFileSync(file, 'utf8');
  assert.deepEqual(text.split('\n').slice(0, HEADER.length), HEADER);
});
