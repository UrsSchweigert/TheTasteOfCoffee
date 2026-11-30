# Title screen art: how it was made and how to make it again (M2-T58)

The pictures of the title screen (marble, shelf, bags, pills, icons) were generated with fal.ai
models from the owner's mockup `docs/design/title-screen-mockup.webp` (1116x2000) and finished with
Pillow. This folder holds everything needed to repeat it. The rights statement is in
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
(macOS) and `scripts/ios-scripts.test.mjs` (Linux). Total of the shipped image sets: see
`art/title-screen/README.md`.
