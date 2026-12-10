// Checks for the exported icon SVGs (M14-T43): the rules of docs/design/icon-system.md section 2.
// `checkSvg(text)` returns a list of problems (empty when the file is fine).
// Command line: `node art/icons/check-icons.mjs [dir]` checks every svg/*.svg and exits 1 on a problem.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLEAR = 2; // 2 pt clear space on every side of the 24 pt artboard
const SLACK = 0.002; // the path numbers are rounded to 0.001

/** The bounding box of the path of an exported icon (lines and the half circles of the capsules). */
export function pathBounds(d) {
  const tokens = [...d.matchAll(/([MLAZ])|(-?\d*\.?\d+)/g)].map((m) => m[1] ?? Number(m[2]));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x, y) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };
  let i = 0;
  let cur = [0, 0];
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') {
      cur = [tokens[i++], tokens[i++]];
      add(cur[0], cur[1]);
    } else if (cmd === 'A') {
      const r = tokens[i];
      i += 5; // rx ry rotation large-arc sweep
      const end = [tokens[i++], tokens[i++]];
      // The capsules' arcs are half circles (the two points are a diameter apart); sample them.
      const c = [(cur[0] + end[0]) / 2, (cur[1] + end[1]) / 2];
      const v = [cur[0] - c[0], cur[1] - c[1]];
      for (let k = 0; k <= 32; k++) {
        const t = (Math.PI * k) / 32;
        add(c[0] + v[0] * Math.cos(t) - v[1] * Math.sin(t), c[1] + v[0] * Math.sin(t) + v[1] * Math.cos(t));
      }
      void r;
      cur = end;
    }
  }
  return { minX, minY, maxX, maxY };
}

export function checkSvg(text) {
  const problems = [];
  if (!/<svg\b[^>]*\bviewBox="0 0 24 24"/.test(text)) problems.push('viewBox is not "0 0 24 24"');
  if (/<image\b/i.test(text)) problems.push('contains <image>');
  if (/<text\b/i.test(text)) problems.push('contains <text>');
  if (/<(linear|radial)Gradient\b/i.test(text) || /url\(#/.test(text)) problems.push('contains a gradient or paint server');
  if (/\bopacity\s*[=:]/i.test(text) || /fill-opacity|stroke-opacity/i.test(text)) problems.push('contains opacity');
  if (/\bstroke(-width)?\s*=/.test(text) || /stroke\s*:/.test(text)) problems.push('contains a stroke (strokes must be outlined to fills)');
  const colours = new Set();
  for (const m of text.matchAll(/\b(?:fill|stop-color|color)\s*[=:]\s*"?([^";\s>]+)/gi)) {
    const v = m[1].toLowerCase();
    if (v === 'none') continue;
    colours.add(v === 'black' ? '#000' : v === '#000000' ? '#000' : v);
  }
  if (colours.size > 1) problems.push(`more than one colour: ${[...colours].join(', ')}`);
  if (colours.size === 1 && ![...colours][0].startsWith('#000')) problems.push(`the colour is not black: ${[...colours][0]}`);
  const d = /<path\b[^>]*\bd="([^"]+)"/.exec(text)?.[1];
  if (!d) {
    problems.push('has no path');
  } else {
    const b = pathBounds(d);
    const lo = CLEAR - SLACK;
    const hi = 24 - CLEAR + SLACK;
    if (b.minX < lo || b.minY < lo || b.maxX > hi || b.maxY > hi) {
      problems.push(`leaves the 2 pt clear space: x ${b.minX.toFixed(2)} to ${b.maxX.toFixed(2)}, y ${b.minY.toFixed(2)} to ${b.maxY.toFixed(2)}`);
    }
  }
  return problems;
}

/** Check every svg in a folder; returns lines like "IconX.svg: problem". */
export function checkFolder(dir) {
  const out = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.svg')).sort()) {
    for (const p of checkSvg(readFileSync(join(dir, f), 'utf8'))) out.push(`${f}: ${p}`);
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'svg');
  const problems = checkFolder(dir);
  for (const p of problems) console.error(p);
  console.log(problems.length === 0 ? `icons ok in ${dir}` : `${problems.length} problem(s)`);
  process.exit(problems.length === 0 ? 0 : 1);
}
