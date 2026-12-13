// Guard tests for scripts/ci/smoke-ui-tests.txt (M2-T197, ADR 0075): the smoke set that
// scripts/local-check.sh --ui-smoke runs. Run in the contracts job (Linux).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const listPath = join(root, 'scripts', 'ci', 'smoke-ui-tests.txt');
const uiDir = join(root, 'ios', 'CupmarkUITests');

const lines = readFileSync(listPath, 'utf8')
  .split('\n')
  .map((l) => l.replace(/\r$/, '').trim())
  .filter((l) => l !== '' && !l.startsWith('#'));
const entries = lines.map((l) => {
  const at = l.indexOf('#');
  return { id: (at === -1 ? l : l.slice(0, at)).trim(), reason: at === -1 ? '' : l.slice(at + 1).trim() };
});

// class name -> set of test methods, read from the Swift sources (as pr-skipped-ui-tests.test.mjs).
const sources = new Map();
for (const f of readdirSync(uiDir).filter((n) => n.endsWith('.swift'))) {
  const text = readFileSync(join(uiDir, f), 'utf8');
  for (const m of text.matchAll(/class\s+(\w+)\s*:\s*\w+/g)) {
    const body = text.slice(m.index);
    const next = body.slice(1).search(/\n(?:final\s+)?class\s+\w+\s*:/);
    const slice = next === -1 ? body : body.slice(0, next + 1);
    const methods = sources.get(m[1]) ?? new Set();
    for (const t of slice.matchAll(/func\s+(test\w*)\s*\(/g)) methods.add(t[1]);
    sources.set(m[1], methods);
  }
}

test('every entry is CupmarkUITests/Class/testMethod of an existing test, with a reason', () => {
  for (const { id, reason } of entries) {
    const m = /^CupmarkUITests\/(\w+)\/(test\w+)$/.exec(id);
    assert.ok(m, `bad entry format: ${id}`);
    assert.ok(sources.get(m[1])?.has(m[2]), `no test ${m[2]} in ${m[1]} (ios/CupmarkUITests)`);
    assert.ok(reason.length >= 10, `${id} has no reason after the #`);
  }
});

test('the set is small, has no duplicates and never holds the report-only audits', () => {
  assert.ok(entries.length >= 20 && entries.length <= 30, `${entries.length} tests: the smoke set is 20 to 30`);
  const ids = entries.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.some((id) => id.includes('/AccessibilityAuditTests/')));
});

test('the set covers the areas of ADR 0075', () => {
  const classes = new Set(entries.map((e) => e.id.split('/')[1]));
  const has = (method) => entries.some((e) => e.id.endsWith(`/${method}`));
  // Screen flow, integrations, key components and accessibility basics: one class each at least.
  for (const cls of ['HomeScreenUITests', 'AddBagFlowUITests', 'PaywallUITests', 'CommunityNumbersUITests', 'BrewPathUITests', 'BeanRatingUITests', 'BagScreenUITests', 'CatalogueBrowseUITests', 'AccessibilityVoiceOverTests']) {
    assert.ok(classes.has(cls), `no test of ${cls} in the smoke set`);
  }
  assert.ok(classes.has('RoastersNearMeUITests') || classes.has('NearbyUITests'), 'near me');
  assert.ok(has('testSignInAppears'), 'the sign-in screen');
  // The delete confirmation of a brew is in every UI run (as in the lighter suite).
  assert.ok(has('testSwipingABrewAsksFirstCancelKeepsItAndConfirmRemovesIt'));
});

test('local-check.sh --ui-smoke runs exactly the list, and --ui-full does not read it', () => {
  const plan = (flag) => {
    const r = spawnSync('bash', [join(root, 'scripts', 'local-check.sh'), '--list', '--only', 'ios', flag], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split('\n').filter((l) => l.includes('test-without-building') && l.includes('CupmarkUITests'));
  };
  const smoke = plan('--ui-smoke');
  assert.equal(smoke.length, 1);
  assert.deepEqual(smoke[0].match(/-only-testing:\S+/g), entries.map((e) => `-only-testing:${e.id}`));
  assert.doesNotMatch(smoke[0], /-skip-testing:/);
  assert.match(smoke[0], /-test-timeouts-enabled YES/);
  const full = plan('--ui-full');
  assert.deepEqual(full[0].match(/-only-testing:\S+/g), ['-only-testing:CupmarkUITests']);
});
