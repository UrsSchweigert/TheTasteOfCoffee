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
for (const entry of register.entries) {
  for (const path of entry.files ?? []) {
    if (!/^[A-Za-z0-9_./-]+\.swift$/.test(path)) {
      console.error(`${file}: entry ${entry.id}: "${path}" is not a Swift file path (name exact files)`);
      process.exit(2);
    }
    const controls = entry.ios_controls ?? ['TextField'];
    console.log(`${entry.id}\t${controls.includes('TextEditor') ? 'editor' : 'field'}\t${path}`);
  }
}
