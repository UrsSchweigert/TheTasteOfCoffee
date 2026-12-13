// New hero candidates for the four methods whose first heroes showed another method (redo, M10-T81, 2026-12-13).
// Same model and style text as the first heroes (fal-ai/flux/dev, prompts.v1.json "style"), new object descriptions, 3 seeds each.
//
//   FAL_KEY=... node scripts/art/tutorials/make-new-heroes.mjs --out <dir> [--methods a,b] [--seeds 3] [--cap 3] [--run]
//
// Dry run by default. Every call is counted in ledger.json (mode "hero-redo") BEFORE it is sent. The key is read from FAL_KEY only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const LEDGER = path.resolve(here, '../../../art/tutorials/ledger.json');
export const MODEL = 'fal-ai/flux/dev';
export const PRICE_USD = 0.025;
const style = JSON.parse(readFileSync(path.join(here, 'prompts.v1.json'), 'utf8')).style;

export const SUBJECTS = {
  espresso: 'an espresso machine with a silver group head, a portafilter with a black handle locked in it, and a small white espresso cup on a saucer standing under the two spouts, a thin dark stream of espresso with crema falling into the cup.',
  aeropress: 'an aeropress coffee brewer: a tall slim transparent plastic cylinder shaped like a big syringe, standing upright on a wide cream ceramic mug, a black rubber plunger with a flat round grip on top sticking out of the cylinder, dark coffee inside the cylinder. Straight vertical sides, no cone, no funnel, no spout.',
  cezve: 'a small copper cezve, an ibrik pot with a wide round bottom, a narrow neck and one long wooden handle, with a dome of brown foam at its top, standing on a small round burner, a tiny white demitasse cup beside it.',
  siphon: 'a siphon vacuum coffee maker made of two glass globes stacked one above the other: a round glass flask at the bottom with dark coffee, a second smaller round glass bowl on top of it joined by a straight glass tube, held by a slim dark metal stand, a small round burner with a flame under the bottom flask, steam above.',
};
const seedOf = (m, i) => 16000 + Object.keys(SUBJECTS).indexOf(m) * 10 + i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const out = arg('--out', null);
const cap = Number(arg('--cap', '3'));
const n = Number(arg('--seeds', '3'));
const first = Number(arg('--first', '0')); // first seed index (for a re-roll with new seeds)
const methods = arg('--methods', null)?.split(',') ?? Object.keys(SUBJECTS);
const run = argv.includes('--run');
if (!out) { console.log('error: --out needed'); process.exit(2); }
const ledger = existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : { runs: [] };
const spentBefore = ledger.runs.reduce((a, r) => a + r.cost_usd, 0);
const total = methods.length * n * PRICE_USD;
console.log(`${run ? 'RUN' : 'DRY RUN'}: ${methods.length * n} pictures, ${MODEL}, ${total.toFixed(3)} USD, ledger so far ${spentBefore.toFixed(3)}, cap of this job ${cap}`);
if (!run) process.exit(0);
if (!process.env.FAL_KEY) { console.log('error: FAL_KEY missing'); process.exit(2); }
const entry = { date: new Date().toISOString().slice(0, 10), mode: 'hero-redo', cap_usd: cap, calls: 0, failed: 0, cost_usd: 0 };
ledger.runs.push(entry);
const save = () => writeFileSync(LEDGER, JSON.stringify(ledger, null, 2) + '\n');
const manifestFile = path.join(out, 'manifest.json');
mkdirSync(out, { recursive: true });
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : [];
await Promise.all(methods.map(async (m) => {
  mkdirSync(path.join(out, m), { recursive: true });
  for (let i = first; i < first + n; i++) {
    entry.calls += 1; entry.cost_usd = Number((entry.cost_usd + PRICE_USD).toFixed(3)); save();
    const seed = seedOf(m, i);
    const prompt = `${style} ${SUBJECTS[m]}`;
    try {
      const r = await fetch(`https://fal.run/${MODEL}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Key ${process.env.FAL_KEY}` },
        body: JSON.stringify({ prompt, seed, image_size: { width: 1024, height: 768 }, num_inference_steps: 28, num_images: 1, sync_mode: true }) });
      const text = await r.text();
      if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 200)}`);
      const img = JSON.parse(text).images[0];
      const bytes = img.url.startsWith('data:') ? Buffer.from(img.url.split(',')[1], 'base64') : Buffer.from(await (await fetch(img.url)).arrayBuffer());
      const file = path.join(out, m, `cand_s${seed}.${(img.content_type ?? '').includes('png') ? 'png' : 'jpg'}`);
      writeFileSync(file, bytes);
      manifest.push({ method: m, seed, file: path.basename(file), model: MODEL, cost_usd: PRICE_USD });
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
      console.log(`made ${m} seed ${seed}`);
    } catch (e) { entry.failed += 1; save(); console.log(`failed ${m} seed ${seed}: ${String(e.message).split(process.env.FAL_KEY).join('[key hidden]')}`); }
  }
}));
console.log(`counted ${entry.cost_usd.toFixed(3)} USD this run`);
