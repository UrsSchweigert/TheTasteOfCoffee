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
