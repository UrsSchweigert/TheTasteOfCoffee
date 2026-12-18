// Tests for scripts/world-outline/build.mjs and the committed outline of the country map. Run: node --test scripts/world-outline.test.mjs
// The two Natural Earth files are not in the repository; these tests use a small made-up input and the committed output.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import {
  DOT_BELOW, HEIGHT, MAX_BYTES, OUTPUT_FILE, SOURCES, WIDTH, build, codeOf, project, ringArea, serialise, simplifyPath, simplifyRing,
} from './world-outline/build.mjs';

const square = (lon, lat, size) => [[lon, lat], [lon + size, lat], [lon + size, lat - size], [lon, lat - size], [lon, lat]];
const feature = (iso, rings) => ({ properties: { ISO_A2_EH: iso }, geometry: { type: 'Polygon', coordinates: rings } });

const fixture = () => ({
  countries: {
    features: [
      feature('DE', [square(6, 55, 9)]),
      feature('FR', [square(-4, 51, 10), square(-1, 48, 2)]),
      feature('SG', [square(103.6, 1.5, 0.3)]),
      feature('AQ', [square(0, -70, 20)]),
      feature('-99', [square(0, 0, 5)]),
    ],
  },
  tiny: {
    features: [
      { properties: { ISO_A2_EH: 'MV' }, geometry: { type: 'Point', coordinates: [73.5, 3.2] } },
      { properties: { ISO_A2_EH: 'DE' }, geometry: { type: 'Point', coordinates: [10, 50] } },
    ],
  },
});

test('the projection fills the box: west and north at the origin, the date line and the southern limit at the far edge', () => {
  assert.deepEqual(project([-180, 84]), [0, 0]);
  assert.deepEqual(project([180, -57]), [WIDTH, HEIGHT]);
  assert.deepEqual(project([0, 100]), [WIDTH / 2, 0], 'latitude is clamped');
  assert.ok(Math.abs(WIDTH / HEIGHT - 360 / 141) < 0.01);
});

test('countries are lower-case alpha-2 codes; Antarctica and unassigned codes are left out', () => {
  assert.equal(codeOf({ ISO_A2_EH: 'DE' }), 'de');
  assert.equal(codeOf({ ISO_A2_EH: 'AQ' }), null);
  assert.equal(codeOf({ ISO_A2_EH: '-99' }), null);
  const out = build(fixture().countries, fixture().tiny);
  assert.deepEqual(out.countries.map((c) => c.cc), ['de', 'fr', 'sg']);
  for (const c of out.countries) assert.match(c.cc, /^[a-z]{2}$/);
});

test('a country too small to see also gets a dot, a country without land gets a dot from the tiny file only', () => {
  const out = build(fixture().countries, fixture().tiny);
  const dots = Object.fromEntries(out.dots.map((d) => [d.cc, d]));
  assert.ok(dots.sg, 'Singapore is small');
  assert.ok(dots.mv, 'the Maldives have no land in the outline');
  assert.equal(dots.de, undefined, 'Germany is drawn as land and is not a dot');
  assert.ok(out.countries.every((c) => c.cc !== 'mv'));
  assert.ok(DOT_BELOW > 0);
});

test('rings: a hole stays, and a tiny island is dropped unless it is all the country has', () => {
  const out = build(fixture().countries, fixture().tiny);
  assert.equal(out.countries.find((c) => c.cc === 'fr').rings.length, 2);
  const withIsland = build({ features: [feature('XA', [square(0, 0, 9)]), feature('XB', [square(20, 0, 9)])] }, { features: [] });
  assert.equal(withIsland.countries.length, 2);
  const islands = build({ features: [{ properties: { ISO_A2_EH: 'XC' }, geometry: { type: 'MultiPolygon', coordinates: [[square(0, 0, 9)], [square(30, 30, 0.1)]] } }] }, { features: [] });
  assert.equal(islands.countries[0].rings.length, 1, 'the speck of an island is dropped, the land is kept');
  const speck = build({ features: [feature('XD', [square(0, 0, 0.01)])] }, { features: [] });
  assert.equal(speck.countries.length, 0, 'a country with no land left is a dot');
  assert.deepEqual(speck.dots.map((d) => d.cc), ['xd']);
});

test('simplifying keeps the ends and removes points on a straight line', () => {
  const line = [[0, 0], [1, 0], [2, 0], [3, 0], [4, 5]];
  assert.deepEqual(simplifyPath(line, 0.2), [[0, 0], [3, 0], [4, 5]]);
  assert.deepEqual(simplifyRing([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]], 0.1).length, 4);
  assert.equal(ringArea([[0, 0], [10, 0], [10, 10], [0, 10]]), 100);
});

test('the same input gives the same bytes', () => {
  const a = serialise(build(fixture().countries, fixture().tiny));
  const b = serialise(build(fixture().countries, fixture().tiny));
  assert.equal(a, b);
  assert.doesNotThrow(() => JSON.parse(a));
});

test('the German worldview is pinned: the countries file is the "deu" edition', () => {
  assert.match(SOURCES.countries.file, /^ne_10m_admin_0_countries_deu\.geojson$/);
});

test('the sources are pinned: a tag, a file name and a SHA-256 each', () => {
  for (const { file, sha256 } of Object.values(SOURCES)) {
    assert.match(file, /^ne_(10|50)m_admin_0_.*\.geojson$/);
    assert.match(sha256, /^[0-9a-f]{64}$/);
  }
});

test('the committed outline is valid, under the size limit and holds integers in the box', () => {
  assert.ok(statSync(OUTPUT_FILE).size < MAX_BYTES, `${statSync(OUTPUT_FILE).size} bytes`);
  const outline = JSON.parse(readFileSync(OUTPUT_FILE, 'utf8'));
  assert.equal(outline.width, WIDTH);
  assert.equal(outline.height, HEIGHT);
  assert.ok(outline.countries.length > 150);
  const seen = new Set();
  for (const { cc, rings } of outline.countries) {
    assert.match(cc, /^[a-z]{2}$/);
    assert.ok(!seen.has(cc), `${cc} twice`);
    seen.add(cc);
    for (const ring of rings) {
      assert.ok(ring.length >= 3);
      for (const [x, y] of ring) {
        assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x <= WIDTH && y >= 0 && y <= HEIGHT, `${cc} ${x},${y}`);
      }
    }
  }
  for (const code of ['de', 'us', 'ke', 'br', 'et', 'ua', 'ru', 'eh', 'ma']) assert.ok(seen.has(code), code);
  assert.ok(outline.dots.some((d) => d.cc === 'sg'));
  assert.deepEqual([...seen].sort(), outline.countries.map((c) => c.cc), 'sorted by code');
});
