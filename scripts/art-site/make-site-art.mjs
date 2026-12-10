// Art for the companion site (site/), generated with fal flux schnell.
//
//   node scripts/art-site/make-site-art.mjs                    dry run (default): prints the calls and the worst-case cost
//   node scripts/art-site/make-site-art.mjs --run --out <dir>  real calls into an EMPTY work directory, then finish with Pillow:
//   python3 scripts/art-site/finish.py <dir> site/assets/art   (resize, webp, under 200 KB)
//
// Flags: --reroll <name> uses the second seed of that picture (at most one re-roll each, inside the cap).
// The key is read by scripts/art/fal.mjs from FAL_KEY (or an outbound proxy adds it); it is never printed or written.
// Money: hard cap 1.00 USD for the whole job. A ledger line is written BEFORE each call, using the worst-case
// price, so a crash can never hide a spend. The run stops when the ledger plus the next call passes the cap.
// No text, no logos, no people, no packaging with writing in any picture.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAL = path.resolve(here, '../art/fal.mjs');
export const MODEL = 'fal-ai/flux/schnell';
export const CAP_USD = 1.0;
// fal lists flux schnell at about 0.003 USD per megapixel (a 1024x576 picture is about 0.6 MP). The repo's art docs do not
// list this model, so the ledger uses a deliberately high 0.02 USD per call (several times the list price).
export const PRICE_PER_CALL_USD = 0.02;
const NEG = 'No text, no letters, no logo, no brand mark, no people, no faces, no hands, no packaging with writing.';
export const PICTURES = [
  { name: 'crema', size: [1024, 576], seeds: [3101, 3102], prompt: 'Macro photograph of dark espresso crema, hazelnut brown foam with fine tiger-striped swirls, glossy, warm side light, shallow depth of field, filling the whole frame.' },
  { name: 'beans', size: [1024, 576], seeds: [3201, 3202], prompt: 'Roasted coffee beans scattered on dark walnut wood, warm low light, shallow depth of field, rich brown tones, top-down view.' },
  { name: 'wood', size: [1024, 576], seeds: [3301, 3302], prompt: 'A warm caramel wooden shelf board seen from the front, visible grain, soft highlight on the edge, plain dark brown wall behind it, calm and empty.' },
  { name: 'steam', size: [1024, 576], seeds: [3401, 3402], prompt: 'A plain white ceramic cup of black coffee with soft steam rising, dark brown background, warm side light, minimal, no writing on the cup.' },
  { name: 'gear', size: [1024, 576], seeds: [3501, 3502], prompt: 'Flat lay of coffee gear on white marble: a hand grinder, a gooseneck kettle and a pour-over dripper, soft daylight, minimal, no labels.' },
  { name: 'pourover', size: [1024, 576], seeds: [3601, 3602], prompt: 'A pour-over coffee dripper on a glass server, thin stream of water, soft morning window light, warm kitchen, blurred background, no people.' },
];

export function args(argv) {
  const o = { run: false, out: null, reroll: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--run') o.run = true;
    else if (argv[i] === '--out') o.out = argv[++i];
    else if (argv[i] === '--reroll') o.reroll.push(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (o.run && !o.out) throw new Error('--run needs --out <empty dir>');
  return o;
}

export function plan(o) {
  return PICTURES.map((p) => ({ ...p, seed: o.reroll.includes(p.name) ? p.seeds[1] : p.seeds[0], full: `${p.prompt} ${NEG}` }));
}

export function spent(ledger) {
  if (!existsSync(ledger)) return 0;
  return readFileSync(ledger, 'utf8').split('\n').filter(Boolean).reduce((s, l) => s + (JSON.parse(l).usd || 0), 0);
}

function main() {
  const o = args(process.argv.slice(2));
  const calls = plan(o);
  const worst = calls.length * PRICE_PER_CALL_USD;
  console.log(`model ${MODEL}, ${calls.length} calls, worst case ${worst.toFixed(2)} USD (ledger price ${PRICE_PER_CALL_USD} per call), cap ${CAP_USD.toFixed(2)} USD`);
  for (const c of calls) console.log(`- ${c.name} ${c.size.join('x')} seed ${c.seed}: ${c.full}`);
  if (!o.run) {
    console.log('dry run: nothing was called. Add --run --out <dir> to make the pictures.');
    return;
  }
  mkdirSync(o.out, { recursive: true });
  if (readdirSync(o.out).some((f) => !f.startsWith('.') && f !== 'ledger.jsonl')) throw new Error('--out must be empty (or hold only the ledger of this job)');
  const ledger = path.join(o.out, 'ledger.jsonl');
  for (const c of calls) {
    if (spent(ledger) + PRICE_PER_CALL_USD > CAP_USD) {
      console.log(`cap reached before ${c.name}; stopping`);
      break;
    }
    appendFileSync(ledger, JSON.stringify({ name: c.name, seed: c.seed, model: MODEL, usd: PRICE_PER_CALL_USD }) + '\n'); // before the call
    const work = mkdtempSync(path.join(tmpdir(), 'site-art-'));
    try {
      const req = path.join(work, 'req.json');
      writeFileSync(req, JSON.stringify({ prompt: c.full, seed: c.seed, image_size: { width: c.size[0], height: c.size[1] }, num_inference_steps: 4, num_images: 1 }));
      const r = spawnSync(process.execPath, [FAL, MODEL, req, path.join(o.out, c.name)], { env: { ...process.env, NODE_USE_ENV_PROXY: '1' }, encoding: 'utf8', timeout: 180000 });
      const key = process.env.FAL_KEY;
      const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
      console.log(`${c.name}: ${r.status === 0 ? 'ok' : 'FAILED ' + (key ? out.split(key).join('[hidden]') : out).slice(0, 300)}`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  console.log(`spent (ledger, worst case): ${spent(ledger).toFixed(2)} USD`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
