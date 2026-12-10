// Tests for scripts/art/tutorials/make-tutorial-pictures.mjs (M10-T3). No call to fal: a fake client is used.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assetName, buildCalls, listPictures, main, scrub, selectPictures } from './art/tutorials/make-tutorial-pictures.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'art/tutorials');
const STEPS = path.join(dir, 'fixtures/tutorials.fixture.json');
const PROMPTS = path.join(dir, 'fixtures/prompts.fixture.json');
const SCRIPT = path.join(dir, 'make-tutorial-pictures.mjs');
const stepList = JSON.parse(readFileSync(STEPS, 'utf8'));
const tmp = () => mkdtempSync(path.join(tmpdir(), 'tut-test-'));

function fakeClient() {
  const calls = [];
  const client = async ({ model, request, outPrefix }) => {
    calls.push({ model, request, outPrefix });
    const file = `${outPrefix}.png`;
    writeFileSync(file, 'not a real picture');
    return { files: [file] };
  };
  return { client, calls };
}
const capture = () => {
  const lines = [];
  return { lines, log: (l) => lines.push(l) };
};

test('sample: one method complete plus the first new picture of two others', () => {
  const names = selectPictures(stepList, 'sample').map((p) => p.name);
  assert.deepEqual(names, ['alpha-1-heat', 'alpha-2-grind', 'alpha-3-pour', 'beta-2-fill', 'gamma-1-rinse']);
});

test('sample method can be chosen; unknown method is an error', () => {
  const names = selectPictures(stepList, 'sample', 'gamma').map((p) => p.name);
  assert.deepEqual(names, ['alpha-1-heat', 'beta-2-fill', 'gamma-1-rinse', 'gamma-2-press']);
  assert.throws(() => selectPictures(stepList, 'sample', 'nope'));
});

test('all: every picture once, shared pictures made once', () => {
  assert.equal(selectPictures(stepList, 'all').length, 7);
  assert.equal(listPictures(stepList).length, 7);
});

test('asset names', () => {
  assert.equal(assetName('v60-01-boil'), 'TutorialV6001Boil');
  assert.equal(assetName('alpha-1-heat'), 'TutorialAlpha1Heat');
});

test('calls carry the style, the seed, the model price and the reference', () => {
  const { calls, missing } = buildCalls(listPictures(stepList), JSON.parse(readFileSync(PROMPTS, 'utf8')));
  assert.deepEqual(missing, []);
  assert.equal(calls[0].prompt, 'Flat test style. a kettle on a stove');
  assert.equal(calls[0].request.seed, 101);
  assert.equal(calls[0].cost, 0.025);
  const k = calls.find((c) => c.name === 'alpha-3-pour');
  assert.equal(k.cost, 0.04);
  assert.equal(k.request.image_url, '@ref.jpg');
});

test('dry run prints the estimate, calls nothing and writes nothing', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const { lines, log } = capture();
  const code = await main(['--all', '--steps', STEPS, '--prompts', PROMPTS, '--out', out], { client, log });
  assert.equal(code, 0);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(out), false);
  assert.match(lines[0], /DRY RUN \(all\): 7 calls, estimated cost 0\.190 USD, cap 15\.000 USD/);
});

test('run writes pictures, log with every prompt and seed, cost and contact sheet', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const { log } = capture();
  const code = await main(['--sample', '--run', '--steps', STEPS, '--prompts', PROMPTS, '--out', out], { client, log });
  assert.equal(code, 0);
  assert.equal(calls.length, 5);
  assert.deepEqual(readdirSync(path.join(out, 'pictures')).sort(), ['alpha-1-heat.png', 'alpha-2-grind.png', 'alpha-3-pour.png', 'beta-2-fill.png', 'gamma-1-rinse.png']);
  const logText = readFileSync(path.join(out, 'log.md'), 'utf8');
  assert.match(logText, /seed 103/);
  assert.match(logText, /prompt: Flat test style\. water poured over coffee/);
  const manifest = JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.spent_usd, 0.14);
  assert.equal(manifest.pictures[0].asset, 'TutorialAlpha1Heat');
  assert.match(readFileSync(path.join(out, 'contact-sheet.html'), 'utf8'), /alpha-1-heat/);
});

test('the cap stops the run before it is exceeded', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const { lines, log } = capture();
  const code = await main(['--all', '--run', '--cap', '0.06', '--steps', STEPS, '--prompts', PROMPTS, '--out', out], { client, log });
  assert.equal(code, 3);
  assert.equal(calls.length, 2); // 0.025 + 0.025; the kontext call (0.04) would pass 0.06
  assert.ok(lines.some((l) => l.startsWith('STOP:')));
  assert.equal(JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8')).stopped_at_cap, true);
});

test('a non-empty output directory is refused', async () => {
  const { client, calls } = fakeClient();
  const out = tmp();
  writeFileSync(path.join(out, 'old.png'), 'x');
  const { lines, log } = capture();
  const code = await main(['--all', '--run', '--steps', STEPS, '--prompts', PROMPTS, '--out', out], { client, log });
  assert.equal(code, 2);
  assert.equal(calls.length, 0);
  assert.ok(lines.some((l) => /not empty/.test(l)));
});

test('a missing prompt stops a run before any call', async () => {
  const { client, calls } = fakeClient();
  const work = tmp();
  const prompts = path.join(work, 'p.json');
  writeFileSync(prompts, JSON.stringify({ style: 's', pictures: {} }));
  const { lines, log } = capture();
  const code = await main(['--all', '--run', '--steps', STEPS, '--prompts', prompts, '--out', path.join(work, 'o')], { client, log });
  assert.equal(code, 2);
  assert.equal(calls.length, 0);
  assert.ok(lines.some((l) => /no prompt and seed/.test(l)));
});

test('the key never appears in output, log, manifest or files', async () => {
  const secret = 'test-secret-key-0123456789';
  const before = process.env.FAL_KEY;
  process.env.FAL_KEY = secret;
  try {
    // a client whose failure message contains the key, as a hostile server echo could
    const client = async () => ({ files: [], error: `denied for ${secret}` });
    const out = path.join(tmp(), 'out');
    const { lines, log } = capture();
    await main(['--sample', '--run', '--steps', STEPS, '--prompts', PROMPTS, '--out', out], { client, log });
    const everything = lines.join('\n') + readdirSync(out).filter((f) => !f.endsWith('pictures')).map((f) => readFileSync(path.join(out, f), 'utf8')).join('\n');
    assert.ok(!everything.includes(secret));
    assert.ok(readFileSync(path.join(out, 'log.md'), 'utf8').includes('[key hidden]'));
    assert.equal(scrub(`x ${secret} y`), 'x [key hidden] y');

    const r = spawnSync(process.execPath, [SCRIPT, '--all', '--steps', STEPS, '--prompts', PROMPTS], { env: { ...process.env, FAL_KEY: secret }, encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.ok(!(r.stdout + r.stderr).includes(secret));
  } finally {
    if (before === undefined) delete process.env.FAL_KEY; else process.env.FAL_KEY = before;
  }
});

test('the prompt file in the repo parses and has a style stem without a person', () => {
  const p = JSON.parse(readFileSync(path.join(dir, 'prompts.v1.json'), 'utf8'));
  assert.match(p.style, /no person/);
  assert.match(p.style, /no text/);
  assert.match(p.style, /no logo/);
});
