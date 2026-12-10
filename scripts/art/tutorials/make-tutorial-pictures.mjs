// Tutorial picture script (M10-T3, ADR 0082).
//
// Reads the step list and the prompt file, calls fal.ai through scripts/art/fal.mjs and writes the
// pictures to an EMPTY output directory, with a log of every prompt, seed and cost.
//
//   node scripts/art/tutorials/make-tutorial-pictures.mjs [--sample | --all] [--run --out <dir>]
//        [--cap <usd>] [--method <id>] [--steps <file>] [--prompts <file>] [--finish] [--assets <dir>]
//
// Default is a DRY RUN: it prints the number of calls and the estimated cost and writes nothing.
// --run makes real calls (this needs the owner's confirmed cap, M10-T4); nothing else does.
// The key is read by fal.mjs from FAL_KEY (or an outbound proxy adds it). It is never printed,
// logged or written here; any output of the fal.mjs child is scrubbed of it before it is shown.
//
// Step list (contracts/reference/tutorials.v1.json, M10-T2). Minimal shape this script relies on:
//   { "version": 1, "methods": { "<method id>": { "steps": [ { "id": "<step id>", "picture": "<picture name>" } ] } } }
// Method order is the order of the keys. A picture name may be used by several steps (made once).
//
// Prompt file (prompts.v1.json): { "style": "<stem>", "pictures": { "<picture name>": {
//   "prompt": "...", "seed": 123, "model": "fal-ai/flux/dev" (optional), "reference": "file" (optional, Kontext) } } }
// The sent prompt is  style + " " + prompt.  Change a seed to make a picture again.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
export const FAL_SCRIPT = path.join(repo, 'scripts/art/fal.mjs');
export const DEFAULT_STEPS = path.join(repo, 'contracts/reference/tutorials.v1.json');
export const DEFAULT_PROMPTS = path.join(here, 'prompts.v1.json');
export const DEFAULT_ASSETS = path.join(repo, 'ios/Cupmark/Assets.xcassets');
export const DEFAULT_CAP_USD = 15;

// List prices noted in scripts/art/README.md (USD per image).
export const PRICES = { 'fal-ai/flux/dev': 0.025, 'fal-ai/flux-pro/kontext': 0.04 };
export const DEFAULT_MODEL = 'fal-ai/flux/dev';
const IMAGE_SIZE = { width: 1024, height: 768 };

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// Ordered unique pictures: [{ name, method, step }] (first use wins).
export function listPictures(stepList) {
  const seen = new Set();
  const out = [];
  for (const [method, entry] of Object.entries(stepList.methods ?? {})) {
    for (const step of entry.steps ?? []) {
      if (!step.picture || seen.has(step.picture)) continue;
      seen.add(step.picture);
      out.push({ name: step.picture, method, step: step.id });
    }
  }
  return out;
}

// Sample: one method complete (default the first) plus the first picture of the next two methods.
export function selectPictures(stepList, mode, sampleMethod) {
  const all = listPictures(stepList);
  if (mode === 'all') return all;
  const methods = Object.keys(stepList.methods ?? {});
  const main = sampleMethod ?? methods[0];
  if (!methods.includes(main)) throw new Error(`sample method not in the step list: ${main}`);
  const others = methods.filter((m) => m !== main).slice(0, 2);
  const chosen = new Set();
  for (const step of stepList.methods[main].steps ?? []) if (step.picture) chosen.add(step.picture);
  for (const m of others) {
    // the first picture of the method that is not already in the sample (a picture shared with the main method is made once)
    const first = (stepList.methods[m].steps ?? []).find((s) => s.picture && !chosen.has(s.picture));
    if (first) chosen.add(first.picture);
  }
  return all.filter((p) => chosen.has(p.name));
}

export function assetName(pictureName) {
  const parts = pictureName.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return 'Tutorial' + parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');
}

export function buildCalls(pictures, prompts) {
  const missing = [];
  const calls = [];
  for (const p of pictures) {
    const spec = prompts.pictures?.[p.name];
    if (!spec || typeof spec.prompt !== 'string' || !Number.isInteger(spec.seed)) {
      missing.push(p.name);
      continue;
    }
    const model = spec.model ?? DEFAULT_MODEL;
    const cost = PRICES[model];
    if (cost === undefined) throw new Error(`no price known for model ${model}`);
    const prompt = `${prompts.style ?? ''} ${spec.prompt}`.trim();
    const request = { prompt, seed: spec.seed };
    if (model === 'fal-ai/flux/dev') Object.assign(request, { image_size: IMAGE_SIZE, num_inference_steps: 28 });
    else request.aspect_ratio = '4:3';
    if (spec.reference) request.image_url = `@${spec.reference}`;
    calls.push({ ...p, model, cost, seed: spec.seed, prompt, request, asset: assetName(p.name) });
  }
  return { calls, missing };
}

export function scrub(text, key = process.env.FAL_KEY) {
  return key ? String(text).split(key).join('[key hidden]') : String(text);
}

// Real client: runs scripts/art/fal.mjs. Returns { files, error }.
export function falClient({ falScript = FAL_SCRIPT } = {}) {
  return async ({ model, request, outPrefix }) => {
    const work = mkdtempSync(path.join(tmpdir(), 'cupmark-tut-'));
    try {
      const reqFile = path.join(work, 'req.json');
      writeFileSync(reqFile, JSON.stringify(request));
      const r = spawnSync(process.execPath, [falScript, model, reqFile, outPrefix], {
        env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
        encoding: 'utf8',
      });
      const out = scrub(`${r.stdout ?? ''}${r.stderr ?? ''}`);
      const files = out.split('\n').filter((l) => l.startsWith('OUT ')).map((l) => l.split(' ')[1]);
      if (r.status !== 0 || files.length === 0) return { files: [], error: out.slice(0, 600) };
      return { files };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  };
}

export function parseArgs(argv) {
  const o = { mode: null, run: false, cap: DEFAULT_CAP_USD, out: null, steps: DEFAULT_STEPS, prompts: DEFAULT_PROMPTS,
    finish: false, assets: DEFAULT_ASSETS, method: null };
  const need = (i) => {
    if (i + 1 >= argv.length) throw new Error(`missing value for ${argv[i]}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--sample') o.mode = 'sample';
    else if (a === '--all') o.mode = 'all';
    else if (a === '--run') o.run = true;
    else if (a === '--finish') o.finish = true;
    else if (a === '--cap') { o.cap = Number(need(i)); i++; }
    else if (a === '--out') { o.out = need(i); i++; }
    else if (a === '--steps') { o.steps = need(i); i++; }
    else if (a === '--prompts') { o.prompts = need(i); i++; }
    else if (a === '--assets') { o.assets = need(i); i++; }
    else if (a === '--method') { o.method = need(i); i++; }
    else throw new Error(`unknown argument ${a}`);
  }
  if (!Number.isFinite(o.cap) || o.cap <= 0) throw new Error('--cap must be a positive number of USD');
  if (!o.mode) o.mode = 'sample';
  return o;
}

const usd = (n) => n.toFixed(3);

export function contactSheetHtml(done, title) {
  const cells = done.map((d) => `<figure><img src="pictures/${path.basename(d.file)}" alt=""><figcaption>${d.method} / ${d.step}<br>${d.name}<br>seed ${d.seed}</figcaption></figure>`).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{background:#2A1810;color:#F3E3C8;font:14px sans-serif;margin:16px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}figure{margin:0}img{width:100%}</style>
<h1>${title}</h1><main>
${cells}
</main>
`;
}

// main returns the exit code. Everything it shows goes through log().
export async function main(argv, { client = falClient(), log = console.log } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { log(`error: ${e.message}`); return 2; }

  if (!existsSync(o.steps)) { log(`error: step list not found: ${o.steps} (M10-T2 writes it)`); return 2; }
  if (!existsSync(o.prompts)) { log(`error: prompt file not found: ${o.prompts}`); return 2; }
  let pictures, calls, missing;
  try {
    pictures = selectPictures(readJson(o.steps), o.mode, o.method);
    ({ calls, missing } = buildCalls(pictures, readJson(o.prompts)));
  } catch (e) { log(`error: ${e.message}`); return 2; }

  const total = calls.reduce((s, c) => s + c.cost, 0);
  log(`${o.run ? 'RUN' : 'DRY RUN'} (${o.mode}): ${calls.length} calls, estimated cost ${usd(total)} USD, cap ${usd(o.cap)} USD`);
  for (const c of calls) log(`  ${c.name}  ${c.model}  seed ${c.seed}  ${usd(c.cost)} USD  ${c.asset}`);
  if (missing.length) log(`warning: ${missing.length} pictures have no prompt and seed in the prompt file: ${missing.join(', ')}`);
  if (total > o.cap) log('note: the estimate is above the cap; a run would stop before the cap is exceeded');
  if (!o.run) { log('Nothing was called and nothing was written. Add --run --out <empty dir> to make the pictures.'); return 0; }

  if (missing.length) { log('error: not every picture has a prompt; fix the prompt file first'); return 2; }
  if (!o.out) { log('error: --run needs --out <empty directory>'); return 2; }
  if (existsSync(o.out) && readdirSync(o.out).length > 0) { log(`error: output directory is not empty: ${o.out}`); return 2; }
  mkdirSync(path.join(o.out, 'pictures'), { recursive: true });

  const done = [];
  const failed = [];
  let spent = 0;
  let stopped = false;
  const lines = [`# Tutorial pictures (${o.mode}), cap ${usd(o.cap)} USD`, ''];
  for (const c of calls) {
    if (spent + c.cost > o.cap) {
      stopped = true;
      log(`STOP: the cap of ${usd(o.cap)} USD would be exceeded by ${c.name} (spent ${usd(spent)} USD).`);
      break;
    }
    const outPrefix = path.join(o.out, 'pictures', c.name);
    const res = await client({ model: c.model, request: c.request, outPrefix });
    spent += c.cost; // a failed call may still be billed: count it
    const stamp = `- ${c.model} | ${c.name} | seed ${c.seed} | ~$${usd(c.cost)} | prompt: ${c.prompt}`;
    if (!res.files?.length) {
      failed.push(c.name);
      lines.push(`${stamp} | FAILED: ${scrub(res.error ?? 'no image')}`);
      log(`failed: ${c.name}`);
      continue;
    }
    lines.push(stamp);
    done.push({ name: c.name, method: c.method, step: c.step, asset: c.asset, model: c.model, seed: c.seed, cost: c.cost, prompt: c.prompt, file: res.files[0] });
    log(`made: ${c.name}`);
  }
  lines.push('', `Total counted: ${usd(spent)} USD for ${done.length} pictures, ${failed.length} failed${stopped ? ', stopped at the cap' : ''}.`);
  writeFileSync(path.join(o.out, 'log.md'), scrub(lines.join('\n')) + '\n');
  writeFileSync(path.join(o.out, 'manifest.json'), scrub(JSON.stringify({ mode: o.mode, cap_usd: o.cap, spent_usd: Number(spent.toFixed(3)), stopped_at_cap: stopped,
    failed, pictures: done.map((d) => ({ ...d, file: path.basename(d.file) })) }, null, 2)) + '\n');
  writeFileSync(path.join(o.out, 'contact-sheet.html'), contactSheetHtml(done, `Tutorial pictures (${o.mode})`));
  log(`Spent (counted) ${usd(spent)} USD. Log: ${path.join(o.out, 'log.md')}; contact sheet: ${path.join(o.out, 'contact-sheet.html')}`);

  const py = (args) => spawnSync('python3', ['-I', path.join(here, 'finish.py'), ...args], { encoding: 'utf8' });
  const sheet = py(['sheet', o.out]);
  log(sheet.status === 0 ? 'contact sheet PNG written' : 'contact sheet PNG skipped (needs Python 3 with Pillow)');
  if (o.finish) {
    const fin = py(['finish', o.out, o.assets]);
    log(scrub(`${fin.stdout}${fin.stderr}`).trim());
    if (fin.status !== 0) return 1;
  }
  return stopped ? 3 : failed.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
