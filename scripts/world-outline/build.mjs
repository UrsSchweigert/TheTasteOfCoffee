#!/usr/bin/env node
// Builds ios/Cupmark/Catalogue/CountryMap/WorldOutline.json, the outline of the country map (docs/design/country-map.md).
//
// Source: Natural Earth 1:10m "Admin 0 - Countries" in the German worldview (the "deu" edition: Crimea belongs to Ukraine, Western Sahara
// is its own entry; owner decision 2026-12-18; Natural Earth has this edition at 1:10m only, so it is simplified here to the map's grain) and
// 1:50m "Admin 0 - Tiny Countries" for the dots (public domain, no credit needed;
// the app credits it anyway on its Sources page), the GeoJSON files of the nvkelso/natural-earth-vector mirror at the
// pinned tag below. The files are downloaded once into a folder of your choice and checked against the pinned SHA-256.
//
// Usage:
//   node scripts/world-outline/build.mjs --download <empty-folder>   fetch the two files, check them, build the JSON
//   node scripts/world-outline/build.mjs <folder-with-the-two-files> [output.json]
//
// Deterministic: the same input gives the same bytes. The shape of the output (all numbers are integers):
//   { "width": 2000, "height": 783,
//     "countries": [ { "cc": "de", "rings": [ [[x, y], ...], ... ] }, ... ],   // lower-case ISO 3166-1 alpha-2, sorted
//     "dots": [ { "cc": "sg", "x": 1, "y": 2 }, ... ] }                          // countries too small to see as land
// A country's rings are filled together with the even-odd rule (a hole is a ring inside another ring).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TAG = 'v5.1.2';
export const BASE_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${TAG}/geojson`;
export const LICENCE_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${TAG}/LICENSE.md`;
/** The two input files and the SHA-256 of each at the tag above. */
export const SOURCES = {
  countries: { file: 'ne_10m_admin_0_countries_deu.geojson', sha256: 'fc4d56c6bc256f779e0ba21579f81d64885f5296dba3c23c3e78a9b89a7aa0fb' },
  tiny: { file: 'ne_50m_admin_0_tiny_countries.geojson', sha256: 'e44d2a67feed7fd0c74b4b2c0342ade1983c038e43e32acc461c82bfa6538009' },
};
export const WIDTH = 2000;
/** The map shows latitude 84 (north of Greenland) down to -57 (south of Tierra del Fuego); Antarctica is left out. */
export const LAT_TOP = 84;
export const LAT_BOTTOM = -57;
export const HEIGHT = Math.round((WIDTH * (LAT_TOP - LAT_BOTTOM)) / 360);
/** Douglas-Peucker tolerance in output units (one unit is 0.18 degrees). */
export const TOLERANCE = 0.6;
/** A ring whose area is below this (square units) is dropped, unless it is all the country has. */
export const MIN_RING_AREA = 3;
/** A country whose largest ring is smaller than this (units, either direction) also gets a dot, so it can be seen. */
export const DOT_BELOW = 24;
export const MAX_BYTES = 700 * 1024;

export function project([lon, lat]) {
  const x = ((lon + 180) / 360) * WIDTH;
  const clamped = Math.min(LAT_TOP, Math.max(LAT_BOTTOM, lat));
  const y = ((LAT_TOP - clamped) / (LAT_TOP - LAT_BOTTOM)) * HEIGHT;
  return [Math.round(x), Math.round(y)];
}

function perpendicular(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / length;
}

/** Douglas-Peucker on an open path; keeps the first and the last point. Iterative, so a long coast cannot overflow the stack. */
export function simplifyPath(points, tolerance) {
  if (points.length < 3) return points.slice();
  const keep = new Array(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let worst = -1;
    let at = -1;
    for (let i = first + 1; i < last; i += 1) {
      const d = perpendicular(points[i], points[first], points[last]);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = true;
      stack.push([first, at], [at, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** A closed ring (no repeated end point) simplified: split at the point farthest from the first so both halves are open paths. */
export function simplifyRing(ring, tolerance) {
  if (ring.length < 4) return ring.slice();
  let far = 0;
  let best = -1;
  for (let i = 1; i < ring.length; i += 1) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const a = simplifyPath(ring.slice(0, far + 1), tolerance);
  const b = simplifyPath([...ring.slice(far), ring[0]], tolerance);
  return [...a, ...b.slice(1, -1)];
}

export function ringArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

const boundsOf = (ring) => {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};

/** The rings (outer and holes) of a GeoJSON Polygon or MultiPolygon, as projected integer rings without the closing point. */
export function projectedRings(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  const out = [];
  for (const polygon of polygons) {
    for (const ring of polygon) {
      const projected = [];
      for (const point of ring.slice(0, -1)) {
        const p = project(point);
        const last = projected[projected.length - 1];
        if (!last || last[0] !== p[0] || last[1] !== p[1]) projected.push(p);
      }
      if (projected.length >= 3) out.push(projected);
    }
  }
  return out;
}

export function codeOf(properties) {
  const code = properties.ISO_A2_EH;
  return typeof code === 'string' && /^[A-Z]{2}$/.test(code) && code !== 'AQ' ? code.toLowerCase() : null;
}

/** The output object from the two parsed GeoJSON files. */
export function build(countriesJSON, tinyJSON) {
  const byCode = new Map();
  const firstPoint = new Map();
  for (const feature of countriesJSON.features) {
    const cc = codeOf(feature.properties);
    if (!cc) continue;
    const rings = projectedRings(feature.geometry);
    byCode.set(cc, [...(byCode.get(cc) ?? []), ...rings]);
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates ?? [];
    const first = polygons[0]?.[0]?.[0];
    if (first && !firstPoint.has(cc)) firstPoint.set(cc, project(first));
  }
  const countries = [];
  const dots = new Map();
  for (const cc of [...byCode.keys()].sort()) {
    const simplified = byCode
      .get(cc)
      .map((ring) => simplifyRing(ring, TOLERANCE))
      .filter((ring) => ring.length >= 3);
    const sorted = simplified.map((ring) => ({ ring, area: ringArea(ring) })).sort((a, b) => b.area - a.area);
    const kept = sorted.filter(({ area }, index) => index === 0 || area >= MIN_RING_AREA).map(({ ring }) => ring);
    if (kept.length === 0) {
      // Too small to be land at this scale: only a dot.
      const at = firstPoint.get(cc);
      if (at) dots.set(cc, { cc, x: at[0], y: at[1] });
      continue;
    }
    // Keep the source order of the rings (largest first is only for the choice above), so a hole stays after its outline.
    const order = new Set(kept);
    const rings = simplified.filter((ring) => order.has(ring));
    countries.push({ cc, rings });
    const box = boundsOf(kept[0]);
    if (box.maxX - box.minX < DOT_BELOW && box.maxY - box.minY < DOT_BELOW) {
      dots.set(cc, { cc, x: Math.round((box.minX + box.maxX) / 2), y: Math.round((box.minY + box.maxY) / 2) });
    }
  }
  const drawn = new Set(countries.map(({ cc }) => cc));
  for (const feature of tinyJSON.features) {
    const cc = codeOf(feature.properties);
    if (!cc || drawn.has(cc) || dots.has(cc) || feature.geometry?.type !== 'Point') continue;
    const [x, y] = project(feature.geometry.coordinates);
    dots.set(cc, { cc, x, y });
  }
  return { width: WIDTH, height: HEIGHT, countries, dots: [...dots.values()].sort((a, b) => (a.cc < b.cc ? -1 : 1)) };
}

/** One line per country and per dot, so the file is small and a change shows in a diff. */
export function serialise(outline) {
  const countries = outline.countries.map((c) => `{"cc":"${c.cc}","rings":${JSON.stringify(c.rings)}}`).join(',\n');
  const dots = outline.dots.map((d) => JSON.stringify(d)).join(',\n');
  return `{"width":${outline.width},"height":${outline.height},\n"countries":[\n${countries}\n],\n"dots":[\n${dots}\n]}\n`;
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The parsed source files of `folder`, each checked against its pinned checksum. */
export function readSources(folder) {
  const out = {};
  for (const [key, { file, sha256: expected }] of Object.entries(SOURCES)) {
    const bytes = readFileSync(join(folder, file));
    const actual = sha256(bytes);
    if (actual !== expected) throw new Error(`${file}: SHA-256 is ${actual}, expected ${expected}`);
    out[key] = JSON.parse(bytes.toString('utf8'));
  }
  return out;
}

async function download(folder) {
  mkdirSync(folder, { recursive: true });
  for (const { file } of Object.values(SOURCES)) {
    const response = await fetch(`${BASE_URL}/${file}`);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    writeFileSync(join(folder, file), Buffer.from(await response.arrayBuffer()));
  }
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OUTPUT_FILE = join(root, 'ios', 'Cupmark', 'Catalogue', 'CountryMap', 'WorldOutline.json');

async function main(argv) {
  const args = argv.slice(2);
  const fetching = args[0] === '--download';
  const folder = args[fetching ? 1 : 0];
  if (!folder) {
    console.error('usage: node scripts/world-outline/build.mjs (--download <folder> | <folder>) [output.json]');
    process.exit(2);
  }
  if (fetching) await download(resolve(folder));
  const sources = readSources(resolve(folder));
  const text = serialise(build(sources.countries, sources.tiny));
  const size = Buffer.byteLength(text);
  if (size > MAX_BYTES) throw new Error(`the outline is ${size} bytes, over the limit of ${MAX_BYTES}`);
  writeFileSync(resolve(args[fetching ? 2 : 1] ?? OUTPUT_FILE), text);
  console.log(`world outline: ${size} bytes`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
