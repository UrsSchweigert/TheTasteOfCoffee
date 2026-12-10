# Tutorial pictures

One flat illustrated picture per step of the brew tutorials (ADR 0082, M10). The files live in the app's asset catalogue,
`ios/Cupmark/Assets.xcassets/tutorial_<method>_<step>.imageset/`; this folder holds the rights statement and the cost log. How they are made, with
every prompt and seed: `scripts/art/tutorials/` (the prompts and seeds are in `prompts.v1.json`, the run log of each run is summarised below)
and `scripts/art/README.md`. The AI renders only one placeholder picture per method (`--heroes`, 13 pictures); the owner photographs the steps later with the shot list `docs/design/tutorial-shotlist.md`. No pictures have been made yet (M10-T4 waits for the owner's budget cap and look at the sample).

## Rights statement

The pictures are AI-generated for this project with fal.ai models (`fal-ai/flux/dev`, `fal-ai/flux-pro/kontext`), then resized and
compressed with Pillow. The prompt asks for no person, no brand or logo and no text; the owner looks at every picture before it ships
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
| | | | | | | | | |

## Files

Filled in by M10-T4 when the pictures are committed: image set, file, size in pixels, bytes, method and step.
