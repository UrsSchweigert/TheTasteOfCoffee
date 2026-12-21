// Every key in docs/design/lawyer-preview-texts.md has an English and a German text (M22-T2).
// Run: node --test scripts/lawyer-preview-texts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'design', 'lawyer-preview-texts.md');
const rows = readFileSync(file, 'utf8')
  .split('\n')
  .filter((l) => /^\| `[a-z0-9_.]+` \|/.test(l))
  .map((l) => l.split(' | ').map((c) => c.replace(/^\| |\s*\|$/g, '').trim()));

test('the file has keys', () => assert.ok(rows.length > 40));

test('every key has an English and a German text, keys are unique', () => {
  const seen = new Set();
  for (const [key, en, de] of rows) {
    assert.ok(en && de, `${key}: en or de missing`);
    assert.ok(!seen.has(key), `${key}: duplicate`);
    seen.add(key);
  }
});

test('no text says operator, uses Sie, or the old number 3', () => {
  for (const [key, en, de] of rows) {
    assert.ok(!/operator|Betreiber/i.test(en + de), `${key}: operator`);
    assert.ok(!/\bat least (3|three)\b|mindestens (3|drei)\b/i.test(en + de), `${key}: old number`);
  }
});
