# Site art

Pictures of the companion site in `site/`. Rights statement, in the wording of `art/title-screen/README.md`:

All images are AI-generated for this project, then finished with Pillow. No real person is depicted, no third-party logo or
brand appears. `shelf-bags.webp` shows the made-up bags of `scripts/marketing/bags/`, whose
printed words are those bags' made-up names, the same as in the app screenshots; no other picture contains readable text.
The licence note of `art/title-screen/README.md` and `art/tutorials/README.md` applies here too: the commercial-use terms of the models are an open owner item.
They are ours to use as far as the terms of the model provider (fal.ai) allow. Keep this README with the images if they are reused.

## What is in this folder today

| File | What | Made from |
| --- | --- | --- |
| `marble.webp` | dark marble with caramel veins, 860x560, hero and call-to-action background | a crop of `ios/Cupmark/Assets.xcassets/TitleMarble.imageset` (our own title-screen art, M2-T58) |
| `shelf-bags.webp` | three made-up bags with printed fronts (Hollowpine Roasters "Sunrise Ridge", Kestrelfield Coffee "Night Orchard", Velmora Roastery "Copper Bloom") on a wooden shelf, 860x520 | `TitleMarble`, `TitleShelfBack`, `TitleShelfFront`, `TitleBagShadow`, `TitleBagCream` of the same set and the fronts `scripts/marketing/bags/bag1-3.jpg`, composed with Pillow by `scripts/art-site/make-shelf-bags.py` (2026-12-14) |
| `method-fully-automatic.webp`, `method-pod-machine.webp`, `method-espresso.webp`, `method-moka-pot.webp`, `method-v60.webp`, `method-kalita.webp`, `method-chemex.webp`, `method-batch-filter.webp`, `method-french-press.webp`, `method-aeropress.webp`, `method-cold-brew.webp`, `method-cezve.webp`, `method-siphon.webp` | the flat illustration of each brew method, 800x600; beside each method in the guides, on the guide cards and above the steps of "Learn" on the home page | the hero step picture of the app's tutorial, `ios/Cupmark/Assets.xcassets/tutorial_<method>_<step>.imageset` (`fal-ai/bytedance/seedream/v4/edit`; models, prompts, seeds and costs in `art/tutorials/README.md`) |
| `weigh-dose.webp` | an espresso machine with a portafilter on a scale, 800x600; the dial-in guide and its card | the tutorial step picture `tutorial_espresso_weigh_dose` |
| `roast-steam.webp`, `roast-scoop.webp`, `roast-crates.webp`, `roast-cup.webp` | close-ups of roasted beans, 640x320: the closing band, the two Discover cards, the offers page, the flavour notes guide and its card | the app's tile backgrounds `NearbyRoast14`, `19`, `38` and `42` (`fal-ai/flux/dev`, seed 12000 plus the number, or 13000 plus the number for a re-roll; prompts in `scripts/art/README.md`, M2-T89) |
| `roastery.webp` | hands scooping beans from a cooling tray, 800x600 (no face); Discover on the home page and the roasters page | a 4:3 crop of the promo photograph `roastery.jpg` (FLUX.1 dev, seed 581104), whose duotone is `site/assets/bg/roastery.webp`; the colour original is in the git history (`site/assets/promo/`, see `site/assets/bg/README.md`) |
| `cafe-phone.webp` | a hand with a phone beside a flat white, 800x600 (no face); "Personal features" on the home page | the same kind of crop of `cafe-phone.jpg` (FLUX.1 dev, seed 733815) |

`marble.webp` and `shelf-bags.webp` were made without a model call when the site was rebuilt (2026-12-10 and 2026-12-14); the title-screen
art they come from has its models, prompts and seeds in `scripts/art/README.md`. The other files were added on 2026-12-21, also without
a new model call: `python3 scripts/art-site/make-site-pictures.py` (on a Mac, it reads HEIC with `sips`) copies and resizes art the
project already owns. Twelve calls to `fal-ai/flux/dev` were tried that day and all were refused before any picture was made
("Exhausted balance" on the fal account), so nothing was charged and no new picture exists.

## Planned: six photographs (not generated yet)

`scripts/art-site/make-site-art.mjs` (dry run by default) can make six photographs with `fal-ai/flux/dev` once the fal account has
credit again: hard cap 1.00 USD for the whole job, a ledger line written before every call, at most one re-roll each (second seed).
`scripts/art-site/finish.py` resizes them (1600 px wide for `closing`, 800 px for the others) and saves webp under 200 KB. They would
replace the reused pictures where a photograph fits better. When they exist, the table above is completed with the date.

| Name | Seeds (first, re-roll) | Would replace | Subject (the full prompt, with the shared style and the "no text, no logo, no people" ending, is in the script) |
| --- | --- | --- | --- |
| `closing` | 5101, 5102 | `roast-steam` in the closing band | roasted beans over a dark walnut table, a cream cup at the right edge, calm dark middle |
| `dial-in` | 5301, 5302 | `weigh-dose` on the dial-in card | flat lay of a hand grinder, a scale with a bowl of beans, a spoon and a cup |
| `bag` | 5401, 5402 | `shelf-bags` on the "read a coffee bag" card | one plain kraft bag with a blank front on a shelf, a scoop of beans |
| `flavour` | 5501, 5502 | `roast-cup` on the flavour notes card | a cup of black coffee seen from above among berries, chocolate, hazelnuts, orange and caramel |
| `counter` | 6101, 6102 | `roast-crates` on the offers page | three plain bags with blank fronts on a shop counter |
| `cup` | 6201, 6202 | `cafe-phone` in "Personal features" | a steaming cup beside a closed notebook and a pencil |

The signature wordmark in `site/assets/brand/` was made with `fal-ai/flux/schnell` (`make-site-art.mjs --signature`). Every picture is
looked at before it is used; a bad one is discarded.

## The app screenshots

`site/assets/shots/` holds screenshots of the app made with made-up test data (not art), taken with
the screenshot script of 2026-12-14 (retired, see `scripts/marketing/README.md`): the shelf shot is cropped to the band from the title row to below
"More Artisans", the others are scaled to 660 px wide. The bags are the made-up bags of `scripts/marketing/bags/` (no real
brand). They show no name other than Mokiva, its pick-list texts and those made-up bags; the stub names of the Community
shelf, which include the app's former working name, are cropped out.