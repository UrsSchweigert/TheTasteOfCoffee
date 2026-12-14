// Prints the typed-text allowances of the register, one line per allowed file:
//   <entry id>\t<editor|field>\t<path relative to the repo root>
// "editor": TextField and TextEditor are tolerated in the file; "field": TextField only.
// Used by scripts/check-no-free-text.sh. Usage: node scripts/lib-free-text-allowed.mjs <register.json>
import { readFileSync } from 'node:fs';

const file = process.argv[2];
let register;
try {
  register = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  console.error(`cannot read the register ${file}: ${error.message}`);
  process.exit(2);
}
if (!Array.isArray(register.entries)) {
  console.error(`${file}: no entries`);
  process.exit(2);
}
const seen = new Map();
const fail = (message) => {
  console.error(`${file}: ${message}`);
  process.exit(2);
};
for (const entry of register.entries) {
  for (const path of entry.files ?? []) {
    if (!/^[A-Za-z0-9_./-]+\.swift$/.test(path)) {
      console.error(`${file}: entry ${entry.id}: "${path}" is not a Swift file path (name exact files)`);
      process.exit(2);
    }
    if (seen.has(path)) fail(`${path} is listed by both ${seen.get(path)} and ${entry.id}`);
    seen.set(path, entry.id);
    const controls = entry.ios_controls ?? ['TextField'];
    if (!Array.isArray(controls) || controls.length === 0 || controls.some((c) => c !== 'TextField' && c !== 'TextEditor')) {
      fail(`entry ${entry.id}: ios_controls must be a non-empty array of TextField and TextEditor`);
    }
    console.log(`${entry.id}\t${controls.includes('TextEditor') ? 'editor' : 'field'}\t${path}`);
  }
}
