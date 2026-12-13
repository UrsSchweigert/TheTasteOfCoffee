# Tutorial pictures

One flat illustrated hero picture per brew method (ADR 0082 as amended by ADR 0092, M10): 13 pictures, one per method. The app shows the hero on the first card of a method's tutorial. The image sets live in the app's asset catalogue, `ios/Cupmark/Assets.xcassets/tutorial_<method>_<step>.imageset/`, named after the hero step (the step is set in `scripts/art/tutorials/heroes.v1.json`); this folder holds the originals, the run log, the rights statement and the cost log. How they are made, with
every prompt and seed: `scripts/art/tutorials/` (the prompts and seeds are in `prompts.v1.json`, the run log of each run is summarised below)
and `scripts/art/README.md`. The AI renders only one placeholder picture per method (`--heroes`, 13 pictures); the owner photographs the steps later with the shot list `docs/design/tutorial-shotlist.md`. The first 13 hero pictures were made on 2026-12-12 (a run of `--heroes`, cost 0.325 USD, no failures) and are in `art/tutorials/heroes/` with the prompts and seeds in `heroes/manifest.json` and the run log in `heroes/log.md`. The app ships them resized to 800 pixels on the long side, JPEG quality 82 (`sips`), 487,725 bytes in total. The owner's look at the sample is still open.

## Rights statement

The pictures are AI-generated for this project with fal.ai models (`fal-ai/flux/dev`, `fal-ai/flux-pro/kontext`), then resized and
compressed with Pillow for this folder. The app copy in the asset catalogue is resized and compressed with `sips`, not Pillow. The prompt asks for no person, no brand or logo and no text; the owner looks at every picture before it ships
(M10-T4), and one that shows a person, a brand, a logo or readable text is made again. No third-party work is used as an input image. The
app draws every word of a tutorial; the pictures contain none.

Licence status: as in `art/title-screen/README.md`: the owner stated on 2026-11-29 that the art allows commercial use (D17); the project has
NOT verified the commercial-use terms of the fal.ai service and the FLUX models. The same open check applies to these pictures. If the terms do
not allow it, the pictures are replaced.

The key (`FAL_KEY`) is never stored in this repository.

## Cost log

The cap for the whole milestone is set by the owner (ADR 0082 point 6; default 15 USD) and is given to the script as `--cap`. The script appends
every real run to `ledger.json` in this folder and stops at the cap minus what is already there. One row per run below, copied from `log.md`
of the run (`Total counted`). Prices are list prices (flux/dev 0.025 USD, kontext 0.04 USD an image); a failed call is counted.

| Date | Run (sample or all) | Calls | Failed | Counted cost (USD) | Running total (USD) | Cap (USD) | Seeds changed (picture: old to new) | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-12 | heroes (13 pictures, one per method) | 13 | 0 | 0.325 | 0.325 | 1 (run cap; the milestone cap is 15, ADR 0084) | none (first run) | the hero set of M10-T4; the app copy is resized, see Files | |

## Files

Filled in with the first run (2026-12-12). Original: 1024 x 768 pixels, in `heroes/`. Shipped: 800 x 600 pixels, JPEG, in the image set.

| Method | Hero step | Image set (asset name) | Shipped file | Shipped bytes |
| --- | --- | --- | --- | ---: |
| fully_automatic | start_brew | `tutorial_fully_automatic_start_brew` | `tutorial_fully_automatic_start_brew.jpg` | 38,313 |
| pod_machine | insert_pod | `tutorial_pod_machine_insert_pod` | `tutorial_pod_machine_insert_pod.jpg` | 45,643 |
| espresso | pull_shot | `tutorial_espresso_pull_shot` | `tutorial_espresso_pull_shot.jpg` | 32,611 |
| moka_pot | watch_flow | `tutorial_moka_pot_watch_flow` | `tutorial_moka_pot_watch_flow.jpg` | 36,741 |
| batch_filter | wait_for_brew | `tutorial_batch_filter_wait_for_brew` | `tutorial_batch_filter_wait_for_brew.jpg` | 37,293 |
| cold_brew | steep | `tutorial_cold_brew_steep` | `tutorial_cold_brew_steep.jpg` | 52,517 |
| v60 | pour_slowly | `tutorial_v60_pour_slowly` | `tutorial_v60_pour_slowly.jpg` | 34,115 |
| french_press | press_down | `tutorial_french_press_press_down` | `tutorial_french_press_press_down.jpg` | 33,507 |
| aeropress | press_gently | `tutorial_aeropress_press_gently` | `tutorial_aeropress_press_gently.jpg` | 33,315 |
| chemex | pour_slowly | `tutorial_chemex_pour_slowly` | `tutorial_chemex_pour_slowly.jpg` | 37,974 |
| kalita | pour_in_rounds | `tutorial_kalita_pour_in_rounds` | `tutorial_kalita_pour_in_rounds.jpg` | 35,882 |
| cezve | watch_foam | `tutorial_cezve_watch_foam` | `tutorial_cezve_watch_foam.jpg` | 32,316 |
| siphon | draw_down | `tutorial_siphon_draw_down` | `tutorial_siphon_draw_down.jpg` | 37,498 |
| **Total** | | | | **487,725** |

## Step picture test (M10-T81)

A small test, made on 2026-12-13, whether AI step pictures made from a reference picture are good enough. Nothing ships; the images stay out of the repo.

- Method: V60 (7 steps). Reference image: its hero picture `tutorial_v60_pour_slowly.jpg` (sent as a data URI).
- Endpoint: `fal-ai/bytedance/seedream/v4/edit`. Price on the model page: 0.03 USD per image. Input: `prompt`, `image_urls` (list, up to 10), `image_size` (object, at least 921,600 pixels in total; we used 1280 x 960), `seed`, `num_images`, `sync_mode`.
- Tool: `scripts/art/tutorials/make-step-pictures-test.mjs` (dry run by default; `--run --out <dir>`; `--only`, `--seed-add`, `--style-v1`). The key comes from `FAL_KEY` only. Every call is counted in `ledger.json` (mode `step-test`) before it is sent.
- Prompt: a fixed style text plus one sentence per step (the sentences are in the script, `STEPS`). Round 1 style (`--style-v1`) named a dark brown background and "same kettle, dripper, cup"; round 2 (default) says "same light warm amber background as the reference" and names the hero's objects (copper tray, dark brown gooseneck kettle, clear glass server with black handle, small conical dripper).
- Seeds: round 1, 81000 to 81006 (heat_water to serve); round 2, 81100 to 81106 (same order, pour_slowly 81104).
- Cost: round 1, 7 pictures 0.21 USD; round 2, 7 pictures 0.21 USD (all steps again after the style fix; heat_water to serve and pour_slowly were run in two calls, 6 + 1). Total 0.42 USD for 14 pictures, no failed call, under the 0.60 USD cap.

Verdict (honest). Round 1 was weak: the model followed the prompt's dark background instead of the reference's light amber, and the cup, server and kettle changed from step to step. Round 2 is much better: all seven keep the flat style, the amber background, the copper tray, the brown gooseneck kettle and the glass server. Every step shows its action (kettle on heater with steam, filter rinse, scoop of grounds, blooming mound, spiral pour, dripping with a clock, finished cup). Weak points: the scale and the camera jump between steps (step 1 and 3 are large with a wide tray, the rest are small); the dripper and the server are sometimes merged or swapped in shape (step 3 shows a cone that looks like a server, step 6 has an extra small beaker); the kettle design drifts a little (lid, spout length); step 2 shows a stray extra paper cone; in the pour step the arrow is not a spiral. No person, text or brand appeared and no call failed. It is usable as a placeholder look, not as precise instructions; about one picture in three would need a repeat or a hand-picked seed. The contact sheet is in the lead's scratchpad.

For all 84 pictures (13 methods) the estimate is 84 x 0.03 = 2.52 USD for one pass, about 4 to 5 USD with one repeat for a third of them, in the 15 USD milestone cap. Better results would need per-method hero references, a step prompt that fixes size and camera ("same size, same camera distance as the reference"), and the previous good step as a second reference image (`image_urls` takes several).

## Step pictures for all 13 methods (M10-T81, full run)

Made on 2026-12-13 after the owner said "go" on the V60 test. The pictures are NOT in the repo and not in the app: they live outside it in `/Users/ursschweigert/Developer/tutorial-step-pictures-ai/<method_id>/<step_id>.jpg` (JPEG, long edge 1280, 97 files), with `manifest.json` (method, step, seed, endpoint, prompt hash, cost, attempts) and contact sheets in `sheets/` (one PNG per method, hero first, then numbered steps with the English text, and `overview.png`). They stay there until the owner decides how they ship (app assets or server).

- Endpoint: `fal-ai/bytedance/seedream/v4/edit`, 0.03 USD per image (checked with the fal pricing API on 2026-12-13). Tools: `scripts/art/tutorials/make-step-pictures.mjs` (dry run by default; `--run --work <dir>`, `--methods`, `--only method/step,...`, `--round N` for a re-roll seed, `--hero-only`, `--finalize <dir>`) and `sheet-step-pictures.py`. Every call is counted in `ledger.json` (mode `step-all`) before it is sent. The key comes from `FAL_KEY` only.
- Approach: reference image 1 is the method's hero picture; image 2 is the previous step picture of the same method (not for the step right after the hero step). The hero step keeps the hero picture itself (13 of the 97 pictures, no cost); 84 pictures are generated. The prompt names the objects and the background of that method's hero (`OBJECTS` in the script), says same style, background colour, size and camera distance, no person/hand/face/text/brand/logo, and adds the step sentence from `prompts.v1.json`; steps with a safety line add a sentence that keeps the hot part clear. A few steps got an extra sentence after the first look (`NOTES`).
- Seeds: 90000 + 1000 x method index + 10 x step index + round (round 0 first pass, 1 and 2 re-rolls). Per picture seed in `manifest.json`.
- Cost: first pass 84 pictures 2.52 USD; re-roll round 1 26 pictures 0.78 USD; round 2 6 pictures 0.18 USD. Total 3.48 USD (116 calls, no failure), cap 8.00 USD. The V60 test (0.42 USD) is counted separately.
- Verdict (honest): clearly better than the V60 test. Style, background and objects hold across a method in almost all steps, scale and camera are mostly steady, safety steps show their heat or flame. About one in four needed a repeat; skin-coloured hands crept in whenever a jug pours (the "no hand" text is often ignored). Per method: good: batch_filter, cold_brew, french_press, kalita, pod_machine, fully_automatic (except step 1); usable: v60, moka_pot, cezve, chemex, siphon, aeropress; weak: espresso (the hero itself looks like a moka pot, so the steps show a moka-style portafilter).
- Weak steps still in the set: fully_automatic/fill_water (a hand holds the jug after 2 re-rolls); siphon/set_upper (upper chamber missing); siphon/fill_lower (kettle and cloth cluttered); aeropress/clean_up (odd tap and stacked parts); espresso/pull_shot and espresso/clean_up (moka-like portafilter, hero reused); espresso/level_and_tamp, flush_group, lock_in (small skin-coloured hand shape under the handle); chemex steps 2 to 4 and 6 (kettle floats tilted as in the hero); cold_brew/add_water (a hand tip at the corner); v60/serve (server and dripper unclear); kalita/serve (no pouring shown). The hero pictures themselves are weak for espresso, aeropress, cezve and siphon (they look like another method).

## Redo of the weak pictures

Made on 2026-12-13 after the owner said "bilder nochmal machen" on seeing the overview. Nothing here is in the app: files are outside the repo in `/Users/ursschweigert/Developer/tutorial-step-pictures-ai/` (`new-heroes/<method>/` with candidates and `pick.jpg`, `new-heroes/contact-sheet.png`, `new-steps/<method>/<step>.jpg`, `manifest-new.json`, `sheets-new/<method>.png`, `overview-new.png`). The earlier set is kept. The owner must approve the new heroes before they replace the old ones (no file in `ios/` was touched).

- Tools: `scripts/art/tutorials/make-new-heroes.mjs` (flux/dev 0.025 USD, same style text as the first heroes, new object descriptions, ledger mode `hero-redo`), `make-step-pictures.mjs --redo --hero-dir <new-heroes dir>` (Seedream edit 0.03 USD, ledger mode `step-redo`, `NEW_OBJECTS`, a stronger no-hand sentence `NO_HANDS`, new `NOTES`; the model has no negative-prompt field, checked in the fal schema), `sheet-redo-pictures.py` (old over new).
- New heroes (3 candidates each; picks): espresso seed 16000 (machine, portafilter, cup under it); aeropress seed 16016 (clear cylinder with plunger on a mug; the first two prompt rounds, 16010 to 16015, gave a V60-like cone, so the prompt was changed to "big syringe" wording and sheet shows the last three); cezve seed 16021 (long-handled copper ibrik, tiny cup); siphon seed 16035 (two glass globes, tube, burner flame; first round 16030 to 16032 looked like a chemex). Earlier rounds are in `new-heroes/_round1`, `_round2`.
- Steps made with the new hero as reference 1 and the previous new step as reference 2: all 26 steps of espresso, aeropress, cezve, siphon (seeds 92000.. espresso, 98000.. aeropress, 101000.. cezve, 102000.. siphon, plus round number). With the current hero: fully_automatic/fill_water, chemex heat_water, fold_filter, rinse_filter, add_coffee, bloom, cold_brew/add_water, v60/serve, kalita/serve (9). The chemex hero step (pour_slowly, the tilted kettle) is the hero itself and was not remade.
- Re-rolls: round 1 (seeds +1, hero only): fully_automatic/fill_water, v60/serve, chemex rinse_filter and bloom, siphon/fill_lower, aeropress/clean_up; round 2 (seeds +2): siphon/fill_lower, aeropress/clean_up.
- Cost (ledger, this job): heroes 21 calls 0.525 USD; steps 35 + 6 + 2 = 43 calls 1.29 USD; total 1.815 USD, 64 calls, no failure, cap 3.00 USD.
- Verdict: espresso good (right machine and portafilter, steady scale, clean_up shows a knock box and basket); cezve good (one pot, cup and table stay the same, flame and foam steps read well); siphon good to usable (right device now, steps keep it; some steps show a cloth or odd extra pipe); aeropress usable (right device, but the plunger tube shrinks in some steps); chemex improved (kettle now stands beside the carafe in add_coffee, rinse_filter, bloom); fully_automatic/fill_water, v60/serve, kalita/serve (pours into a cup) and cold_brew/add_water (jug stands, no hand) fixed.
- Remaining weak: aeropress/clean_up (a tap appeared in all three tries); siphon/fill_lower (cloth on the bulb; two earlier tries showed a hand, the third has none); chemex/pour_slowly (hero itself, tilted kettle); siphon heat_up and seal_upper show a stray extra tube; v60/serve cup is small. No skin-coloured hand is left in the kept pictures.
