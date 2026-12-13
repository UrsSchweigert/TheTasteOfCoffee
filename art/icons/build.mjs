#!/usr/bin/env node
// Export the icon drawings of art/icons/src/icons.mjs to art/icons/svg/<Name>.svg (M14-T43).
// Usage: node art/icons/build.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICONS, ORDER } from './src/icons.mjs';
import { toSvg } from './src/geometry.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'svg');
mkdirSync(out, { recursive: true });
for (const name of ORDER) {
  writeFileSync(join(out, `${name}.svg`), toSvg(name, ICONS[name]()));
}
console.log(`wrote ${ORDER.length} icons to ${out}`);
