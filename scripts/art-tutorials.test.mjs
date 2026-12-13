// Tests for scripts/art/tutorials/make-tutorial-pictures.mjs (M10-T3). No call to fal: a fake client is used.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildShotlist, generate as generateShotlist } from './art/tutorials/shotlist.mjs';
import {
  assetName, buildCalls, contactSheetHtml, falClient, listPictures, main, methodEntries, scrub, selectPictures,
} from './art/tutorials/make-tutorial-pictures.mjs';

const scripts = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(scripts, '..');
const dir = path.join(scripts, 'art/tutorials');
const STEPS = path.join(dir, 'fixtures/tutorials.fixture.json');
const REAL_SHAPE = path.join(dir, 'fixtures/tutorials.real-shape.json'); // copy of contracts/reference/tutorials.v1.json (M10-T2)
const REAL_FILE = path.join(repo, 'contracts/reference/tutorials.v1.json');
const PROMPTS = path.join(dir, 'fixtures/prompts.fixture.json');
const REPO_PROMPTS = path.join(dir, 'prompts.v1.json');
const SCRIPT = path.join(dir, 'make-tutorial-pictures.mjs');
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const stepList = json(STEPS);
const tmp = () => mkdtempSync(path.join(tmpdir(), 'tut-test-'));
const ledgerIn = (runs = []) => {
  const f = path.join(tmp(), 'ledger.json');
  writeFileSync(f, JSON.stringify({ runs }));
  return f;
};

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
const base = (extra = []) => ['--steps', STEPS, '--prompts', PROMPTS, ...extra];

test('sample: one method complete plus the first new picture of two others', () => {
  const names = selectPictures(stepList, 'sample').map((p) => p.name);
  assert.deepEqual(names, ['tutorial_alpha_heat', 'tutorial_alpha_grind', 'tutorial_alpha_pour', 'tutorial_beta_fill', 'tutorial_gamma_rinse']);
});

test('sample method can be chosen; unknown method is an error', () => {
  const names = selectPictures(stepList, 'sample', 'gamma').map((p) => p.name);
  assert.deepEqual(names, ['tutorial_alpha_heat', 'tutorial_beta_fill', 'tutorial_gamma_rinse', 'tutorial_gamma_press']);
  assert.throws(() => selectPictures(stepList, 'sample', 'nope'));
});

test('all: every picture once, shared pictures made once', () => {
  assert.equal(selectPictures(stepList, 'all').length, 7);
  assert.equal(listPictures(stepList).length, 7);
});

test('the real shape (copy of the M10-T2 file): 13 methods, 97 pictures', () => {
  const real = json(REAL_SHAPE);
  assert.equal(methodEntries(real).length, 13);
  assert.equal(listPictures(real).length, 97);
  assert.equal(selectPictures(real, 'all').length, 97);
  assert.equal(selectPictures(real, 'sample').length, 9); // 7 steps of the first method plus one each of the next two
});

test('the real file, when it is in the repo, has the shape the script reads', { skip: !existsSync(REAL_FILE) && 'contracts/reference/tutorials.v1.json not in this checkout yet' }, () => {
  const real = json(REAL_FILE);
  const names = listPictures(real).map((p) => p.name);
  const prompts = json(REPO_PROMPTS).pictures;
  for (const n of names) assert.ok(prompts[n], `prompt for ${n}`);
  assert.equal(Object.keys(prompts).length, names.length, 'no prompt for a picture that is not in the step list');
});

test('an unknown shape, zero pictures or a bad picture name fails loudly (exit 2)', async () => {
  const bad = {
    old: { methods: { a: { steps: [{ id: 'x', picture: 'tutorial_a_x' }] } } },
    notArray: { tutorials: { a: { steps: [] } } },
    zero: { tutorials: { a: [] } },
    noPicture: { tutorials: { a: [{ id: 'x' }] } },
    badName: { tutorials: { a: [{ id: 'x', picture: '../evil' }] } },
    upper: { tutorials: { a: [{ id: 'x', picture: 'tutorial_A_x' }] } },
  };
  for (const [label, content] of Object.entries(bad)) {
    const file = path.join(tmp(), 'steps.json');
    writeFileSync(file, JSON.stringify(content));
    const { lines, log } = capture();
    const code = await main(['--all', '--steps', file, '--prompts', PROMPTS], { log });
    assert.equal(code, 2, label);
    assert.ok(lines.some((l) => l.startsWith('error:')), label);
  }
});

test('image sets are named exactly like the pictures', () => {
  assert.equal(assetName('tutorial_v60_bloom'), 'tutorial_v60_bloom');
  assert.throws(() => assetName('Tutorial V60'));
});

test('calls carry the style, the seed, the model price and the reference (relative to the prompt file)', () => {
  const { calls, missing } = buildCalls(listPictures(stepList), json(PROMPTS), '/prompts/dir');
  assert.deepEqual(missing, []);
  assert.equal(calls[0].prompt, 'Flat test style. a kettle on a stove');
  assert.equal(calls[0].request.seed, 101);
  assert.equal(calls[0].cost, 0.025);
  const k = calls.find((c) => c.name === 'tutorial_alpha_pour');
  assert.equal(k.cost, 0.04);
  assert.equal(k.request.image_url, '@/prompts/dir/ref.jpg');
});

test('dry run prints the estimate, spent so far and remaining; calls nothing and writes nothing', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const ledger = ledgerIn([{ date: '2026-12-11', mode: 'sample', calls: 9, failed: 0, cost_usd: 0.225 }]);
  const { lines, log } = capture();
  const code = await main(base(['--all', '--out', out, '--ledger', ledger, '--cap', '5']), { client, log });
  assert.equal(code, 0);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(out), false);
  assert.match(lines[0], /DRY RUN \(all\): 7 pictures, estimated cost 0\.190 USD/);
  assert.match(lines[1], /cap 5\.000 USD, spent so far 0\.225 USD.*remaining 4\.775 USD/);
});

test('dry run on the real shape estimates 97 pictures honestly, also without prompts', async () => {
  const { lines, log } = capture();
  const empty = path.join(tmp(), 'p.json');
  writeFileSync(empty, JSON.stringify({ style: 's', pictures: {} }));
  const code = await main(['--all', '--steps', REAL_SHAPE, '--prompts', empty, '--ledger', ledgerIn()], { log });
  assert.equal(code, 0);
  assert.match(lines[0], /97 pictures, estimated cost 2\.425 USD/);
  assert.ok(lines.some((l) => /97 pictures have no prompt/.test(l)));
});

test('the prompt file in the repo covers all 97 pictures of the real shape with unique seeds and the style rules', async () => {
  const p = json(REPO_PROMPTS);
  for (const rule of ['no person', 'no hands', 'no brand', 'no logo', 'no text']) assert.match(p.style, new RegExp(rule, 'i'));
  const names = listPictures(json(REAL_SHAPE)).map((x) => x.name);
  assert.deepEqual(Object.keys(p.pictures).sort(), [...names].sort());
  const seeds = Object.values(p.pictures).map((x) => x.seed);
  assert.equal(new Set(seeds).size, 97);
  for (const x of Object.values(p.pictures)) assert.ok(x.prompt.length > 30 && Number.isInteger(x.seed));
  const { lines, log } = capture();
  const code = await main(['--all', '--steps', REAL_SHAPE, '--prompts', REPO_PROMPTS, '--ledger', ledgerIn()], { log });
  assert.equal(code, 0);
  assert.match(lines[0], /97 pictures, estimated cost 2\.425 USD/);
  assert.ok(!lines.some((l) => /no prompt/.test(l)));
});

test('--run needs --cap (the whole milestone cap)', async () => {
  const { client, calls } = fakeClient();
  const { lines, log } = capture();
  const code = await main(base(['--all', '--run', '--out', path.join(tmp(), 'o'), '--ledger', ledgerIn()]), { client, log });
  assert.equal(code, 2);
  assert.equal(calls.length, 0);
  assert.ok(lines.some((l) => /needs --cap/.test(l)));
});

test('run writes pictures, log with every prompt and seed, cost, contact sheet and the ledger', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const ledger = ledgerIn();
  const { log } = capture();
  const code = await main(base(['--sample', '--run', '--cap', '15', '--out', out, '--ledger', ledger]), { client, log, now: () => new Date('2026-12-11T10:00:00Z') });
  assert.equal(code, 0);
  assert.equal(calls.length, 5);
  assert.deepEqual(readdirSync(path.join(out, 'pictures')).sort(), ['tutorial_alpha_grind.png', 'tutorial_alpha_heat.png', 'tutorial_alpha_pour.png', 'tutorial_beta_fill.png', 'tutorial_gamma_rinse.png']);
  const logText = readFileSync(path.join(out, 'log.md'), 'utf8');
  assert.match(logText, /seed 103/);
  assert.match(logText, /prompt: Flat test style\. water poured over coffee/);
  const manifest = json(path.join(out, 'manifest.json'));
  assert.equal(manifest.spent_usd, 0.14);
  assert.equal(manifest.pictures[0].asset, 'tutorial_alpha_heat');
  assert.match(readFileSync(path.join(out, 'contact-sheet.html'), 'utf8'), /tutorial_alpha_heat/);
  assert.deepEqual(json(ledger).runs, [{ date: '2026-12-11', mode: 'sample', cap_usd: 15, calls: 5, failed: 0, cost_usd: 0.14 }]);
});

test('the cap is for the whole milestone: spent so far counts, the run stops at cap minus spent', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const ledger = ledgerIn([{ date: '2026-12-10', mode: 'sample', calls: 10, failed: 0, cost_usd: 0.3 }]);
  const { lines, log } = capture();
  // remaining 0.36: 0.025 + 0.025 + 0.04 (kontext) ... all 7 cost 0.19 would fit, so use a cap that stops after two
  const code = await main(base(['--all', '--run', '--cap', '0.36', '--out', out, '--ledger', ledger]), { client, log });
  assert.equal(code, 3);
  assert.equal(calls.length, 2); // 0.3 + 0.05 = 0.35; the kontext call (0.04) would pass 0.36
  assert.ok(lines.some((l) => l.startsWith('STOP:')));
  assert.equal(json(path.join(out, 'manifest.json')).stopped_at_cap, true);
  assert.equal(json(ledger).runs.length, 2);
  assert.equal(json(ledger).runs[1].cost_usd, 0.05);
});

test('a run with no room left makes no call and adds no ledger entry', async () => {
  const { client, calls } = fakeClient();
  const ledger = ledgerIn([{ date: '2026-12-10', mode: 'all', calls: 100, failed: 0, cost_usd: 15 }]);
  const { log } = capture();
  const code = await main(base(['--all', '--run', '--cap', '15', '--out', path.join(tmp(), 'o'), '--ledger', ledger]), { client, log });
  assert.equal(code, 3);
  assert.equal(calls.length, 0);
  assert.equal(json(ledger).runs.length, 1);
});

test('a non-empty output directory is refused', async () => {
  const { client, calls } = fakeClient();
  const out = tmp();
  writeFileSync(path.join(out, 'old.png'), 'x');
  const { lines, log } = capture();
  const code = await main(base(['--all', '--run', '--cap', '15', '--out', out, '--ledger', ledgerIn()]), { client, log });
  assert.equal(code, 2);
  assert.equal(calls.length, 0);
  assert.ok(lines.some((l) => /not empty/.test(l)));
});

test('a run is refused when any picture lacks a prompt or a seed', async () => {
  for (const pictures of [{}, { tutorial_alpha_heat: { prompt: 'x' } }]) {
    const { client, calls } = fakeClient();
    const work = tmp();
    const prompts = path.join(work, 'p.json');
    writeFileSync(prompts, JSON.stringify({ style: 's', pictures }));
    const { lines, log } = capture();
    const code = await main(['--all', '--run', '--cap', '15', '--steps', STEPS, '--prompts', prompts, '--out', path.join(work, 'o'), '--ledger', ledgerIn()], { client, log });
    assert.equal(code, 2);
    assert.equal(calls.length, 0);
    assert.ok(lines.some((l) => /no prompt and seed/.test(l)));
  }
});

test('the key never appears in output, log, manifest or files', async () => {
  const secret = 'test-secret-key-0123456789';
  const before = process.env.FAL_KEY;
  process.env.FAL_KEY = secret;
  try {
    // a client whose failure message contains the key, as a hostile server echo could
    const client = async () => ({ files: [], error: `denied for ${secret}` });
    const out = path.join(tmp(), 'out');
    const ledger = ledgerIn();
    const { lines, log } = capture();
    await main(base(['--sample', '--run', '--cap', '15', '--out', out, '--ledger', ledger]), { client, log });
    const everything = lines.join('\n') + readdirSync(out).filter((f) => !f.endsWith('pictures')).map((f) => readFileSync(path.join(out, f), 'utf8')).join('\n') + readFileSync(ledger, 'utf8');
    assert.ok(!everything.includes(secret));
    assert.ok(readFileSync(path.join(out, 'log.md'), 'utf8').includes('[key hidden]'));
    assert.equal(scrub(`x ${secret} y`), 'x [key hidden] y');

    const r = spawnSync(process.execPath, [SCRIPT, '--all', '--steps', STEPS, '--prompts', PROMPTS, '--ledger', ledger], { env: { ...process.env, FAL_KEY: secret }, encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.ok(!(r.stdout + r.stderr).includes(secret));
  } finally {
    if (before === undefined) delete process.env.FAL_KEY; else process.env.FAL_KEY = before;
  }
});

test('the fal client takes an output path with spaces and reports a failure', async () => {
  const work = tmp();
  const fake = path.join(work, 'fake-fal.mjs');
  writeFileSync(fake, `const [, , , , prefix] = process.argv; console.log('OUT ' + prefix + '.png 123 1024 768'); console.log('seed 1');\n`);
  const client = falClient({ falScript: fake });
  const res = await client({ model: 'm', request: { prompt: 'p' }, outPrefix: '/some dir/with spaces/pic' });
  assert.deepEqual(res.files, ['/some dir/with spaces/pic.png']);
  const bad = path.join(work, 'bad-fal.mjs');
  writeFileSync(bad, `console.log('ERR 500 boom'); process.exit(1);\n`);
  const res2 = await falClient({ falScript: bad })({ model: 'm', request: {}, outPrefix: 'x' });
  assert.deepEqual(res2.files, []);
  assert.match(res2.error, /boom/);
});

test('the contact sheet escapes names', () => {
  const html = contactSheetHtml([{ name: '<b>"x"</b>', method: 'a&b', step: 's', seed: 1, file: 'p q.png' }], '<t>');
  assert.ok(!html.includes('<b>'));
  assert.match(html, /&lt;b&gt;&quot;x&quot;/);
  assert.match(html, /p%20q\.png/);
});

// finish.py needs Pillow; without it these tests are skipped with a clear message.
const hasPillow = spawnSync('python3', ['-c', 'import PIL'], { encoding: 'utf8' }).status === 0;
const finishPy = path.join(dir, 'finish.py');
test('finish.py: image set named like the picture, 800 px long side, JPEG q78, Contents.json; a re-run overwrites',
  { skip: !hasPillow && 'Python 3 with Pillow is not installed' }, () => {
    const out = tmp();
    const assets = tmp();
    const picDir = path.join(out, 'pictures');
    spawnSync('python3', ['-c', `import os,sys\nfrom PIL import Image\nos.makedirs(sys.argv[1])\nImage.new('RGB',(1600,1200),(120,60,20)).save(os.path.join(sys.argv[1],'tutorial_a_x.png'))`, picDir]);
    const pic = { name: 'tutorial_a_x', method: 'a', step: 'x', asset: 'tutorial_a_x', file: 'tutorial_a_x.png' };
    writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ pictures: [pic] }));
    const r = spawnSync('python3', [finishPy, 'finish', out, assets], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const set = path.join(assets, 'tutorial_a_x.imageset');
    assert.deepEqual(readdirSync(set).sort(), ['Contents.json', 'tutorial_a_x.jpg']);
    assert.deepEqual(json(path.join(set, 'Contents.json')).images, [{ filename: 'tutorial_a_x.jpg', idiom: 'universal' }]);
    const info = spawnSync('python3', ['-c', `import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1])\nprint(im.format, im.size[0], im.size[1], im.quantization[0][0])`, path.join(set, 'tutorial_a_x.jpg')], { encoding: 'utf8' });
    // q78 gives a first luminance quantisation value of 7
    assert.equal(info.stdout.trim(), 'JPEG 800 600 7');
    writeFileSync(path.join(set, 'tutorial_a_x.jpg'), 'old');
    assert.equal(spawnSync('python3', [finishPy, 'finish', out, assets]).status, 0);
    assert.notEqual(readFileSync(path.join(set, 'tutorial_a_x.jpg'), 'utf8').slice(0, 3), 'old');
  });

test('a client that throws loses no money: the ledger already holds the first call and the call that threw', async () => {
  const out = path.join(tmp(), 'out');
  const ledger = ledgerIn();
  let n = 0;
  const seenLedger = [];
  const client = async ({ outPrefix }) => {
    n += 1;
    seenLedger.push(json(ledger).runs.at(-1).calls); // the entry is on disk before the call is made
    if (n === 2) throw new Error('boom');
    writeFileSync(`${outPrefix}.png`, 'x');
    return { files: [`${outPrefix}.png`] };
  };
  const { log } = capture();
  await assert.rejects(main(base(['--all', '--run', '--cap', '15', '--out', out, '--ledger', ledger]), { client, log }), /boom/);
  assert.deepEqual(seenLedger, [1, 2]);
  const run = json(ledger).runs[0];
  assert.equal(run.calls, 2);
  assert.equal(run.failed, 1);
  assert.equal(run.cost_usd, 0.05);
  assert.equal(run.cap_usd, 15);
  // log.md and manifest.json were written as well (finally block)
  assert.match(readFileSync(path.join(out, 'log.md'), 'utf8'), /FAILED: exception: boom/);
  assert.equal(json(path.join(out, 'manifest.json')).spent_usd, 0.05);
});

test('the ledger and the log are updated after every call, not only at the end', async () => {
  const out = path.join(tmp(), 'out');
  const ledger = ledgerIn();
  const costs = [];
  const client = async ({ outPrefix }) => {
    costs.push(json(ledger).runs.at(-1).cost_usd);
    if (costs.length > 1) assert.match(readFileSync(path.join(out, 'log.md'), 'utf8'), /Total counted/);
    writeFileSync(`${outPrefix}.png`, 'x');
    return { files: [`${outPrefix}.png`] };
  };
  const { log } = capture();
  await main(base(['--all', '--run', '--cap', '15', '--out', out, '--ledger', ledger]), { client, log });
  assert.deepEqual(costs.slice(0, 3), [0.025, 0.05, 0.09]);
});

const heroesReal = () => json(path.join(dir, 'heroes.v1.json')).heroes;

test('heroes: one picture per method, the named step, else the first step', () => {
  const names = selectPictures(stepList, 'heroes', null, { beta: 'fill' }).map((p) => p.name);
  assert.deepEqual(names, ['tutorial_alpha_heat', 'tutorial_beta_fill', 'tutorial_gamma_rinse', 'tutorial_delta_clean']);
  assert.throws(() => selectPictures(stepList, 'heroes', null, { beta: 'nope' }), /hero step/);
  assert.throws(() => selectPictures(stepList, 'heroes', null, { zeta: 'x' }), /unknown method/);
});

test('heroes of the real step list: 13 pictures, one per method, cost 0.325 USD, every hero is a real step with a prompt', async () => {
  const real = json(REAL_SHAPE);
  const heroes = heroesReal();
  const picks = selectPictures(real, 'heroes', null, heroes);
  assert.equal(picks.length, 13);
  assert.equal(new Set(picks.map((p) => p.method)).size, 13);
  for (const [m, step] of Object.entries(heroes)) assert.ok(picks.some((p) => p.method === m && p.step === step), `${m}.${step}`);
  const { lines, log } = capture();
  const code = await main(['--heroes', '--steps', REAL_SHAPE, '--prompts', REPO_PROMPTS, '--ledger', ledgerIn()], { log });
  assert.equal(code, 0);
  assert.match(lines[0], /DRY RUN \(heroes\): 13 pictures, estimated cost 0\.325 USD/);
});

test('heroes run writes 13 pictures, a contact sheet and a ledger entry of mode heroes', async () => {
  const { client, calls } = fakeClient();
  const out = path.join(tmp(), 'out');
  const ledger = ledgerIn();
  const { log } = capture();
  const code = await main(['--heroes', '--run', '--cap', '15', '--steps', REAL_SHAPE, '--prompts', REPO_PROMPTS, '--out', out, '--ledger', ledger], { client, log });
  assert.equal(code, 0);
  assert.equal(calls.length, 13);
  assert.equal(json(ledger).runs[0].mode, 'heroes');
  assert.equal(json(ledger).runs[0].cost_usd, 0.325);
  assert.match(readFileSync(path.join(out, 'contact-sheet.html'), 'utf8'), /tutorial_v60_pour_slowly/);
});

test('shot list: one numbered shot per step with caption and framing hint, a check-off table per method', () => {
  const texts = { en: { 'alpha.heat': 'Heat the water.', 'alpha.grind': 'Grind.', 'alpha.pour': 'Pour.', 'beta.heat': 'Heat.', 'beta.fill': 'Fill.', 'gamma.rinse': 'Rinse.', 'gamma.press': 'Press.', 'delta.clean': 'Clean.' } };
  const md = buildShotlist(stepList, texts, json(PROMPTS));
  assert.match(md, /## Alpha \(3 shots\)/);
  assert.match(md, /1\. `tutorial_alpha_heat` \(step `heat`\): Heat the water\.\n   Frame: a kettle on a stove\./);
  assert.equal((md.match(/^\| # \|/gm) ?? []).length, 4);
  assert.match(md, /\| 3 \| `tutorial_alpha_pour` \| \[ \] \| \[ \] \| \[ \] \|/);
  assert.throws(() => buildShotlist(stepList, { en: {} }, json(PROMPTS)), /no English text/);
});

test('docs/design/tutorial-shotlist.md matches the JSON (run scripts/art/tutorials/shotlist.mjs to update it)', () => {
  const real = existsSync(REAL_FILE);
  const text = generateShotlist(real
    ? { steps: REAL_FILE, texts: path.join(repo, 'contracts/reference/tutorial-texts.v1.json'), prompts: REPO_PROMPTS }
    : { steps: REAL_SHAPE, texts: path.join(dir, 'fixtures/tutorial-texts.real-shape.json'), prompts: REPO_PROMPTS });
  assert.equal(readFileSync(path.join(repo, 'docs/design/tutorial-shotlist.md'), 'utf8'), text);
  assert.equal((text.match(/^## /gm) ?? []).length, 13);
  assert.equal((text.match(/^\d+\. `tutorial_/gm) ?? []).length, 97);
});
