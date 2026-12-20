// Guard tests for scripts/ci/pr-skipped-ui-tests.txt (M2-T74). Since ADR 0056 no CI step reads it:
// scripts/local-check.sh (--ui) does. Run in the contracts job (Linux).
import { expandStepRuns } from './steps.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const listPath = join(root, 'scripts', 'ci', 'pr-skipped-ui-tests.txt');
const uiDir = join(root, 'ios', 'CupmarkUITests');

const parse = (text) => text.split('\n').map((l) => l.replace(/\r$/, '').trim()).filter((l) => l !== '' && !l.startsWith('#'));
const entries = parse(readFileSync(listPath, 'utf8'));

const ci = createRequire(join(root, 'contracts', 'package.json'))('yaml').parse(readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'));

// class name -> set of test methods, read from the Swift sources.
const sources = new Map();
for (const f of readdirSync(uiDir).filter((n) => n.endsWith('.swift'))) {
  const text = readFileSync(join(uiDir, f), 'utf8');
  for (const m of text.matchAll(/class\s+(\w+)\s*:\s*\w*XCTestCase|class\s+(\w+)\s*:\s*\w+/g)) {
    const name = m[1] ?? m[2];
    const body = text.slice(m.index);
    const next = body.slice(1).search(/\n(?:final\s+)?class\s+\w+\s*:/);
    const slice = next === -1 ? body : body.slice(0, next + 1);
    const methods = sources.get(name) ?? new Set();
    for (const t of slice.matchAll(/func\s+(test\w*)\s*\(/g)) methods.add(t[1]);
    sources.set(name, methods);
  }
}

test('the list has entries and every one names an existing class or Class/method', () => {
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.match(e, /^\w+(\/test\w+)?$/, `bad entry format: ${e}`);
    const [cls, method] = e.split('/');
    assert.ok(sources.has(cls), `no class ${cls} in ios/CupmarkUITests (entry ${e})`);
    if (method !== undefined) assert.ok(sources.get(cls).has(method), `no test ${method} in ${cls} (entry ${e})`);
  }
});

test('no duplicates, and no method entry whose class is skipped whole', () => {
  assert.equal(new Set(entries).size, entries.length);
  const whole = new Set(entries.filter((e) => !e.includes('/')));
  for (const e of entries) if (e.includes('/')) assert.ok(!whole.has(e.split('/')[0]), `${e} is covered by its whole class`);
});

test('the audit class and the delete-confirmation flow are never skipped on a pull request', () => {
  assert.ok(!entries.includes('AccessibilityAuditTests'));
  assert.ok(!entries.includes('AccessibilityVoiceOverTests'));
  assert.ok(!entries.includes('AveragesInContextUITests'));
  assert.ok(!entries.some((e) => e.startsWith('AveragesInContextUITests/testSwipingABrewAsksFirst')));
  assert.ok(sources.get('AveragesInContextUITests').has('testSwipingABrewAsksFirstCancelKeepsItAndConfirmRemovesIt'));
});

test('the file is under scripts/ci/, which is in the ios path filter, and the local check reads that path, not CI', () => {
  const iosPaths = ci.jobs.changes.steps.find((s) => s.name === 'Paths that affect the app').env.IOS_PATHS.split(/\s+/);
  assert.ok(iosPaths.includes('scripts/ci/'));
  assert.match(readFileSync(join(root, 'scripts', 'local-check.sh'), 'utf8'), /scripts\/ci\/pr-skipped-ui-tests\.txt/);
  // Run in the contracts job: by the glob over scripts/ci/ (M19-T1; scripts/check-workflows.test.mjs checks every file is covered).
  assert.ok(ci.jobs.contracts.steps.some((s) => /node --test .*scripts\/ci\/\*\.test\.mjs/.test(expandStepRuns(s.run ?? ''))));
  // ADR 0056: the UI tests are Mac-only, so no step of ci.yml runs or reads them.
  for (const job of Object.values(ci.jobs)) {
    for (const step of job.steps) assert.doesNotMatch((step.run ?? '').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n'), /pr-skipped-ui-tests\.txt|-(?:only|skip)-testing:CupmarkUITests/);
  }
});

test('ios-audits.yml does not run the skipped tests by name', () => {
  const audits = readFileSync(join(root, '.github', 'workflows', 'ios-audits.yml'), 'utf8');
  for (const e of entries) assert.ok(!audits.includes(e), `ios-audits.yml mentions ${e}`);
});
