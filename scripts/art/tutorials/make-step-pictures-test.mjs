// Step picture test (M10-T81). One method, one picture per step, made from the method's hero picture as a
// reference image with an image-edit model, so style and objects stay the same across steps. Nothing ships.
//
//   FAL_KEY=... node scripts/art/tutorials/make-step-pictures-test.mjs --out <dir> [--cap 0.6] [--only step,step] [--seed-add N] [--run]
//
// Without --run it is a dry run. Each call is counted in the ledger BEFORE it is sent (a failed call may be billed);
// a call that would pass --cap (the cap of this test, counted from the ledger rows with mode "step-test") is not made.
// The key is read from FAL_KEY only and never printed or written.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
export const MODEL = 'fal-ai/bytedance/seedream/v4/edit';
export const PRICE_USD = 0.03; // model page, 2026-12-13: "$0.03 per image"
export const METHOD = 'v60';
export const HERO = 'ios/Cupmark/Assets.xcassets/tutorial_v60_pour_slowly.imageset/tutorial_v60_pour_slowly.jpg';
export const LEDGER = path.join(repo, 'art/tutorials/ledger.json');
const BASE_SEED = 81000;

const STYLE_V1 = 'Edit the reference picture into a new picture of the next step of making pour-over coffee. Keep exactly the same flat illustrated style, the same warm cream, caramel and copper palette, the same plain dark espresso brown background, the same gooseneck kettle, the same conical dripper and the same cup or server as in the reference. One object group centred with generous margin. No person, no face, no brand, no logo, no text, no letters, no numbers. Show only this step:';

// Round 2 (after the first look): the first style text named a dark brown background, but the hero has a light amber one, and the
// cup/server changed from step to step. This text keeps the reference background and names the objects of the hero.
const STYLE_V2 = 'Edit the reference picture into a new picture of the next step of making pour-over coffee. Keep exactly the same flat illustrated style, the same light warm amber background colour as the reference, the same round copper tray, the same small gooseneck kettle with a dark brown body, the same small clear glass server with a black handle and the same small conical dripper as in the reference. Keep the objects the same size and the same simple shapes as in the reference. One object group centred with generous margin. No person, no face, no brand, no logo, no text, no letters, no numbers. Show only this step:';
const STYLE = process.argv.includes('--style-v1') ? STYLE_V1 : STYLE_V2;

export const STEPS = {
  heat_water: 'a gooseneck kettle standing on a small round heater with soft steam rising from the spout, nothing else on the table.',
  rinse_filter: 'the conical dripper with a folded paper filter on top of the cup, hot water pouring from the kettle onto the empty filter, a little water in the cup.',
  add_coffee: 'the conical dripper with a paper filter on the cup, a small scoop tipping a mound of ground coffee into the filter, the kettle waiting beside it.',
  bloom: 'the kettle pouring a small amount of water onto the ground coffee in the dripper, the coffee bed puffed up like a little dome with tiny bubbles.',
  pour_slowly: 'the gooseneck kettle pouring a thin stream in small circles onto the coffee in the conical dripper, a spiral arrow above.',
  wait_for_drain: 'the conical dripper over the cup with water dripping through, drops falling into the coffee in the cup, a simple round clock face beside it, the kettle set aside.',
  serve: 'a finished cup of coffee with steam on a small saucer in the middle, the dripper lifted away and set to the side.',
};

const usd = (n) => n.toFixed(3);
const scrub = (t, key = process.env.FAL_KEY) => (key ? String(t).split(key).join('[key hidden]') : String(t));

export async function main(argv) {
  const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  const run = argv.includes('--run');
  const cap = Number(arg('--cap', '0.6'));
  const out = arg('--out', null);
  const seedAdd = Number(arg('--seed-add', '0'));
  const only = arg('--only', null)?.split(',');
  const ids = Object.keys(STEPS).filter((s) => !only || only.includes(s));
  const ledger = existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : { runs: [] };
  const spentBefore = ledger.runs.filter((r) => r.mode === 'step-test').reduce((s, r) => s + r.cost_usd, 0);
  console.log(`${run ? 'RUN' : 'DRY RUN'}: ${ids.length} pictures, ${MODEL}, ${usd(ids.length * PRICE_USD)} USD, test spent so far ${usd(spentBefore)}, cap ${usd(cap)}`);
  if (!run) return 0;
  if (!process.env.FAL_KEY) { console.log('error: FAL_KEY missing'); return 2; }
  if (!out) { console.log('error: --out needed'); return 2; }
  mkdirSync(out, { recursive: true });
  const ref = `data:image/jpeg;base64,${readFileSync(path.join(repo, HERO)).toString('base64')}`;
  const entry = { date: new Date().toISOString().slice(0, 10), mode: 'step-test', cap_usd: cap, calls: 0, failed: 0, cost_usd: 0 };
  ledger.runs.push(entry);
  const save = () => writeFileSync(LEDGER, JSON.stringify(ledger, null, 2) + '\n');
  const manifest = [];
  for (const id of ids) {
    if (spentBefore + entry.cost_usd + PRICE_USD > cap + 1e-9) { console.log(`STOP at cap before ${id}`); break; }
    entry.calls += 1; entry.cost_usd = Number((entry.cost_usd + PRICE_USD).toFixed(3)); save();
    const seed = BASE_SEED + Object.keys(STEPS).indexOf(id) + seedAdd;
    const prompt = `${STYLE} ${STEPS[id]}`;
    const body = { prompt, image_urls: [ref], image_size: { width: 1280, height: 960 }, num_images: 1, seed, sync_mode: true };
    try {
      const r = await fetch(`https://fal.run/${MODEL}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Key ${process.env.FAL_KEY}` }, body: JSON.stringify(body) });
      const text = await r.text();
      if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 300)}`);
      const img = JSON.parse(text).images?.[0];
      if (!img) throw new Error('no image');
      const bytes = img.url.startsWith('data:') ? Buffer.from(img.url.split(',')[1], 'base64') : Buffer.from(await (await fetch(img.url)).arrayBuffer());
      const file = path.join(out, `${METHOD}_${id}_s${seed}.${(img.content_type ?? '').includes('png') ? 'png' : 'jpg'}`);
      writeFileSync(file, bytes);
      manifest.push({ step: id, seed, file, prompt });
      console.log(`made ${id} seed ${seed}`);
    } catch (e) {
      entry.failed += 1; save();
      console.log(`failed ${id}: ${scrub(e.message)}`);
    }
    writeFileSync(path.join(out, `manifest-${Date.now() % 1e6}.json`), JSON.stringify(manifest, null, 2));
  }
  console.log(`counted ${usd(entry.cost_usd)} USD this run`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
