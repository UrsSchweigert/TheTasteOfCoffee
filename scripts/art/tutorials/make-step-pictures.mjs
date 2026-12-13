// Step pictures for all 13 brew methods (M10-T81, full run). Each method's hero picture is the style reference (image 1); the previous
// picture of the same method is image 2. The hero step itself keeps the hero picture. Nothing is committed except this script, the README
// and the ledger; the pictures live outside the repo (see README, "Step picture test (M10-T81)").
//
//   FAL_KEY=... node scripts/art/tutorials/make-step-pictures.mjs --work <dir> [--methods a,b] [--only method/step,...] [--round N] [--cap 8] [--run]
//   node scripts/art/tutorials/make-step-pictures.mjs --work <dir> --finalize <final dir>
//
// Without --run it is a dry run. Each call is counted in ledger.json (mode "step-all") BEFORE it is sent; a call that would pass --cap is not made.
// --round N changes the seed (re-roll). The key is read from FAL_KEY only and never printed or written.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
export const MODEL = 'fal-ai/bytedance/seedream/v4/edit';
export const PRICE_USD = 0.03; // fal pricing API and model page, 2026-12-13: 0.03 USD per image
export const LEDGER = path.join(repo, 'art/tutorials/ledger.json');
let MODE = 'step-all'; // --redo: 'step-redo' (redo of the weak pictures, 2026-12-13)
const REDO_MODES = ['hero-redo', 'step-redo'];

const tutorials = JSON.parse(readFileSync(path.join(repo, 'contracts/reference/tutorials.v1.json'), 'utf8')).tutorials;
const prompts = JSON.parse(readFileSync(path.join(here, 'prompts.v1.json'), 'utf8')).pictures;
const heroes = JSON.parse(readFileSync(path.join(here, 'heroes.v1.json'), 'utf8')).heroes;
export const METHODS = Object.keys(tutorials);

// What the hero picture of each method shows (read from the hero pictures, 2026-12-13), so the prompt can name the objects and the colours.
export const OBJECTS = {
  fully_automatic: 'a rounded cream bean-to-cup coffee machine with a small round orange button and a small cream cup, on a dark brown background',
  pod_machine: 'a cream arched capsule coffee machine with a dark brown opening and an orange cup, on a pale cream background',
  espresso: 'a grey metal portafilter with a black handle and a white cup on a white saucer, on a medium brown background',
  moka_pot: 'a cream white stovetop moka pot with a black handle and rising steam, on an amber orange background',
  batch_filter: 'a cream and peach drip coffee machine with a glass jug of dark coffee, on a dark brown background',
  cold_brew: 'a cream small refrigerator, a glass jar, an orange alarm clock and a crescent moon on a wooden shelf, on a muted brown background',
  v60: 'a small conical dripper on a small clear glass server with a black handle, a small dark brown gooseneck kettle and a round copper tray, on a light warm amber background',
  french_press: 'a glass french press with a red-brown metal frame, a black handle and a black knob, on an orange background',
  aeropress: 'a cream cone-shaped funnel and filter holder above a white cup on a white saucer, on a caramel brown background',
  chemex: 'a small hourglass glass chemex carafe with a paper filter, a yellow gooseneck kettle with a navy handle and a small round tray, on an orange background',
  kalita: 'a cream kettle with an orange lid and a black handle, an orange flat-bottom dripper on a small glass server, on a dark brown background',
  cezve: 'a copper hourglass-shaped cezve with a dome of foam, on a dark brown background with a lighter brown table',
  siphon: 'a glass siphon coffee maker with a brown handle and a brown ring, steam, a big round amber circle behind it, on a caramel brown background',
};
const NAMES = {
  fully_automatic: 'coffee with a bean-to-cup machine', pod_machine: 'coffee with a capsule machine', espresso: 'espresso', moka_pot: 'coffee with a moka pot',
  batch_filter: 'coffee with a drip coffee machine', cold_brew: 'cold brew coffee', v60: 'pour-over coffee with a V60', french_press: 'coffee with a french press',
  aeropress: 'coffee with an aeropress', chemex: 'pour-over coffee with a chemex', kalita: 'pour-over coffee with a Kalita wave', cezve: 'Turkish coffee with a cezve',
  siphon: 'coffee with a siphon',
};

// Extra sentences added to a step after the first look at the first pass found a fault (the hero's look bled into the step, a hand or a flame appeared).
// Redo (2026-12-13): the four methods whose first hero showed another method get a new hero (--hero-dir <dir>, one <method>/pick.jpg each).
export const NEW_OBJECTS = {
  espresso: 'a cream espresso machine with a grey group head, a portafilter with a black handle locked into it and a white espresso cup on a saucer under it, on a brown background',
  aeropress: 'an aeropress: a tall slim clear plastic cylinder with a flange on top and a black plunger, standing on a cream mug on a saucer, with dark coffee inside, on a caramel brown background',
  cezve: 'a small orange-copper cezve (ibrik) with a wide round bottom, a narrow neck and one long wooden handle, standing on a small dark round stand, with a tiny white cup beside it, on a brown background with a lighter brown table',
  siphon: 'a glass siphon: a round glass lower flask on a black stand with a small flame under it and a glass upper bowl with a handle joined to it by a straight tube, with rising steam, on a brown background',
};
// Skin-coloured hands kept appearing; the model has no negative prompt (checked in the fal schema 2026-12-13), so the text says it twice.
export const NO_HANDS = ' ABSOLUTELY NO human body parts anywhere: no hand, no finger, no arm, no skin-coloured shape, no thumb; nothing is held by anyone, every object stands on a surface or floats by itself.';

export const NOTES = {
  'pod_machine/fill_water': 'No arm and no hand anywhere: the water jug floats by itself, tilted, pouring into the open tank on top of the machine.',
  'cezve/add_water': 'The cezve has no foam yet and no flame. Just a cezve with water in it.',
  'cezve/add_coffee': 'The cezve has no foam yet and no flame. Just coffee powder on the water.',
  'cezve/stir': 'The cezve has no foam yet and no flame.',
  'cezve/heat_gently': 'Only a small flame; a calm surface, not a big foam dome yet.',
  'moka_pot/screw_together': 'No flame and no fire anywhere; the pot stands on a dry folded cloth on a table.',
  'moka_pot/add_funnel': 'Same camera distance as the reference: show the whole pot small in the middle, not a close-up.',
  'moka_pot/level_grounds': 'Same camera distance as the reference: show the whole pot small in the middle, not a close-up. No arm, no hand, no finger anywhere; a flat tool and a small brush float over the coffee by themselves.',
  'espresso/clean_up': 'It is an espresso portafilter with a black handle on a knock box, not a moka pot, and no flame or fire.',
  'fully_automatic/fill_water': 'The water jug stands upright on top of the open water tank lid, tipped only slightly, with a clear stream of water falling into the tank. Nobody holds it.',
  'chemex/heat_water': 'The gooseneck kettle stands upright and level on the small round tray beside the carafe, steam from its spout. It is not tilted and not pouring.',
  'chemex/fold_filter': 'The kettle stands upright and level on the tray at the side. The paper filter is folded into a cone above the carafe.',
  'chemex/rinse_filter': 'The gooseneck kettle stands upright on the tray right beside the carafe, its spout reaching over the top of the filter, a thin stream of water falling straight down into the filter. No thin lines.',
  'chemex/add_coffee': 'The kettle stands upright and level on the tray at the side, not pouring. A scoop of coffee grounds goes into the filter in the carafe.',
  'chemex/bloom': 'The gooseneck kettle stands upright on the tray right beside the carafe, its spout reaching over the top of the filter, a thin stream of water falling straight down onto the coffee. The kettle is level, not tilted.',
  'chemex/pour_slowly': 'The kettle pours a thin stream of water straight down into the filter in the carafe, its spout just above the filter, its body upright above the tray.',
  'cold_brew/add_water': 'The glass jug of water stands upright on the shelf next to the jar, and a clear stream of water falls from its spout into the open jar. Nobody holds it.',
  'v60/serve': 'The glass server tilts over a small white cup standing on the copper tray, a thin stream of coffee falling into the cup. The dripper is gone from the scene. Same camera distance as the reference, the objects centred and not tiny.',
  'kalita/serve': 'The glass server is tilted a little over a small white cup with a thin stream of coffee falling into the cup. The flat-bottom dripper stands aside.',
  'chemex/serve': 'No hand: the carafe stands on the tray with a wooden collar around its neck, the filter lifted out above it.',
  'kalita/heat_water': 'Only a kettle with steam on a small burner and one small thermometer; the kettle is upright and not pouring.',
  'kalita/serve': 'The server is tilted pouring coffee into a cup, and the dripper stands aside.',
  'siphon/fill_lower': 'No hand and no arm and no handle held: the kettle stands on the table at the right side of the siphon, upright and closed, with steam; it does not pour. The lower bulb is being filled; show water in it and the upper chamber not yet on. It is a siphon: a round glass lower bulb on a small stand with an upper glass chamber above it; the kettle pours hot water in.',
  'siphon/set_upper': 'It is a siphon: a round glass lower bulb on a small stand with water in it; the upper glass chamber with its filter hangs just above it, tilted slightly, being set on top.',
  'siphon/serve': 'The upper glass chamber is lifted off and stands aside; a cup stands next to the round glass lower bulb on its stand, with coffee being poured from the bulb into the cup. No cloth on top.',
  'aeropress/clean_up': 'Same camera distance as the reference: the mug with the chamber and the plunger stands next to a small plain cream bin, and the used coffee puck sits in the bin. There is no tap, no faucet, no pipe, no water and no stove anywhere.',
  'v60/heat_water': 'Same camera distance as the reference: the kettle is small in the middle, on a small heater on the copper tray, no big kitchen stove.',
  'v60/serve': 'Same camera distance as the reference: the objects are small in the middle.',
};
let HERO_DIR = null; // --hero-dir: a new hero for a method (pick.jpg) replaces the app hero
const newHero = (m) => (HERO_DIR && existsSync(path.join(HERO_DIR, m, 'pick.jpg')) ? path.join(HERO_DIR, m, 'pick.jpg') : null);
const objectsOf = (m) => (newHero(m) && NEW_OBJECTS[m]) || OBJECTS[m];
const heroFile = (m) => newHero(m) ?? path.join(repo, `ios/Cupmark/Assets.xcassets/tutorial_${m}_${heroes[m]}.imageset/tutorial_${m}_${heroes[m]}.jpg`);
export const stepText = (m, s) => prompts[`tutorial_${m}_${s}`].prompt;

export function buildPrompt(m, step, hasPrev) {
  const refs = hasPrev
    ? 'The first reference picture sets the style, colours and objects; the second reference picture is the previous step and shows the same objects.'
    : 'The reference picture sets the style, colours and objects.';
  const same = ' Keep the background colour exactly the same as the reference.';
  const safety = step.safety ? ' This step is about a hot or dangerous part: show it clearly, with steam, flame or hot water well visible and kept clear of everything else.' : '';
  return `${refs} Draw one new picture of one step of making ${NAMES[m]}. Same illustration style, same background colour, same palette and same size and camera distance as the reference.${same} The objects keep their look from the reference: ${objectsOf(m)}. One object group centred with generous margin. No person, no hands, no face, no brand, no logo, no text, no letters, no numbers.${NO_HANDS}${safety} ${NOTES[`${m}/${step.id}`] ? NOTES[`${m}/${step.id}`] + ' ' : ''}Show only this step: ${stepText(m, step.id)}`;
}

const usd = (n) => n.toFixed(3);
const hash = (t) => createHash('sha256').update(t).digest('hex').slice(0, 12);
const scrub = (t, key = process.env.FAL_KEY) => (key ? String(t).split(key).join('[key hidden]') : String(t));
const dataUri = (f) => `data:image/jpeg;base64,${readFileSync(f).toString('base64')}`;
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });

function loadState(work) { const f = path.join(work, 'state.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}; }
function saveState(work, st) { writeFileSync(path.join(work, 'state.json'), JSON.stringify(st, null, 2) + '\n'); }

async function finalize(work, outDir, redo = false) {
  const st = loadState(work);
  const manifest = [];
  for (const m of METHODS) {
    mkdirSync(path.join(outDir, m), { recursive: true });
    for (const s of tutorials[m]) {
      const e = st[m]?.[s.id];
      if (!e || (redo && e.seed === null && !newHero(m))) continue; // redo: only new pictures, and the new heroes
      const dst = path.join(outDir, m, `${s.id}.jpg`);
      sh('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '78', '-Z', '1280', e.file, '--out', dst]);
      manifest.push({ method: m, step: s.id, seed: e.seed, endpoint: e.seed === null ? (newHero(m) ? 'new hero picture (flux/dev, redo)' : 'hero picture (flux, M10-T4)') : MODEL, prompt_hash: e.prompt_hash, cost_usd: Number(e.cost_usd.toFixed(3)), attempts: e.attempts });
    }
  }
  writeFileSync(redo ? path.join(outDir, '..', 'manifest-new.json') : path.join(outDir, 'manifest.json'), JSON.stringify({ model: MODEL, price_per_image_usd: PRICE_USD, pictures: manifest }, null, 2) + '\n');
  console.log(`finalized ${manifest.length} pictures to ${outDir}`);
}

export async function main(argv) {
  const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  const run = argv.includes('--run');
  const redo = argv.includes('--redo');
  if (redo) MODE = 'step-redo';
  HERO_DIR = arg('--hero-dir', null);
  const cap = Number(arg('--cap', redo ? '3' : '8'));
  const work = arg('--work', null);
  const round = Number(arg('--round', '0'));
  const methods = (arg('--methods', null)?.split(',')) ?? METHODS;
  const only = arg('--only', null)?.split(',');
  const heroOnly = argv.includes('--hero-only'); // for a re-roll: use only the hero as reference, no previous step (stops a drift of the background)
  if (!work) { console.log('error: --work needed'); return 2; }
  mkdirSync(work, { recursive: true });
  if (arg('--finalize', null)) { await finalize(work, arg('--finalize'), redo); return 0; }

  const jobs = []; // [method, step]
  for (const m of methods) for (const s of tutorials[m]) if (s.id !== heroes[m] && (!only || only.includes(`${m}/${s.id}`))) jobs.push([m, s]);
  const ledger = existsSync(LEDGER) ? JSON.parse(readFileSync(LEDGER, 'utf8')) : { runs: [] };
  const spentBefore = ledger.runs.filter((r) => (redo ? REDO_MODES.includes(r.mode) : r.mode === MODE)).reduce((a, r) => a + r.cost_usd, 0);
  console.log(`${run ? 'RUN' : 'DRY RUN'}: ${jobs.length} pictures, round ${round}, ${MODEL}, ${usd(jobs.length * PRICE_USD)} USD, spent so far ${usd(spentBefore)}, cap ${usd(cap)}`);
  if (!run) return 0;
  if (!process.env.FAL_KEY) { console.log('error: FAL_KEY missing'); return 2; }

  const st = loadState(work);
  // the hero step keeps the hero picture, at no cost
  for (const m of METHODS) {
    st[m] ??= {};
    if (!st[m][heroes[m]]) st[m][heroes[m]] = { file: heroFile(m), seed: null, prompt_hash: null, cost_usd: 0, attempts: 0 };
  }
  const entry = { date: new Date().toISOString().slice(0, 10), mode: MODE, cap_usd: cap, calls: 0, failed: 0, cost_usd: 0 };
  ledger.runs.push(entry);
  const saveLedger = () => writeFileSync(LEDGER, JSON.stringify(ledger, null, 2) + '\n');
  let stopped = false;

  const doMethod = async (m) => {
    const steps = tutorials[m];
    const ref = dataUri(heroFile(m));
    for (const [idx, s] of steps.entries()) {
      if (stopped) return;
      if (!jobs.some(([jm, js]) => jm === m && js.id === s.id)) continue;
      if (spentBefore + entry.cost_usd + PRICE_USD > cap + 1e-9) { console.log(`STOP at cap before ${m}/${s.id}`); stopped = true; return; }
      entry.calls += 1; entry.cost_usd = Number((entry.cost_usd + PRICE_USD).toFixed(3)); saveLedger();
      const prevId = steps[idx - 1]?.id;
      const prevFile = prevId ? st[m][prevId]?.file : null;
      const images = !heroOnly && prevFile && prevId !== heroes[m] ? [ref, dataUri(prevFile)] : [ref];
      const seed = 90000 + METHODS.indexOf(m) * 1000 + idx * 10 + round;
      const prompt = buildPrompt(m, s, images.length > 1);
      const body = { prompt, image_urls: images, image_size: { width: 1280, height: 960 }, num_images: 1, seed, sync_mode: true };
      try {
        const r = await fetch(`https://fal.run/${MODEL}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Key ${process.env.FAL_KEY}` }, body: JSON.stringify(body) });
        const text = await r.text();
        if (!r.ok) throw new Error(`${r.status} ${text.slice(0, 300)}`);
        const img = JSON.parse(text).images?.[0];
        if (!img) throw new Error('no image');
        const bytes = img.url.startsWith('data:') ? Buffer.from(img.url.split(',')[1], 'base64') : Buffer.from(await (await fetch(img.url)).arrayBuffer());
        mkdirSync(path.join(work, m), { recursive: true });
        const ext = (img.content_type ?? '').includes('png') ? 'png' : 'jpg';
        const file = path.join(work, m, `${s.id}_s${seed}.${ext}`);
        writeFileSync(file, bytes);
        const old = st[m][s.id];
        st[m][s.id] = { file, seed, prompt_hash: hash(prompt), cost_usd: (old?.cost_usd ?? 0) + PRICE_USD, attempts: (old?.attempts ?? 0) + 1 };
        saveState(work, st);
        console.log(`made ${m}/${s.id} seed ${seed}`);
      } catch (e) {
        entry.failed += 1; saveLedger();
        const old = st[m][s.id];
        if (old) { old.cost_usd += PRICE_USD; saveState(work, st); }
        console.log(`failed ${m}/${s.id}: ${scrub(e.message)}`);
      }
    }
  };
  // methods run side by side (steps of one method run in order, because step N is a reference of step N+1)
  const queue = [...methods];
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await doMethod(queue.shift()); }));
  saveState(work, st);
  console.log(`counted ${usd(entry.cost_usd)} USD this run, ${usd(spentBefore + entry.cost_usd)} USD in total`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
