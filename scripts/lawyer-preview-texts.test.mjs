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

// The consent screen's texts in the app's String Catalog are the drafted texts, word for word, English and German.
const catalog = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'Cupmark', 'Localizable.xcstrings'), 'utf8')).strings;
const inApp = (key) => ({
  en: catalog[key]?.localizations?.en?.stringUnit?.value,
  de: catalog[key]?.localizations?.de?.stringUnit?.value,
});

test('the consent screen texts in the app are the drafted texts', () => {
  const screenKeys = rows
    .map(([key]) => key.replace(/`/g, ''))
    .filter((key) => /^consent\.(title|mission|line\.|box\.|note\.|button\.continue|offers\.(switch|note)|localonly\.(note|action))/.test(key));
  assert.ok(screenKeys.length >= 18, `expected the screen's keys, got ${screenKeys.length}`);
  for (const [rawKey, en, de] of rows) {
    const key = rawKey.replace(/`/g, '');
    if (!screenKeys.includes(key)) continue;
    assert.deepEqual(inApp(key), { en, de }, `${key} differs between the draft and the catalogue`);
  }
});
