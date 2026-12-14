# Site art

Pictures of the companion site in `site/`. Rights statement, in the wording of `art/title-screen/README.md`:

All images are AI-generated for this project, then finished with Pillow. No real person is depicted, no third-party logo or
brand appears. `marble.webp` contains no text; `shelf-bags.webp` shows the made-up bags of `scripts/marketing/bags/`, whose
printed words are those bags' made-up names, the same as in the app screenshots.
They are ours to use as far as the terms of the model provider (fal.ai) allow. Keep this README with the images if they are reused.

## What is in this folder today

| File | What | Made from |
| --- | --- | --- |
| `marble.webp` | dark marble with caramel veins, 860x560, hero and call-to-action background | a crop of `ios/Cupmark/Assets.xcassets/TitleMarble.imageset` (our own title-screen art, M2-T58) |
| `shelf-bags.webp` | three made-up bags with printed fronts (Hollowpine Roasters "Sunrise Ridge", Kestrelfield Coffee "Night Orchard", Velmora Roastery "Copper Bloom") on a wooden shelf, 860x520 | `TitleMarble`, `TitleShelfBack`, `TitleShelfFront`, `TitleBagShadow`, `TitleBagCream` of the same set and the fronts `scripts/marketing/bags/bag1-3.jpg`, composed with Pillow by `scripts/art-site/make-shelf-bags.py` (2026-12-14) |

These two were made without a model call: no fal key was available when the site was rebuilt (2026-12-10), so the site uses
the title-screen art, whose models, prompts and seeds are in `scripts/art/README.md`.

## Planned: flux schnell pictures (not generated yet)

`scripts/art-site/make-site-art.mjs` (dry run by default) makes six more pictures with `fal-ai/flux/schnell`, hard cap 1.00 USD for the
whole job, a ledger line written before every call, at most one re-roll each (second seed). `scripts/art-site/finish.py` resizes them
(1600 px wide for `crema`, 800 px for the others) and saves webp under 200 KB. When they exist, this table is completed with the date.

| Name | Seeds (first, re-roll) | Prompt (every prompt ends with "No text, no letters, no logo, no brand mark, no people, no faces, no hands, no packaging with writing.") |
| --- | --- | --- |
| `crema` | 3101, 3102 | Macro photograph of dark espresso crema, hazelnut brown foam with fine tiger-striped swirls, glossy, warm side light, shallow depth of field, filling the whole frame. |
| `beans` | 3201, 3202 | Roasted coffee beans scattered on dark walnut wood, warm low light, shallow depth of field, rich brown tones, top-down view. |
| `wood` | 3301, 3302 | A warm caramel wooden shelf board seen from the front, visible grain, soft highlight on the edge, plain dark brown wall behind it, calm and empty. |
| `steam` | 3401, 3402 | A plain white ceramic cup of black coffee with soft steam rising, dark brown background, warm side light, minimal, no writing on the cup. |
| `gear` | 3501, 3502 | Flat lay of coffee gear on white marble: a hand grinder, a gooseneck kettle and a pour-over dripper, soft daylight, minimal, no labels. |
| `pourover` | 3601, 3602 | A pour-over coffee dripper on a glass server, thin stream of water, soft morning window light, warm kitchen, blurred background, no people. |

Model `fal-ai/flux/schnell`, 1024x576, 4 steps, `sync_mode` true (forced by `scripts/art/fal.mjs`). Every picture is looked at
before it is used; a bad one is discarded.

## The app screenshots

`site/assets/shots/` holds screenshots of the app made with made-up test data (not art), taken with
`scripts/marketing/take-screenshots.sh` (2026-12-14): the shelf shot is cropped to the band from the title row to below
"More Artisans", the others are scaled to 660 px wide. The bags are the made-up bags of `scripts/marketing/bags/` (no real
brand). They show no name other than Mokiva, its pick-list texts and those made-up bags; the stub names of the Community
shelf, which include the app's former working name, are cropped out.