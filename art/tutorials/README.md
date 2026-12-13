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
