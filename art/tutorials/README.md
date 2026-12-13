# Tutorial pictures

## Final set (2026-12-13, M10-T82)

The owner approved the AI pictures on 2026-12-13. The app ships **one picture for every one of the 97 steps** as HEIC, 960 px on the long edge, quality 60, about 14 KB each, 1,416,382 bytes in total (limit 3 MB). They are the fallback for the tutorials; the owner's own photographs or server pictures may replace them later (ADR 0092 and its addendum). The final set is the first set `<method>/<step>.jpg` (97 files) overridden by `new-steps/<method>/<step>.jpg` (39 files: 35 steps and the new heroes of espresso, aeropress, cezve and siphon), kept outside the repo. `scripts/art/tutorials/build-step-assets.mjs <folder>` converts them with `sips` into `ios/Cupmark/Assets.xcassets/tutorial_<method>_<step>.imageset/`; the hero image set of a method is the image set of its hero step, so the 13 hero names are unchanged. It is idempotent (`step-pictures.v1.json` holds the SHA-256 of each source). The step pictures are made with `fal-ai/bytedance/seedream/v4/edit` (0.03 USD an image, retries counted) from a reference picture; the four new heroes were first drawn with `fal-ai/flux/dev` (21 candidates, 0.025 USD each). Costs, from the manifests of the runs and added to `ledger.json`: first set of 97 steps 3.48 USD, redo of 39 pictures 1.29 USD, new hero candidates 0.525 USD, together with the first hero run 5.62 USD of the 15 USD cap. The licence terms of the picture model for commercial use are **still not checked**: an open owner item (see Rights statement).

**All 13 hero pictures are now the Seedream pictures** (four made again with new flux heroes as reference). The old flux heroes in `heroes/` (JPEGs, manifest, log) are history and not shipped. The text below describes the first hero run of 2026-12-12.

One flat illustrated hero picture per brew method (ADR 0082 as amended by ADR 0092, M10): 13 pictures, one per method. The app shows the hero on the first card of a method's tutorial. The image sets live in the app's asset catalogue, `ios/Cupmark/Assets.xcassets/tutorial_<method>_<step>.imageset/`, named after the hero step (the step is set in `scripts/art/tutorials/heroes.v1.json`); this folder holds the originals, the run log, the rights statement and the cost log. How they are made, with
every prompt and seed: `scripts/art/tutorials/` (the prompts and seeds are in `prompts.v1.json`, the run log of each run is summarised below)
and `scripts/art/README.md`. The AI renders only one placeholder picture per method (`--heroes`, 13 pictures); the owner photographs the steps later with the shot list `docs/design/tutorial-shotlist.md`. The first 13 hero pictures were made on 2026-12-12 (a run of `--heroes`, cost 0.325 USD, no failures) and are in `art/tutorials/heroes/` with the prompts and seeds in `heroes/manifest.json` and the run log in `heroes/log.md`. The app ships them resized to 800 pixels on the long side, JPEG quality 82 (`sips`), 487,725 bytes in total. The owner's look at the sample is still open.

## Rights statement

The pictures are AI-generated for this project with fal.ai models (`fal-ai/flux/dev`, `fal-ai/flux-pro/kontext`, `fal-ai/bytedance/seedream/v4/edit`), then resized and
compressed with Pillow for this folder. The app copy in the asset catalogue is resized and compressed with `sips`, not Pillow. The prompt asks for no person, no brand or logo and no text; the owner looks at every picture before it ships
(M10-T4), and one that shows a person, a brand, a logo or readable text is made again. No third-party work is used as an input image. The
app draws every word of a tutorial; the pictures contain none.

Licence status: as in `art/title-screen/README.md`: the owner stated on 2026-11-29 that the art allows commercial use (D17); the project has
NOT verified the commercial-use terms of the fal.ai service, the FLUX models and the Seedream v4 edit model (open owner item). The same open check applies to these pictures. If the terms do
not allow it, the pictures are replaced.

The key (`FAL_KEY`) is never stored in this repository.

## Cost log

The cap for the whole milestone is set by the owner (ADR 0082 point 6; default 15 USD) and is given to the script as `--cap`. The script appends
every real run to `ledger.json` in this folder and stops at the cap minus what is already there. One row per run below, copied from `log.md`
of the run (`Total counted`). Prices are list prices (flux/dev 0.025 USD, kontext 0.04 USD an image); a failed call is counted.

| Date | Run (sample or all) | Calls | Failed | Counted cost (USD) | Running total (USD) | Cap (USD) | Seeds changed (picture: old to new) | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-12 | heroes (13 pictures, one per method) | 13 | 0 | 0.325 | 0.325 | 1 (run cap; the milestone cap is 15, ADR 0084) | none (first run) | the hero set of M10-T4; the app copy is resized, see Files | |
| 2026-12-13 | steps, first set (97 pictures, seedream v4 edit, retries counted) | 116 | 0 | 3.48 | 3.805 | 15 | n/a | cost from the manifest of the run |
| 2026-12-13 | steps, redo (39 pictures incl. 4 new heroes, seedream v4 edit) | 43 | 0 | 1.29 | 5.095 | 15 | n/a | cost from the manifest |
| 2026-12-13 | new hero candidates (21, flux/dev) | 21 | 0 | 0.525 | 5.62 | 15 | n/a | cost from the manifest |

## Files

Shipped (2026-12-13): the 13 hero image sets, HEIC, 960 px long edge. All 13 hero pictures are now the Seedream pictures (`fal-ai/bytedance/seedream/v4/edit`) of their hero step; four of them (espresso, aeropress, cezve, siphon) were made again with new flux heroes as the reference. `art/tutorials/heroes/` (the flux JPEGs of 2026-12-12, manifest and log) is history and is not shipped.

| Method | Hero step | Image set (asset name) | Shipped file | Shipped bytes |
| --- | --- | --- | --- | ---: |
| fully_automatic | start_brew | `tutorial_fully_automatic_start_brew` | `tutorial_fully_automatic_start_brew.heic` | 9,525 |
| pod_machine | insert_pod | `tutorial_pod_machine_insert_pod` | `tutorial_pod_machine_insert_pod.heic` | 11,629 |
| espresso | pull_shot | `tutorial_espresso_pull_shot` | `tutorial_espresso_pull_shot.heic` | 10,955 |
| moka_pot | watch_flow | `tutorial_moka_pot_watch_flow` | `tutorial_moka_pot_watch_flow.heic` | 8,936 |
| batch_filter | wait_for_brew | `tutorial_batch_filter_wait_for_brew` | `tutorial_batch_filter_wait_for_brew.heic` | 8,838 |
| cold_brew | steep | `tutorial_cold_brew_steep` | `tutorial_cold_brew_steep.heic` | 14,465 |
| v60 | pour_slowly | `tutorial_v60_pour_slowly` | `tutorial_v60_pour_slowly.heic` | 8,674 |
| french_press | press_down | `tutorial_french_press_press_down` | `tutorial_french_press_press_down.heic` | 7,686 |
| aeropress | press_gently | `tutorial_aeropress_press_gently` | `tutorial_aeropress_press_gently.heic` | 7,764 |
| chemex | pour_slowly | `tutorial_chemex_pour_slowly` | `tutorial_chemex_pour_slowly.heic` | 9,959 |
| kalita | pour_in_rounds | `tutorial_kalita_pour_in_rounds` | `tutorial_kalita_pour_in_rounds.heic` | 8,867 |
| cezve | watch_foam | `tutorial_cezve_watch_foam` | `tutorial_cezve_watch_foam.heic` | 10,654 |
| siphon | draw_down | `tutorial_siphon_draw_down` | `tutorial_siphon_draw_down.heic` | 10,109 |
| **Total of the 13 heroes** | | | | **128,061** |
