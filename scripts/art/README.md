# Title screen art: how it was made and how to make it again (M2-T58)

The pictures of the title screen (marble, shelf, bags, pills, icons) were generated with fal.ai
models from the owner's mockup `docs/design/title-screen-mockup.webp` (1116x2000) and finished with
Pillow. This folder holds everything needed to repeat it.

**The `Icon*` pictures are no longer made here (M14-T43).** All 29 `Icon*` sets (the six coffee icons, the function icons and the
roaster mark) were replaced by our own SVG set, drawn on one grid in `art/icons/` (sources
`art/icons/src/`, files `art/icons/svg/`, rules and export in `art/icons/README.md`). The icon steps below (`icons.py`,
the "M2-T80: the function icons" section, `icons80.py`) are history: they no longer write anything the app uses, and the PNG
sets they described are deleted. The title screen pictures (marble, shelf, bags, pills) and the brand marks are still made
here. The rights statement is in
`art/title-screen/README.md`; the preview is `docs/design/title-screen-art-preview.png`.

No key is stored in the repository. The raw model outputs are not committed; only the finished
images in `ios/Cupmark/Assets.xcassets` are.

## Requirements

- Node 22 (the scripts use only `fetch` and `fs`, no package).
- Python 3 with Pillow and NumPy (`pip install pillow numpy`; the shipped files were made with Pillow 13).
- A fal.ai key in `FAL_KEY`, or an outbound proxy that adds it (the agent sandbox did). The key is
  never printed and never written to a file or to `log.md`.
- `NODE_USE_ENV_PROXY=1` (the scripts set it) so Node's `fetch` uses `HTTPS_PROXY`.
- `sync_mode: true` (`fal.mjs` forces it): the model returns the image inline as a `data:` URI. In the
  agent environment the `fal.media` hosts that serve normal result URLs are blocked, so without it
  the download fails (the first call of the log was lost that way and repeated).

## Regenerate

```
export ART_DIR=/some/empty/work/dir
mkdir -p $ART_DIR && python3 -c "from PIL import Image; Image.open('docs/design/title-screen-mockup.webp').convert('RGB').save('$ART_DIR/mockup.jpg', quality=92)"
# run.sh changes into $ART_DIR, so a reference image is given as a file name relative to it (mockup.jpg)
# 1. model calls (the table below; each one is  scripts/art/run.sh <model> <out> <cost> <ref|-> <seed> "<prompt>" '<json>')
# 2. python3 scripts/art/post.py $ART_DIR          # marbles, shelves, bags, first-round pills
# 3. python3 scripts/art/layers.py $ART_DIR        # shelf back/front, bag shadow, bags with foot shading
# 4. python3 scripts/art/pills.py $ART_DIR         # calm dark pills, amber pill 700x180
# 5. python3 scripts/art/crops.py docs/design/title-screen-mockup.webp $ART_DIR   # icon references
#    (run before the two icon calls), then python3 scripts/art/icons.py $ART_DIR
# 6. python3 scripts/art/sheet.py $ART_DIR         # contact sheet for review
# 7. python3 scripts/art/catalogue.py $ART_DIR     # writes the 19 image sets (and the 21 function icons of M2-T80 when their files exist)
# 8. python3 scripts/art/flatten_amber.py <generated pill-amber.png> ios/Cupmark/Assets.xcassets/TitlePillAmber.imageset/title-pill-amber.png   (M2-T59: the amber pill must be flattened)
# 9. python3 scripts/art/measure.py                 # worst pixels for scripts/check-ios-colours.mjs and ThemeColourTests
```

A model call is not deterministic across model versions even with the same seed; a repeat gives a
comparable picture, not the same pixels. The shipped files are the record.

## Models

| Id | Used for |
| --- | --- |
| `fal-ai/flux-pro/kontext` | edits of the mockup (reference image): marble, shelf, bags, the two icon redraws |
| `fal-ai/imageutils/rembg` | background removal for shelf and bags |
| `fal-ai/flux/dev` | flat crema and amber textures (first-round pills, not shipped) |

## Calls

Reference `mockup.jpg` is the JPEG of the mockup. Each Kontext call passes `image_url` and the seed.
Cost is the list price noted at the time; 20 calls in total, about 0.63 USD, about 0.6 EUR.

| # | Model | Output | Seed | Input | Prompt and parameters |
| --- | --- | --- | --- | --- | --- |
| 1 | kontext | marble-a | 1001 | mockup | "Remove all UI, text, buttons, bags and shelf. Keep only the dark brown veined marble background texture with caramel amber veins, full frame, no objects, no text" `{"aspect_ratio":"9:21"}` (called three times: one lost download, one wrapper test; same result) |
| 2 | kontext | marble-b (shipped) | 2002 | mockup | "Remove all UI, text, buttons, bags, shelf and plant. Keep only the very dark espresso brown veined marble background, softly blurred wide caramel amber veins running diagonally, darker vignette at the edges, calm, no focal object, no text" `{"aspect_ratio":"9:21"}` |
| 3 | kontext | shelf-a | 3001 | mockup | "Show only the wooden shelf board from the image, front view, long horizontal warm caramel wood plank with visible front edge and soft highlight, with a soft warm amber glow underneath it. Remove the bags, the scan tile, the plant, the dots, all text. Plain flat pure white background" `{"aspect_ratio":"21:9"}` |
| 4 | kontext | shelf-b (shipped, two layers) | 3002 | mockup | "Show only a very long wooden shelf board from the image, straight front view, warm caramel wood plank whose left and right ends run out of the frame beyond both image edges, visible front edge with a soft highlight along the top, a soft warm amber glow underneath. Remove everything else: bags, tile, plant, dots, text. Plain flat pure white background" `{"aspect_ratio":"21:9"}` |
| 5 | kontext | bags-a (shipped) | 4001 | mockup | "Show only the two coffee bags from the image, side by side with a gap, plus a third plain cream coloured coffee bag of the same shape and size on the right: kraft paper bag, matte black bag, cream bag. Each stands upright, straight front view, same height and same perspective. Replace every label with a plain empty cream rectangle label without any icon, text or line. Remove the shelf, the scan tile, the plant, all text. Plain flat pure white background" `{"aspect_ratio":"21:9"}` |
| 6 | kontext | bags-b | 4002 | mockup | "Show only three coffee bags from the image side by side with equal gaps: a kraft paper bag, a matte black bag, and a plain cream bag, copying the shape, folded top and soft lighting of the bags in the image. Each stands upright, straight front view, identical height and perspective. A plain empty cream rectangle label in the middle of each, without any icon, text or line. Remove the shelf, scan tile, plant, all text. Plain flat pure white background" `{"aspect_ratio":"21:9"}` |
| 7 to 10 | rembg | bags-a-cut, bags-b-cut, shelf-a-cut, shelf-b-cut | - | the JPEG of calls 5, 6, 3, 4 | background removal |
| 11 | kontext | pill-dark-a (rejected: a round disc) | 5001 | mockup | "Show only the dark brown Cup Shot pill button from the image, remove the icon and all text so the pill is plain, keep its dark chocolate crema texture with faint swirl and soft inner highlight. Centered, straight front view, plain flat pure white background" `{"aspect_ratio":"21:9"}` |
| 12 | kontext | pill-amber-a (rejected: a round disc) | 5002 | mockup | "Show only the amber orange Brew pill button from the image, remove the icon and all text so the pill is plain, keep the warm orange-brown gradient and soft highlight. Centered, straight front view, same size as the original, plain flat pure white background" `{"aspect_ratio":"21:9"}` |
| 13 | flux/dev | tex-dark-1 | 6001 | none | "seamless flat full-frame texture of dark chocolate brown coffee crema surface with a faint soft swirl of lighter caramel foam, smooth glossy, top-down macro, no objects, no text, no cup edge" `{"image_size":{"width":1408,"height":384},"num_inference_steps":28}` |
| 14 | flux/dev | tex-amber-1 (the shipped amber pill is this texture in a capsule) | 7001 | none | "flat full-frame smooth warm amber orange caramel gradient surface, subtle satin sheen with a soft lighter highlight across the top, faint fine grain, no objects, no text" same parameters |
| 15 | flux/dev | tex-dark-2 | 6002 | none | as 13 |
| 16 | flux/dev | tex-amber-2 | 7002 | none | as 14 |
| 17 | kontext | icon-cupshot-1 (shipped) | 8001 | crops/cupshot.jpg | "Redraw this icon as a clean flat vector line icon: thin cream (#F3E3C8) outline strokes with rounded ends, a steaming cup on a saucer with three wavy steam lines, and a small round badge at the lower right with a camera glyph. Perfectly flat, no shading, no gradient, no glow. Plain solid flat dark brown (#2A1810) background, centered, square composition. No text." `{"aspect_ratio":"1:1"}` |
| 18 | kontext | icon-addbrew-1 (shipped) | 8002 | crops/addbrew.jpg | the same prompt with "a plus sign" in the badge instead of "a camera glyph" |

Count: 12 Kontext calls (marble A three times, marble B, shelf A, shelf B, bags A, bags B, the two
rejected pills, and the two icons), 4 rembg calls and 4 flux/dev calls: 20.
The unshipped candidates were reviewed on a contact sheet (not committed; the final one is `docs/design/title-screen-art-preview.png`) and the owner chose marble B, bag
set A, shelf B, the mid dark pill and the first amber pill.

## M2-T80: the function icons

21 one-colour (cream) icons for the controls that kept an SF Symbol (`ThemeGlyph`, the pill icons, `ThemeMessageCard(icon:)`). The
app draws them as templates, in the colour of the control they sit on. Steps (`$ART_DIR` as above; the reference sheet is made from the
shipped gear, bean, gallery and bars, so the new icons share their cream line style):

```
python3 scripts/art/style80.py $ART_DIR          # style.png: the four existing icons on #2A1810, 1024x1024
# the six calls below (each: scripts/art/run.sh fal-ai/flux-pro/kontext sheetN-a 0.04 style.png <seed> "<prompt>" '{"aspect_ratio":"1:1"}')
python3 scripts/art/icons80.py $ART_DIR          # cuts the model icons out of the sheets, draws the geometric ones, writes final2/icons80/
python3 scripts/art/catalogue.py $ART_DIR        # writes the image sets (a work directory without the title screen files writes only these)
python3 scripts/art/sheet80.py docs/design/icons-t80-preview.png   # the contact sheet (from the catalogue)
```

Every prompt starts with the same stem: "Using the same flat line icon style as this image (thin cream #F3E3C8 rounded outline strokes of one
uniform width on a plain flat dark brown #2A1810 background, no shading, no gradient, no text), replace the four icons with four new ones
in a 2 by 2 grid, each centered in its own quarter with generous margin: " and ends with "Same stroke width and rounded line ends for all
four. No text, no letters, no digits." (the first call has a shorter ending without "no letters, no digits"). The middle part:

| # | Output | Seed | The four icons asked for (top left, top right, bottom left, bottom right) | Cost (list) | Result |
| --- | --- | --- | --- | --- | --- |
| 19 | sheet1-a | 9101 | share (open box with an arrow out of it), padlock, warning triangle with an exclamation mark, trash can with a lid | 0.04 USD | lock, warning, trash shipped; the share was a 3D box and was drawn by script instead |
| 20 | sheet2-a | 9201 | sign out (open door with an arrow), delete account (person with a small cross), group (three people), list (three bulleted lines) | 0.04 USD | group shipped; the person's outline is the base of "delete account"; the door had no arrow, the person no cross, the list was a card with a stray circle: not used |
| 21 | sheet3-a | 9301 | star, bookmark, cloud with an exclamation mark, clock with a history arrow | 0.04 USD | star (and the filled star, derived by filling it) and the clock shipped; the bookmark had a stray dot, the cloud a tail: not used |
| 22 | sheet4-a | 9401 | verified seal, hourglass, raised hand, cloud with a slash | 0.04 USD | hourglass, hand and the slashed cloud shipped; the seal came out as a gear with a check (it would read as Settings): redrawn in call 23 |
| 23 | sheet5-a | 9501 | share (tray with an arrow), sign out (bracket with an arrow), delete account (person with a cross badge), verified badge (medal with ribbon tails) | 0.04 USD | the medal shipped as the seal; share and sign out were wrong again (a bowl, a book), the person was half filled: those three are drawn by script |
| 24 | sheet6-a | 9601 | bookmark (V notch), list (dots and lines), cloud with an exclamation mark, cloud with a slash | 0.04 USD | the filled bookmark and the framed list shipped; the cloud became a speech bubble: the cloud with an issue is drawn by script |

Six Kontext calls, 0.24 USD at the list price of 0.04 USD an image (about 0.22 EUR); no call was wasted on a lost download (the proxy
worked at once). With the title screen's 20 calls (about 0.6 EUR) the whole art set is about 0.8 EUR; this task's cap was 5 EUR.

Where a model icon came out wrong, a second sheet was not rendered for every case: a plain geometric shape (arrows, brackets, a
tray, a cloud outline, a triangle, a square, a cross in a circle) is more exact drawn with Pillow at 4x like the gear and the bars of the
title set, so the share, sign out, the cloud with an issue, play, stop, reset and the clear cross are `icons80.py` drawings, and the
"delete account" icon is the model's person with a cross badge drawn by script (the model's second try was half filled). Stroke 40 px at
1024, scaled to 256.

## Pillow steps (no API)

- `post.py`: marbles to 1290x2796 JPEG, shelves defringed to 1200 px, bags split at the gaps of the
  cut-out and scaled by 0.8 (250x340 after `layers.py`), first-round textured pills; and the shipped
  marble B at 860x1864, JPEG q78.
- `layers.py`: shelf B cut in two at the board's edge: `shelf-back` 1200x60 (top surface, slightly
  darker toward the rear) and `shelf-front` 1200x50 (front face); `bag-shadow` 340x70 (a blurred
  ellipse); each bag gets a soft darkening over its lowest 45 px.
- `pills.py`: three dark tones (light, mid, dark) as a flat colour with a soft vertical gradient, a
  sheen and low noise, cut to a capsule with a 1 px cream hairline, 700x180; mid is shipped. The
  amber pill is the amber texture of call 14 in a capsule at 700x180 (`pill-amber-deep.png` was a
  darker variant and was not chosen). The script prints the worst-pixel contrast of cream on each.
- `icons.py`: gear, statistics bars, scan frame with a cube, bean, gallery drawn at 1024 px with
  rounded strokes and scaled to 256 px, one colour each; the two cups are the model's drawings cut
  out of their flat background by colour distance.
- `flatten_amber.py` (M2-T59): blends the amber pill 50 % towards `#FABE5A`, keeping its alpha, so dark espresso text (`#2A1810`) is at least 5.2:1 on every opaque pixel (it was 2.4:1 on the darkest edge). Run it on the pill `catalogue.py` writes.
- `measure.py` (M2-T59): prints the darkest and lightest pixels of the marble, the pills' text zones and the bag labels, and the worst contrast with the text colour; the numbers go (one step on the safe side) into `IMAGES` of `scripts/check-ios-colours.mjs` and `ThemeColourTests`.
- `icons80.py`, `sheet80.py`, `style80.py` (M2-T80): see the section above.
- `sheet.py`: the contact sheet. Its placeholder words are drawn by the script for the preview only.
- `catalogue.py`: copies the shipped files into the image sets and writes each `Contents.json`.

## What the app relies on

Names and pixel sizes are in `ios/Cupmark/Theme/ThemeArt.swift` and checked by `ThemeArtTests`
(macOS) and `scripts/ios-art-icons.test.mjs` (Linux). Total of the shipped image sets: see
`art/title-screen/README.md`.

## M2-T89: 50 roast backgrounds

50 different close-ups of the roasting process, used as tile backgrounds under a dark scrim (`NearbyRoast01` to `NearbyRoast50`).
Model `fal-ai/flux/dev`, the same call convention as the textures (`scripts/art/run.sh`, `sync_mode` inline data URIs, one call per image,
no reference image), parameters `{"image_size":{"width":1024,"height":512},"num_inference_steps":28}`. Every prompt is
"Extreme close-up photograph, <subject>. Warm rich amber and espresso brown colour palette, moody low-key lighting, shallow depth of field,
photorealistic, fine detail, no people, no text, no logos" with the subject from the table. Seeds are 12000 plus the number (13000 plus
the number for a re-roll). Each call ran in its own work directory (`$ART_DIR/nNN`) so calls could run eight at a time.

Pillow finish (one script, not committed: it is a few lines): resize 1024x512 to 640x320 (Lanczos), colour saturation x0.85, brightness
scaled only where the mean luminance (Rec. 709, sRGB values) was outside 0.18 to 0.30, so that every file lands at 0.177 to 0.282 (file 24 needed a brightness factor of 2.2, the others at most 1.6), JPEG
quality 72 with `optimize`. The files are 13.9 to 28.8 KB (mean about 20 KB; below the 25 KB target because the pictures are soft, the
60 KB ceiling was never needed). The 50 files are 1,017,516 bytes in all. The contact sheet with the numbers is
`docs/design/nearby-roast-backgrounds-preview.png`.

Cost: 55 calls (50 images and 5 re-rolls) at the list price of 0.025 USD, 1.375 USD, about 1.27 EUR (cap 3 EUR).
Re-rolls (reviewed on the contact sheet): 11 showed a human hand and 41 had text-like marks on a dial, so their prompts were tightened
and they were re-rendered; 07 and 08 were near duplicates of 06 (three piles of brown beans) and were re-rendered with a different
composition (a plate, a falling bean). The first-try prompts were: 07 "full city roast coffee beans, dark brown beans with a faint sheen, piled up", 08 "french roast coffee beans, almost black beans with glossy oily surface", 11 "the stirring arms of a coffee cooling tray sweeping through hot roasted beans", 41 "a vintage metal roaster lever and dial, dark steel, no numbers, no text, blurred background of beans" (seeds 12007, 12008, 12011, 12041); 24 was re-rolled later on the owner's decision (see its row); the table gives the prompt shipped.

| # | Seed | Subject | Bytes |
| --- | --- | --- | --- |
| 01 | 12001 | raw green coffee beans in a shallow wooden sample tray, pale grey-green beans | 18,221 |
| 02 | 12002 | green coffee beans pouring into a metal roaster hopper, a falling stream of pale beans | 19,158 |
| 03 | 12003 | beans turning yellow and straw coloured at the drying stage, pale golden beans in a steel scoop | 18,695 |
| 04 | 12004 | coffee beans at first crack, light brown beans with fresh splits along the centre crease | 20,364 |
| 05 | 12005 | cinnamon roast coffee beans, light tan brown dry surface, piled up | 20,686 |
| 06 | 12006 | city roast coffee beans, medium brown matte surface, even colour, piled up | 18,401 |
| 07 | 13007 | full city roast coffee beans, a single scattering of dark brown beans with a faint sheen, low angle, side light, beans on a steel plate (re-roll; first try seed 12007: near duplicate of 6 and 8) | 16,362 |
| 08 | 13008 | french roast coffee beans, almost black glossy oily beans falling into a heap, top-down, high contrast (re-roll; first try seed 12008: near duplicate of 6 and 7) | 18,350 |
| 09 | 12009 | coffee chaff, thin papery flakes lying on a dark steel tray with a few beans | 22,777 |
| 10 | 12010 | the round glass viewing window of a drum coffee roaster seen from the front, beans tumbling inside, warm glow | 15,837 |
| 11 | 13011 | the steel stirring arm of a coffee cooling tray sweeping through hot roasted beans, only machinery visible, nothing else (re-roll; first try seed 12011: a human hand visible) | 22,037 |
| 12 | 12012 | a long brass sample trier spoon pulled from a roaster, holding a few roasting beans | 18,792 |
| 13 | 12013 | roasted coffee beans sliding down a steel chute, motion, shallow depth of field | 19,339 |
| 14 | 12014 | thin wisps of smoke curling up from hot roasted coffee beans, backlit | 16,470 |
| 15 | 12015 | rising steam above freshly roasted coffee beans in a cooling tray, backlit amber light | 18,706 |
| 16 | 12016 | the glowing orange interior of a roasting drum, beans tumbling, heat haze | 18,568 |
| 17 | 12017 | oil sheen sparkle on the surface of very dark roasted coffee beans, specular highlights | 23,315 |
| 18 | 12018 | rough burlap sacks of green coffee beans, coarse woven fibre, a few beans spilling out, no printing on the sack | 28,812 |
| 19 | 12019 | a metal scoop full of roasted coffee beans, tilted, beans cascading over the rim | 23,027 |
| 20 | 12020 | extreme macro of the centre crease of a single roasted coffee bean, fine texture | 16,035 |
| 21 | 12021 | silverskin flakes, tiny papery husks mixed with green coffee beans, macro | 25,393 |
| 22 | 12022 | a close view of the metal paddle blade of a roaster drum pushing beans | 24,551 |
| 23 | 12023 | perforated metal cooling tray with round holes, roasted beans lying on it, macro | 18,172 |
| 24 | 13024 | a small blue and orange gas flame of a drum roaster burner glowing under the dark steel drum, hot roasted beans on the metal edge in the foreground, heat shimmer (re-roll; first try seed 12024: the dark cast iron surface of a roaster drum with a thin film of coffee oil, a few beans in the corner, which read as a murky brown liquid) | 21,601 |
| 25 | 12025 | roasted coffee beans in a shallow copper cooling tray, warm copper reflections | 19,736 |
| 26 | 12026 | a thin steel thermocouple probe pushed into a heap of hot roasting beans, macro | 21,897 |
| 27 | 12027 | a heap of freshly roasted beans seen from above, top-down, glossy dark brown | 27,943 |
| 28 | 12028 | green coffee beans of different sizes, sorted on a dark wooden board, side lighting | 17,767 |
| 29 | 12029 | a single bean on the edge of a steel scoop, other beans blurred behind, bokeh | 13,927 |
| 30 | 12030 | beans tumbling inside the roaster drum, motion blur, dark amber light | 23,718 |
| 31 | 12031 | a close view of the roaster's round metal exhaust pipe opening with faint smoke, brushed steel | 18,505 |
| 32 | 12032 | coffee beans seen through a small round sight glass, fogged slightly, warm light | 15,398 |
| 33 | 12033 | the perforated drum wall of a coffee roaster, tiny holes, beans touching it, macro | 22,462 |
| 34 | 12034 | a pile of light roast beans with golden brown colour and visible wrinkled surface, macro | 22,152 |
| 35 | 12035 | medium dark coffee beans with a faint oil sheen, rim lit from behind | 19,085 |
| 36 | 12036 | a wooden scoop resting in a pile of freshly roasted beans, warm window light | 21,350 |
| 37 | 12037 | beans dropping out of a roaster door into the cooling tray, a cascade, motion | 24,555 |
| 38 | 12038 | a stack of kraft paper cardboard trays full of roasted beans, plain, no printing | 23,598 |
| 39 | 12039 | chaff and sparks of dust floating in a shaft of warm light above roasting beans | 22,242 |
| 40 | 12040 | cracked bean halves, beans split open showing the inner structure, macro | 18,634 |
| 41 | 13041 | a plain black round knob and smooth steel lever of a roaster, completely blank smooth metal surface without any markings, blurred background of beans (re-roll; first try seed 12041: text-like markings on the dial) | 15,525 |
| 42 | 12042 | a brass bean sampler cup full of roasted beans on a dark counter, shallow focus | 19,831 |
| 43 | 12043 | close shot of beans pooled in the corner of a steel hopper funnel, converging lines | 21,942 |
| 44 | 12044 | glowing embers-like orange heat reflections on glossy dark roasted beans | 20,421 |
| 45 | 12045 | unroasted green beans rolling in a round woven basket, macro, soft light | 21,514 |
| 46 | 12046 | roasted beans scattered on dark slate, long shadows, low angle | 19,582 |
| 47 | 12047 | a coffee roaster's riveted steel panel with beans in the foreground, dark brushed metal | 22,248 |
| 48 | 12048 | two beans touching, one light brown and one dark brown, extreme macro comparison | 17,628 |
| 49 | 12049 | freshly roasted beans steaming in a perforated stainless colander, backlit mist | 19,310 |
| 50 | 12050 | a wooden spoon lifting dark roasted beans from a heap, beans falling, shallow depth of field | 22,877 |

## M10-T3: the tutorial pictures (scripts/art/tutorials/)

One picture per tutorial step (ADR 0082, M10-T1). The tool reads the step list `contracts/reference/tutorials.v1.json` (M10-T2: `{ "tutorials":
{ "<method id>": [ { "id", "picture", "safety" } ] } }`, 13 methods, 97 pictures named `tutorial_<method>_<step>`) and the prompt file
`scripts/art/tutorials/prompts.v1.json` (a style stem and, per picture name, one prompt and one seed; optionally a model and a reference
image relative to the prompt file), calls the models of this README through `fal.mjs` and writes the pictures to an empty work directory.
An unknown shape of the step list, a picture name outside `^tutorial_[a-z0-9]+(_[a-z0-9]+)*$` or zero pictures stops the tool with exit code 2.

```
node scripts/art/tutorials/make-tutorial-pictures.mjs --sample            # dry run: picture count, estimated cost, spent so far, remaining; writes nothing
node scripts/art/tutorials/make-tutorial-pictures.mjs --all               # dry run of the whole set (97 pictures)
node scripts/art/tutorials/make-tutorial-pictures.mjs --heroes            # dry run of the placeholder set: one picture per method (13, about 0.33 USD)
node scripts/art/tutorials/make-tutorial-pictures.mjs --sample --run --cap <usd> --out $ART_DIR/tut-sample   # real calls (needs the owner's cap: M10-T4)
node scripts/art/tutorials/make-tutorial-pictures.mjs --all --run --cap <usd> --out $ART_DIR/tut-all --finish
```

- Dry run is the default. `--run` is the only thing that calls a model; it needs `--cap`, `--out` (a missing or empty directory) and every
  picture must have a prompt and a seed (otherwise it refuses before any call). A dry run estimates a picture without a prompt at the flux/dev price.
- `--sample`: one method complete (the first of the step list, or `--method <id>`) plus the first new picture of each of the next two methods
  (a picture shared with the sample is made once). `--all`: every picture, shared pictures once.
- `--heroes` (owner, 2026-12-10): the AI renders only ONE picture per method as a placeholder; the owner photographs the steps later.
  The hero step of each method is in `scripts/art/tutorials/heroes.v1.json` (`{ "heroes": { "<method id>": "<step id>" } }`; a method not
  listed uses its first step). It has its own dry-run estimate and contact sheet like the other modes.
- `shotlist.mjs` writes `docs/design/tutorial-shotlist.md` (per method a numbered list of shots to photograph: picture name, step id, the English
  step text as caption, a framing hint from the scene prompt, and a check-off table) from the two contract files and the prompt file;
  `--check` tells whether the committed file is current, and `scripts/art-tutorials.test.mjs` fails when it is not.
- `--cap <usd>` is the cap of the WHOLE milestone (the owner's decision, ADR 0082 point 6; a dry run shows 15 when none is given), not of one
  run. `art/tutorials/ledger.json` (committed with the pictures) holds every run (date, mode, calls, failed, counted cost). A run stops
  before a call that would take spent so far plus this run past the cap (exit code 3). The ledger entry of a run (with the cap used) is written BEFORE each call with that call's price already counted, and `log.md`, `manifest.json`
  and the contact sheet are rewritten after every call (and in a `finally`), so a crash or a kill never loses spent money. A failed or timed out call (180 s) is counted as spent.
  Prices are the list prices of this README (flux/dev 0.025 USD, kontext 0.04 USD).
- The key is only read by `fal.mjs` from `FAL_KEY` (or a proxy adds it). The tool never prints, logs or writes it and scrubs it from the
  output of `fal.mjs`.
- Output directory: `pictures/<name>.<ext>`, `log.md` (every model, seed, prompt and the counted cost), `manifest.json`,
  `contact-sheet.html` and, with Python 3 and Pillow, `contact-sheet.png` for the owner.
- `--finish` runs `finish.py`: long side 800 px, JPEG q78, one `ios/Cupmark/Assets.xcassets/<picture name>.imageset/` per picture. The image
  set has exactly the name of the picture in the reference file (for example `tutorial_v60_bloom`), because the app loads a picture by that
  name; underscores are fine in image set names. `finish.py` OVERWRITES an existing image set of the same name (that is how a re-roll replaces a
  picture), so run it only after the owner has looked at the contact sheet.
- To make a picture again, change its seed in the prompt file; the old seed stays in `log.md` and in the cost log of `art/tutorials/README.md`.
- Tests: `scripts/art-tutorials.test.mjs` with a fake client (no call to fal) and a copy of the real step list in
  `scripts/art/tutorials/fixtures/`; the finish tests need Pillow and are skipped with a message without it.

## M14-T69: the brew drawer's wood (`DrawerWood`, ADR 0032 addendum 2026-12-13)

The wood behind the Add Brew drawer, `ios/Cupmark/Assets.xcassets/DrawerWood.imageset/drawer-wood.jpg` (1024x1024, JPEG
quality 90), is a dark roast oak tile made with one model, `fal-ai/flux/dev`, and one step of our own.

- Script: `scripts/art/drawer/make-drawer-wood.sh` (three candidates through `run.sh`, the key from `FAL_KEY` only, never
  printed or written) and `scripts/art/drawer/seamless.py` (Pillow and NumPy, the same as the title screen tools).
- Prompts and seeds, `flux/dev`, 1024x1024, 28 steps, no reference image:
  - wood-a, seed 9701: "seamless tileable texture of dark roasted wood, espresso brown oak planks with fine straight grain,
    subtle wear and a soft satin sheen, top-down flat view, even lighting, no objects, no text, no nails, full frame". Not chosen:
    planks and dark knots read as a busy pattern behind text.
  - wood-b, seed 9702: "seamless tileable texture of very dark wood boards, close-up of dark roast coffee brown oak, fine grain
    lines with gentle variation in tone, flat even lighting, straight front view of the boards, no objects, no text, full frame".
    Chosen: the darkest and quietest, so the cream text on its plates keeps its contrast.
  - wood-c, seed 9703: "seamless tileable dark walnut wood veneer texture, espresso brown with faint warm amber highlights in
    the grain, fine parallel grain, matte finish, flat top-down, no objects, no text, full frame". Not chosen: too much grain
    and amber highlights.
- Cost: 0.03 USD list price per call, three calls, about 0.09 USD in all (the cap for this asset was 1 USD).
- Seam step: `seamless.py` cross-fades the picture with a copy rolled by half its size on each axis, so the wrap-around edge
  takes the copy's continuous middle. It prints the wrap difference and an inner difference; both are of the same order.
  The result was checked by tiling it 2 by 2 and looking at it. The extreme pixels that the colour checker uses
  (`scripts/check-ios-colours.mjs`, `IMAGES.drawerWood`) were measured on the saved JPEG.
- Rights: generated by the model for this project; no third-party picture was used as input, and no key is stored in the repository.

## M14-T79: the brew drawer's light wood (replaces the dark wood of M14-T69, owner 2026-12-13)

The owner found the dark wood too dark ("let's try a light wood") and, from three candidates, chose the pale birch planks.
`DrawerWood.imageset/drawer-wood.jpg` (1024x1024, JPEG quality 90, same name and size as before) is now that birch tile,
made with the same model (`fal-ai/flux/dev`).

- Script and tools: `scripts/art/run.sh` (one call each, key from `FAL_KEY` only, never printed or written) and
  `scripts/art/drawer/seamless.py` (its `fix_axis`). The three candidates of this task are listed here, not in
  `make-drawer-wood.sh` (which still documents the first, dark set).
- Prompts and seeds, `flux/dev`, 1024x1024, 28 steps, no reference image:
  - wood-d, seed 9711, pale birch: "seamless tileable texture of pale birch wood, light warm blond boards with very soft fine
    grain, matte finish, flat top-down view, even soft lighting, no knots, no objects, no text, full frame". Chosen by the owner.
  - wood-e, seed 9712, light maple: "seamless tileable texture of light maple wood veneer, warm honey cream tone, faint
    straight grain, soft satin sheen, flat top-down, even lighting, no knots, no objects, no text, full frame". Alternative,
    not chosen (looked like pinstripes).
  - wood-f, seed 9713, pale ash: "seamless tileable texture of pale ash wood planks, light warm beige, gentle subtle grain
    lines, matte, flat front view, even lighting, no knots, no objects, no text, full frame". Alternative, not chosen (almost
    the colour of the cream cards).
- Cost: 0.03 USD list price per call, three calls, about 0.09 USD (cap 1 USD, later 0.50 USD for more birch; none needed).
- Seam step: the birch picture has two plank joints, which the half-size cross-fade of the first tool would double. So one
  plank (rows 8 to 346, with its joint line at the bottom) is cut out and cross-faded sideways only (`fix_axis` on the
  horizontal axis; wrap difference 1.16, neighbouring-pixel difference 0.66), repeated three times down the tile and scaled
  to 1024x1024. Each repeat ends in a joint and the next one starts in clean wood, so the joints repeat evenly. Checked by
  tiling 2 by 2 and looking at it: no doubled or cut joint, no seam. Extreme pixels measured on the saved JPEG, darkest
  (163, 140, 106; the joint) and lightest (254, 235, 202), are in `scripts/check-ios-colours.mjs` (`IMAGES.drawerWood`).
- Rights: generated by the model for this project; no third-party picture was used as input, and no key is stored in the repository.
