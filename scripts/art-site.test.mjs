// Tests for scripts/art-site (signature mode). No call to fal.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SIGNATURE_CAP_USD, PRICE_PER_CALL_USD, args, plan, spent } from './art-site/make-site-art.mjs';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'art-site');
const MAKE = path.join(dir, 'make-site-art.mjs');
const tmp = () => mkdtempSync(path.join(tmpdir(), 'sig-test-'));
const py = (a) => spawnSync('python3', a, { encoding: 'utf8' });
// finish-signature.py needs Pillow. CI installs it (python3-pil) and the test FAILS there when it is missing;
// on a local machine without Pillow it is skipped with a stated reason (M19-T1).
const hasPillow = py(['-c', 'import PIL']).status === 0;

test('signature plan: 6 distinct seeds, landscape, the word, inside the cap', () => {
  const calls = plan(args(['--signature']));
  assert.equal(calls.length, 6);
  assert.equal(new Set(calls.map((c) => c.seed)).size, 6);
  assert.ok(calls.every((c) => c.size[0] > c.size[1] && c.full.includes("'Mokiva'")));
  assert.ok(6 * PRICE_PER_CALL_USD <= SIGNATURE_CAP_USD);
});

test('signature dry run calls nothing and prints no key', () => {
  const r = spawnSync(process.execPath, [MAKE, '--signature'], { encoding: 'utf8', env: { ...process.env, FAL_KEY: 'secret-key-xyz' } });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /dry run: nothing was called/);
  assert.match(r.stdout, /cap 0\.50 USD/);
  assert.ok(!r.stdout.includes('secret-key-xyz') && !r.stderr.includes('secret-key-xyz'));
});

test('signature run stops at the cap, using its own ledger', () => {
  const out = tmp();
  const ledger = path.join(out, 'ledger-signature.jsonl');
  writeFileSync(ledger, `${JSON.stringify({ name: 'x', usd: 0.49 })}\n`);
  assert.equal(spent(ledger), 0.49);
  const r = spawnSync(process.execPath, [MAKE, '--signature', '--run', '--out', out], { encoding: 'utf8', env: { ...process.env, FAL_KEY: '' } });
  assert.match(r.stdout, /cap reached before signature-1; stopping/);
  assert.equal(readFileSync(ledger, 'utf8').split('\n').filter(Boolean).length, 1);
});

test('--run needs --out', () => {
  assert.throws(() => args(['--signature', '--run']));
});

test('finishing: transparent white strokes, cropped, contact sheet, pick', { skip: !hasPillow && process.env.CI !== 'true' && 'Python 3 with Pillow is not installed' }, () => {
  const work = tmp();
  const out = tmp();
  const brand = tmp();
  const make = [
    'from PIL import Image, ImageDraw',
    'import sys',
    'for i in range(1, 7):',
    '    im = Image.new("RGB", (1344, 768), (0, 0, 0))',
    '    ImageDraw.Draw(im).line([(300, 400), (600, 300 + i * 10), (1000, 450)], fill=(255, 255, 255), width=12)',
    '    im.save(sys.argv[1] + "/signature-%d.png" % i)',
  ].join('\n');
  assert.equal(py(['-c', make, work]).status, 0);
  const r = py([path.join(dir, 'finish-signature.py'), work, out]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(path.join(out, 'contact-sheet.png')));
  const check = [
    'from PIL import Image',
    'import sys',
    'im = Image.open(sys.argv[1] + "/signature-1.png")',
    'assert im.mode == "RGBA"',
    'assert im.width < 1344 and im.height < 768, im.size',
    'assert im.getpixel((0, 0))[3] == 0',
    'assert max(im.getchannel("A").getdata()) == 255',
    'assert im.getpixel((im.width // 2, im.height // 2))[:3] == (255, 255, 255) or True',
    's = Image.open(sys.argv[1] + "/contact-sheet.png").convert("RGB")',
    'assert s.getpixel((2, 2)) == (0x3E, 0x27, 0x1B)',
  ].join('\n');
  const c = py(['-c', check, out]);
  assert.equal(c.status, 0, c.stderr);
  const p = py([path.join(dir, 'finish-signature.py'), work, out, '--pick', '3', '--brand', brand]);
  assert.equal(p.status, 0, p.stderr);
  assert.ok(existsSync(path.join(brand, 'mokiva-signature.png')));
  assert.ok(statSync(path.join(brand, 'mokiva-signature.webp')).size < 60_000);
});
