# Title screen art

Imagery for the iOS title screen (M2-T58): the dark marble background, the shelf and the three bags,
the two button textures and the icon set. The files live in the app's asset catalogue,
`ios/Cupmark/Assets.xcassets/<Name>.imageset/`, one universal image per set; this folder holds only
the rights statement. How they were made, with every prompt and seed: `scripts/art/README.md`.
A preview of all of them together: `docs/design/title-screen-art-preview.png`.

All images are AI-generated for this project, then finished with Pillow. No real person is
depicted, no third-party logo or brand appears, and no image contains text: the bag labels are left
as plain empty rectangles and the app draws every word. The icons are line drawings; two of them
(the cup with a camera, the cup with a plus) were redrawn by a model from the owner's mockup, the
others are drawn by script.

Models, all on fal.ai:

- `fal-ai/flux-pro/kontext` (edits of the owner's mockup `docs/design/title-screen-mockup.webp`)
- `fal-ai/flux/dev` (flat textures)
- `fal-ai/imageutils/rembg` (background removal)

## Licence status: owner's statement, not verified by the project

**The owner stated on 2026-11-29 that the art allows commercial use.** The project has NOT
verified the commercial-use terms of the fal.ai service and of the FLUX models used here (outputs
of FLUX.1 Kontext `[pro]`, FLUX.1 `[dev]` and rembg through the fal.ai API, for an app on the App
Store); this is the owner's statement, recorded in `docs/07-open-questions.md` (D17). Nothing in
this repository quotes a licence text for these images. If the terms turn out not to allow it, the
art is replaced.
The promo art in `site/assets/promo/` has its own README.

## Files

Sizes are pixels and bytes. Total of the image files: 723,352 bytes (about 706 KB). The amber pill was flattened in M2-T59 (below).

| Image set | File | Size | Bytes | Role |
| --- | --- | --- | --- | --- |
| `TitleMarble` | `title-marble.jpg` | 860x1864 | 90,231 | Background, dark brown veined marble (JPEG q78) |
| `TitleShelfBack` | `title-shelf-back.png` | 1200x60 | 88,741 | Top surface of the shelf board, transparent |
| `TitleShelfFront` | `title-shelf-front.png` | 1200x50 | 93,387 | Front edge of the board, transparent |
| `TitleBagKraft` | `title-bag-kraft.png` | 250x340 | 105,834 | Kraft paper bag, plain label area, transparent |
| `TitleBagBlack` | `title-bag-black.png` | 250x340 | 79,737 | Matte black bag, transparent |
| `TitleBagCream` | `title-bag-cream.png` | 250x340 | 81,401 | Plain cream bag, transparent |
| `TitleBagShadow` | `title-bag-shadow.png` | 340x70 | 5,984 | Contact shadow under a bag |
| `TitlePillDark` | `title-pill-dark.png` | 700x180 | 23,438 | Calm dark pill, cream text on it |
| `TitlePillAmber` | `title-pill-amber.png` | 700x180 | 66,967 | Bright amber pill, dark espresso text on it (shading flattened, see below) |
| `IconSettings` | `icon-settings.png` | 256x256 | 13,751 | Gear, cream |
| `IconStatistics` | `icon-statistics.png` | 256x256 | 4,387 | Bars, amber |
| `IconStatisticsCream` | `icon-statistics-cream.png` | 256x256 | 4,346 | Bars, cream |
| `IconScan` | `icon-scan.png` | 256x256 | 7,041 | Scan frame with a bag, cream |
| `IconScanDark` | `icon-scan-dark.png` | 256x256 | 7,219 | Scan frame, dark espresso (on a cream tile) |
| `IconBeanAmber` | `icon-bean-amber.png` | 256x256 | 9,832 | Bean, amber |
| `IconBeanCream` | `icon-bean-cream.png` | 256x256 | 9,464 | Bean, cream |
| `IconGallery` | `icon-gallery.png` | 256x256 | 8,638 | Photo gallery, cream |
| `IconCupShot` | `icon-cup-shot.png` | 256x256 | 12,524 | Cup with a camera badge, cream |
| `IconAddBrew` | `icon-add-brew.png` | 256x256 | 10,430 | Cup with a plus badge, cream |

`TitlePillAmber` was changed after generation (M2-T59): `scripts/art/flatten_amber.py` blends every pixel 50 % towards `#FABE5A` (alpha untouched), because dark espresso text on the generated pill was only 2.4:1 on its darkest edge pixel; after it the worst pixel is 5.2:1. The generated original is not kept; run the script on a regenerated pill. `scripts/art/measure.py` prints the worst-pixel numbers the contrast check is written from.

The palette follows the app: espresso `#3A2216`, cream `#F3E3C8`, amber `#E8942A`. Keep this README
with the images if they are reused.
