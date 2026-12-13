// Tutorial picture script (M10-T3, ADR 0082).
//
// Reads the step list and the prompt file, calls fal.ai through scripts/art/fal.mjs and writes the
// pictures to an EMPTY output directory, with a log of every prompt, seed and cost.
//
//   node scripts/art/tutorials/make-tutorial-pictures.mjs [--sample | --all | --heroes] [--run --out <dir> --cap <usd>]
//        [--method <id>] [--steps <file>] [--prompts <file>] [--ledger <file>] [--finish] [--assets <dir>]
//
// Default is a DRY RUN: it prints the number of calls and the estimated cost and writes nothing.
// --run makes real calls (this needs the owner's confirmed cap, M10-T4); nothing else does.
// --heroes: one picture per method (the placeholder set, owner 2026-12-10; real photographs come later). The hero step of a
// method is set in heroes.v1.json ({ "heroes": { "<method id>": "<step id>" } }); a method not listed uses its first step.
// --cap is the cap of the WHOLE milestone, not of one run: art/tutorials/ledger.json (committed) records every
// run, and a run stops when spent so far plus this run would pass the cap. --cap is required with --run.
// The key is read by fal.mjs from FAL_KEY (or an outbound proxy adds it). It is never printed,
// logged or written here; any output of the fal.mjs child is scrubbed of it before it is shown.
//
// Step list (contracts/reference/tutorials.v1.json, M10-T2). The shape this script reads:
//   { "kind": "tutorials", "version": 1, ..., "tutorials": { "<method id>": [ { "id": "<step id>", "picture": "tutorial_<method>_<step>", "safety": false } ] } }
// Method order is the order of the keys. A picture name used by several steps is made once. Any other shape,
// a picture name that does not match ^tutorial_[a-z0-9]+(_[a-z0-9]+)*$, or zero pictures is an error (exit 2).
//
// Prompt file (prompts.v1.json): { "style": "<stem>", "pictures": { "<picture name>": {
//   "prompt": "...", "seed": 123, "model": "fal-ai/flux/dev" (optional), "reference": "file" (optional, Kontext;
//   relative to the folder of the prompt file) } } }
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
export const DEFAULT_HEROES = path.join(here, 'heroes.v1.json');
export const DEFAULT_LEDGER = path.join(repo, 'art/tutorials/ledger.json');
export const DEFAULT_ASSETS = path.join(repo, 'ios/Cupmark/Assets.xcassets');
export const DEFAULT_CAP_USD = 15; // shown in a dry run only; a run needs --cap
export const NAME_PATTERN = /^tutorial_[a-z0-9]+(_[a-z0-9]+)*$/;
export const CALL_TIMEOUT_MS = 180000;

// List prices noted in scripts/art/README.md (USD per image).
export const PRICES = { 'fal-ai/flux/dev': 0.025, 'fal-ai/flux-pro/kontext': 0.04 };
export const DEFAULT_MODEL = 'fal-ai/flux/dev';
const IMAGE_SIZE = { width: 1024, height: 768 };

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// The methods of a step list as [[method id, steps]] in file order. Throws on an unknown shape.
export function methodEntries(stepList) {
  const t = stepList?.tutorials;
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('unknown step list shape: no "tutorials" object');
  const entries = Object.entries(t);
  for (const [method, steps] of entries) {
    if (!Array.isArray(steps)) throw new Error(`unknown step list shape: "${method}" is not an array of steps`);
    for (const step of steps) {
      if (typeof step?.id !== 'string' || typeof step?.picture !== 'string') throw new Error(`unknown step list shape: a step of "${method}" has no id or picture`);
      if (!NAME_PATTERN.test(step.picture)) throw new Error(`picture name not allowed: ${step.picture}`);
    }
  }
  return entries;
}

// Ordered unique pictures: [{ name, method, step }] (first use wins). Zero pictures is an error.
export function listPictures(stepList) {
  const seen = new Set();
  const out = [];
  for (const [method, steps] of methodEntries(stepList)) {
    for (const step of steps) {
      if (seen.has(step.picture)) continue;
      seen.add(step.picture);
      out.push({ name: step.picture, method, step: step.id });
    }
  }
  if (out.length === 0) throw new Error('the step list has no pictures');
  return out;
}

// Sample: one method complete (default the first) plus the first picture of the next two methods.
export function selectPictures(stepList, mode, sampleMethod, heroes = {}) {
  const all = listPictures(stepList);
  if (mode === 'all') return all;
  const entries = methodEntries(stepList);
  if (mode === 'heroes') {
    // one picture per method: the step named in the heroes map, else the first step
    const chosen = new Set();
    for (const [method, steps] of entries) {
      if (steps.length === 0) continue;
      const wanted = heroes[method];
      const hero = wanted === undefined ? steps[0] : steps.find((x) => x.id === wanted);
      if (!hero) throw new Error(`hero step "${wanted}" is not a step of method ${method}`);
      chosen.add(hero.picture);
    }
    for (const method of Object.keys(heroes)) if (!entries.some(([m]) => m === method)) throw new Error(`hero entry for unknown method ${method}`);
    return all.filter((p) => chosen.has(p.name));
  }
  const methods = entries.map(([m]) => m);
  const steps = Object.fromEntries(entries);
  const main = sampleMethod ?? methods[0];
  if (!methods.includes(main)) throw new Error(`sample method not in the step list: ${main}`);
  const others = methods.filter((m) => m !== main).slice(0, 2);
  const chosen = new Set(steps[main].map((s) => s.picture));
  for (const m of others) {
    // the first picture of the method that is not already in the sample (a shared picture is made once)
    const first = steps[m].find((s) => !chosen.has(s.picture));
    if (first) chosen.add(first.picture);
  }
  return all.filter((p) => chosen.has(p.name));
}

// The image set is named exactly like the picture (and like the name in the reference file): tutorial_<method>_<step>.
// Xcode accepts underscores in image set names; the app loads a picture by the name in the reference file.
export function assetName(pictureName) {
  if (!NAME_PATTERN.test(pictureName)) throw new Error(`picture name not allowed: ${pictureName}`);
  return pictureName;
}

export function buildCalls(pictures, prompts, promptsDir = '.') {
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
    if (spec.reference) request.image_url = `@${path.resolve(promptsDir, spec.reference)}`;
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
        timeout: CALL_TIMEOUT_MS,
      });
      const out = scrub(`${r.stdout ?? ''}${r.stderr ?? ''}`);
      // "OUT <file> <bytes> <width> <height>": the file name may hold spaces, so drop the last three fields
      const files = out.split('\n').filter((l) => l.startsWith('OUT ')).map((l) => l.slice(4).split(' ').slice(0, -3).join(' '));
      if (r.error) return { files: [], error: `${r.error.code ?? 'error'}: ${r.error.message}`.slice(0, 300) };
      if (r.status !== 0 || files.length === 0) return { files: [], error: out.slice(0, 600) };
      return { files };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  };
}

export function parseArgs(argv) {
  const o = { mode: null, heroMap: DEFAULT_HEROES, run: false, cap: null, ledger: DEFAULT_LEDGER, out: null, steps: DEFAULT_STEPS, prompts: DEFAULT_PROMPTS,
    finish: false, assets: DEFAULT_ASSETS, method: null };
  const need = (i) => {
    if (i + 1 >= argv.length) throw new Error(`missing value for ${argv[i]}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--sample') o.mode = 'sample';
    else if (a === '--all') o.mode = 'all';
    else if (a === '--heroes') o.mode = 'heroes';
    else if (a === '--hero-map') { o.heroMap = need(i); i++; }
    else if (a === '--run') o.run = true;
    else if (a === '--finish') o.finish = true;
    else if (a === '--cap') { o.cap = Number(need(i)); i++; }
    else if (a === '--ledger') { o.ledger = need(i); i++; }
    else if (a === '--out') { o.out = need(i); i++; }
    else if (a === '--steps') { o.steps = need(i); i++; }
    else if (a === '--prompts') { o.prompts = need(i); i++; }
    else if (a === '--assets') { o.assets = need(i); i++; }
    else if (a === '--method') { o.method = need(i); i++; }
    else throw new Error(`unknown argument ${a}`);
  }
  if (o.cap !== null && (!Number.isFinite(o.cap) || o.cap <= 0)) throw new Error('--cap must be a positive number of USD');
  if (o.run && o.cap === null) throw new Error('--run needs --cap <usd>: the cap of the whole milestone, not of this run');
  if (!o.mode) o.mode = 'sample';
  return o;
}

const usd = (n) => n.toFixed(3);

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function contactSheetHtml(done, title) {
  const cells = done.map((d) => `<figure><img src="pictures/${esc(encodeURIComponent(path.basename(d.file)))}" alt=""><figcaption>${esc(d.method)} / ${esc(d.step)}<br>${esc(d.name)}<br>seed ${esc(d.seed)}</figcaption></figure>`).join('\n');
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{background:#2A1810;color:#F3E3C8;font:14px sans-serif;margin:16px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}figure{margin:0}img{width:100%}</style>
<h1>${esc(title)}</h1><main>
${cells}
</main>
`;
}

export function readLedger(file) {
  if (!existsSync(file)) return { runs: [] };
  const l = readJson(file);
  if (!Array.isArray(l.runs)) throw new Error(`ledger has no runs array: ${file}`);
  return l;
}
export const spentSoFar = (ledger) => Number(ledger.runs.reduce((s, r) => s + r.cost_usd, 0).toFixed(3));

// main returns the exit code. Everything it shows goes through log().
export async function main(argv, { client = falClient(), log = console.log, now = () => new Date() } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { log(`error: ${e.message}`); return 2; }

  if (!existsSync(o.steps)) { log(`error: step list not found: ${o.steps}`); return 2; }
  if (!existsSync(o.prompts)) { log(`error: prompt file not found: ${o.prompts}`); return 2; }
  let calls, missing, ledger;
  try {
    const heroes = o.mode === 'heroes' && existsSync(o.heroMap) ? (readJson(o.heroMap).heroes ?? {}) : {};
    const pictures = selectPictures(readJson(o.steps), o.mode, o.method, heroes);
    ({ calls, missing } = buildCalls(pictures, readJson(o.prompts), path.dirname(path.resolve(o.prompts))));
    ledger = readLedger(o.ledger);
  } catch (e) { log(`error: ${e.message}`); return 2; }

  // pictures without a prompt are estimated at the default model price, so the estimate is honest
  const estimate = calls.reduce((s, c) => s + c.cost, 0) + missing.length * PRICES[DEFAULT_MODEL];
  const spentBefore = spentSoFar(ledger);
  const cap = o.cap ?? DEFAULT_CAP_USD;
  log(`${o.run ? 'RUN' : 'DRY RUN'} (${o.mode}): ${calls.length + missing.length} pictures, estimated cost ${usd(estimate)} USD`);
  log(`Milestone cap ${usd(cap)} USD${o.cap === null ? ' (default; a run needs --cap)' : ''}, spent so far ${usd(spentBefore)} USD (${o.ledger}), remaining ${usd(cap - spentBefore)} USD`);
  for (const c of calls) log(`  ${c.name}  ${c.model}  seed ${c.seed}  ${usd(c.cost)} USD`);
  if (missing.length) log(`warning: ${missing.length} pictures have no prompt and seed in the prompt file: ${missing.join(', ')}`);
  if (estimate > cap - spentBefore) log('note: the estimate is above the remaining cap; a run would stop before the cap is exceeded');
  if (!o.run) { log('Nothing was called and nothing was written. Add --run --cap <usd> --out <empty dir> to make the pictures.'); return 0; }

  if (missing.length) { log('error: not every picture has a prompt and seed; fix the prompt file first'); return 2; }
  if (!o.out) { log('error: --run needs --out <empty directory>'); return 2; }
  if (existsSync(o.out) && readdirSync(o.out).length > 0) { log(`error: output directory is not empty: ${o.out}`); return 2; }
  mkdirSync(path.join(o.out, 'pictures'), { recursive: true });

  const done = [];
  const failed = [];
  let spent = 0;
  let stopped = false;
  const lines = [`# Tutorial pictures (${o.mode}), milestone cap ${usd(cap)} USD, spent before this run ${usd(spentBefore)} USD`, ''];
  // This run's ledger entry is written BEFORE each call with that call's list price already counted, so a kill, a crash or an
  // exception never loses spent money. log.md, manifest.json and the contact sheet are rewritten after every step too.
  const entry = { date: now().toISOString().slice(0, 10), mode: o.mode, cap_usd: cap, calls: 0, failed: 0, cost_usd: 0 };
  let entryAdded = false;
  const saveLedger = () => {
    if (!entryAdded) { ledger.runs.push(entry); entryAdded = true; }
    entry.failed = failed.length;
    entry.cost_usd = Number(spent.toFixed(3));
    mkdirSync(path.dirname(path.resolve(o.ledger)), { recursive: true });
    writeFileSync(o.ledger, JSON.stringify(ledger, null, 2) + '\n');
  };
  const saveOutput = () => {
    const text = [...lines, '', `Total counted: ${usd(spent)} USD for ${done.length} pictures, ${failed.length} failed${stopped ? ', stopped at the cap' : ''}.`];
    writeFileSync(path.join(o.out, 'log.md'), scrub(text.join('\n')) + '\n');
    writeFileSync(path.join(o.out, 'manifest.json'), scrub(JSON.stringify({ mode: o.mode, cap_usd: cap, spent_before_usd: spentBefore, spent_usd: Number(spent.toFixed(3)), stopped_at_cap: stopped,
      failed, pictures: done.map((d) => ({ ...d, file: path.basename(d.file) })) }, null, 2)) + '\n');
    writeFileSync(path.join(o.out, 'contact-sheet.html'), contactSheetHtml(done, `Tutorial pictures (${o.mode})`));
  };
  try {
    for (const c of calls) {
      if (spentBefore + spent + c.cost > cap) {
        stopped = true;
        log(`STOP: the milestone cap of ${usd(cap)} USD would be exceeded by ${c.name} (spent so far ${usd(spentBefore + spent)} USD).`);
        break;
      }
      spent += c.cost; // counted before the call: a failed, timed out or crashed call may still be billed
      entry.calls += 1;
      saveLedger();
      const outPrefix = path.join(o.out, 'pictures', c.name);
      const stamp = `- ${c.model} | ${c.name} | seed ${c.seed} | ~$${usd(c.cost)} | prompt: ${c.prompt}`;
      let res;
      try {
        res = await client({ model: c.model, request: c.request, outPrefix });
      } catch (e) {
        failed.push(c.name);
        lines.push(`${stamp} | FAILED: exception: ${scrub(e?.message ?? e)}`);
        throw e;
      }
      if (!res.files?.length) {
        failed.push(c.name);
        lines.push(`${stamp} | FAILED: ${scrub(res.error ?? 'no image')}`);
        log(`failed: ${c.name}`);
      } else {
        lines.push(stamp);
        done.push({ name: c.name, method: c.method, step: c.step, asset: assetName(c.name), model: c.model, seed: c.seed, cost: c.cost, prompt: c.prompt, file: res.files[0] });
        log(`made: ${c.name}`);
      }
      saveLedger();
      saveOutput();
    }
  } finally {
    if (entryAdded) saveLedger();
    saveOutput();
  }
  spent = Number(spent.toFixed(3));
  log(`Spent (counted) ${usd(spent)} USD, ${usd(spentBefore + spent)} USD in all. Log: ${path.join(o.out, 'log.md')}; contact sheet: ${path.join(o.out, 'contact-sheet.html')}`);

  const py = (args) => spawnSync('python3', [path.join(here, 'finish.py'), ...args], { encoding: 'utf8', timeout: 120000 });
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
