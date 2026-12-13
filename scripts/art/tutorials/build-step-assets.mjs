#!/usr/bin/env node
// Builds the app's tutorial picture assets (M10-T82, ADR 0092 addendum of 2026-12-13): one HEIC image set per step of
// contracts/reference/tutorials.v1.json in ios/Cupmark/Assets.xcassets, named by the step's `picture` field
// (`tutorial_<method>_<step>`). The hero imageset of a method is the image set of its hero step, so the names the code
// already uses stay. The source is a folder outside the repo: `<method>/<step>.jpg` (the first set), overridden by
// `new-steps/<method>/<step>.jpg` (the final set). Every step must end up with exactly one picture.
// Converting uses macOS `sips` (long edge 960 px, HEIC, quality 60). Idempotent: `step-pictures.v1.json` records the
// SHA-256 of the source of every picture; a picture whose source is unchanged and whose file exists is not made again.
//
// Usage: node scripts/art/tutorials/build-step-assets.mjs <source-folder> [--check]
//   --check  verify that every step has its asset and the total is within the limit; write nothing, run no sips.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTutorials } from '../../../contracts/lib/tutorials.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const ASSETS_DIR = join(root, 'ios', 'Cupmark', 'Assets.xcassets');
export const MANIFEST_FILE = join(root, 'art', 'tutorials', 'step-pictures.v1.json');
export const LONG_EDGE = 960;
export const QUALITY = 60;
/** The shipped pictures must stay under this many bytes in total (owner limit, 3 MB). */
export const MAX_TOTAL_BYTES = 3 * 1000 * 1000;

/** The (method, step, picture name) rows of the reference file, in order. */
export function stepRows(file) {
  return Object.entries(file.tutorials).flatMap(([method, steps]) => steps.map((s) => ({ method, step: s.id, name: s.picture })));
}

/** The source jpg of a step: `new-steps/` wins over the first set. Returns null when neither exists. */
export function sourceOf(folder, method, step, exists = existsSync) {
  for (const candidate of [join(folder, 'new-steps', method, `${step}.jpg`), join(folder, method, `${step}.jpg`)]) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

export const contentsJson = (filename) =>
  `${JSON.stringify({ images: [{ filename, idiom: 'universal' }], info: { author: 'xcode', version: 1 } }, null, 2)}\n`;

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The imageset folder of a picture name. */
export const setDir = (name, assets = ASSETS_DIR) => join(assets, `${name}.imageset`);

/** Total bytes of the .heic files of the given picture names. */
export function totalBytes(names, assets = ASSETS_DIR) {
  return names.reduce((sum, name) => sum + statSync(join(setDir(name, assets), `${name}.heic`)).size, 0);
}

function convert(source, out) {
  execFileSync('sips', ['-Z', String(LONG_EDGE), '-s', 'format', 'heic', '-s', 'formatOptions', String(QUALITY), source, '--out', out], { stdio: 'ignore' });
}

function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const folder = args.find((a) => !a.startsWith('--'));
  const file = loadTutorials();
  const rows = stepRows(file);
  const manifest = existsSync(MANIFEST_FILE) ? JSON.parse(readFileSync(MANIFEST_FILE, 'utf8')) : { pictures: {} };
  const names = rows.map((r) => r.name);
  if (!check) {
    if (!folder) throw new Error('usage: build-step-assets.mjs <source-folder> [--check]');
    const missing = rows.filter((r) => !sourceOf(folder, r.method, r.step));
    if (missing.length > 0) throw new Error(`no source picture for: ${missing.map((r) => `${r.method}/${r.step}`).join(', ')}`);
    let made = 0;
    const pictures = {};
    for (const r of rows) {
      const source = sourceOf(folder, r.method, r.step);
      const hash = sha256(source);
      const dir = setDir(r.name);
      const heic = join(dir, `${r.name}.heic`);
      pictures[r.name] = hash;
      if (manifest.pictures?.[r.name] === hash && existsSync(heic) && existsSync(join(dir, 'Contents.json'))) continue;
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      convert(source, heic);
      writeFileSync(join(dir, 'Contents.json'), contentsJson(`${r.name}.heic`));
      made += 1;
    }
    writeFileSync(
      MANIFEST_FILE,
      `${JSON.stringify({ note: 'SHA-256 of the source jpg of every shipped tutorial picture (build-step-assets.mjs). Not a secret; lets a second run skip unchanged pictures.', long_edge_px: LONG_EDGE, heic_quality: QUALITY, pictures }, null, 2)}\n`,
    );
    console.log(`build-step-assets: ${made} made, ${rows.length - made} unchanged`);
  }
  const bad = names.filter((n) => !existsSync(join(setDir(n), `${n}.heic`)) || !existsSync(join(setDir(n), 'Contents.json')));
  if (bad.length > 0) {
    console.error(`build-step-assets: missing assets: ${bad.join(', ')}`);
    process.exit(1);
  }
  const total = totalBytes(names);
  console.log(`build-step-assets: ${names.length} pictures, ${total} bytes`);
  if (total > MAX_TOTAL_BYTES) {
    console.error(`build-step-assets: total ${total} bytes is over the limit of ${MAX_TOTAL_BYTES}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
