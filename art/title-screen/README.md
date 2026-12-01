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
others are drawn by script. The 21 function icons of M2-T80 (share, sign out, delete account, warning, lock, group, play, stop, reset,
list, star, bookmark, trash, cloud with an issue, cloud with a slash, clock, verified medal, hourglass, raised hand, clear cross)
are cut out of six Kontext sheets or drawn by script in the same cream line style; the contact sheet is
`docs/design/icons-t80-preview.png`.

Models, all on fal.ai:

- `fal-ai/flux-pro/kontext` (edits of the owner's mockup `docs/design/title-screen-mockup.webp`)
- `fal-ai/flux/dev` (flat textures)
- `fal-ai/imageutils/rembg` (background removal)

## Calls added by M2-T80

Six more `fal-ai/flux-pro/kontext` calls (the reference image is a sheet of four of the shipped icons, no person and no third-party
work in it), 0.24 USD at the list price, about 0.22 EUR; the prompts and seeds are in `scripts/art/README.md`. The model and the rights
statement below are unchanged. The same statement applies to these images by the task (owner approval of fal.ai, 2026-11-30); D17 names
the M2-T58 set; the licence section still says the terms are unverified.

## Calls added by M2-T89

55 more `fal-ai/flux/dev` calls (no reference image, no person and no third-party work in the input), 1.375 USD at the list price, about
1.27 EUR, for the 50 roast backgrounds `NearbyRoast01` to `NearbyRoast50` (640x320 JPEG, 1,017,516 bytes in all, 13.9 to 28.8 KB each). The
prompts and seeds are in `scripts/art/README.md`; the contact sheet is `docs/design/nearby-roast-backgrounds-preview.png`. Each picture
was viewed: none shows a person, readable text or a logo (five were re-rolled for that or for being near duplicates). The model and the
rights statement are unchanged, and the same statement applies to these images (owner approval of fal.ai, 2026-11-30; the licence
section below still says the terms are unverified).

## Licence status: owner's statement, not verified by the project

**The owner stated on 2026-11-29 that the art allows commercial use.** The project has NOT
verified the commercial-use terms of the fal.ai service and of the FLUX models used here (outputs
of FLUX.1 Kontext `[pro]`, FLUX.1 `[dev]` and rembg through the fal.ai API, for an app on the App
Store); this is the owner's statement, recorded in `docs/07-open-questions.md` (D17). Nothing in
this repository quotes a licence text for these images. If the terms turn out not to allow it, the
art is replaced.
The promo art in `site/assets/promo/` has its own README.

## Files

Sizes are pixels and bytes. Total of the image files: 723,352 bytes (about 706 KB) for the title screen set, and 189,646 bytes (about 185 KB) for the 21 function icons of M2-T80 at the end of the table. The amber pill was flattened in M2-T59 (below).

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
| `IconShare` | `icon-share.png` | 256x256 | 3,497 | Share icon: a tray with an arrow rising out of it, cream, drawn as a template in the control's colour |
| `IconSignOut` | `icon-sign-out.png` | 256x256 | 3,024 | Sign out: a bracket with an arrow going out, cream, drawn as a template in the control's colour |
| `IconDeleteAccount` | `icon-delete-account.png` | 256x256 | 12,811 | Delete account: a person with a cross badge, cream, drawn as a template in the control's colour |
| `IconWarning` | `icon-warning.png` | 256x256 | 10,355 | Warning triangle with an exclamation mark, cream, drawn as a template in the control's colour |
| `IconLock` | `icon-lock.png` | 256x256 | 8,373 | Closed padlock, cream, drawn as a template in the control's colour |
| `IconGroup` | `icon-group.png` | 256x256 | 14,681 | Group of three people, cream, drawn as a template in the control's colour |
| `IconPlay` | `icon-play.png` | 256x256 | 3,625 | Play triangle, solid, cream, drawn as a template in the control's colour |
| `IconStop` | `icon-stop.png` | 256x256 | 2,105 | Stop square, solid, cream, drawn as a template in the control's colour |
| `IconReset` | `icon-reset.png` | 256x256 | 7,189 | Reset: a counterclockwise arrow, cream, drawn as a template in the control's colour |
| `IconList` | `icon-list.png` | 256x256 | 8,197 | List with bullets in a frame, cream, drawn as a template in the control's colour |
| `IconStar` | `icon-star.png` | 256x256 | 11,309 | Star, outline, cream, drawn as a template in the control's colour |
| `IconStarFill` | `icon-star-fill.png` | 256x256 | 6,383 | Star, solid, cream, drawn as a template in the control's colour |
| `IconBookmarkFill` | `icon-bookmark-fill.png` | 256x256 | 3,559 | Bookmark, solid, cream, drawn as a template in the control's colour |
| `IconTrash` | `icon-trash.png` | 256x256 | 11,725 | Trash can with a lid, cream, drawn as a template in the control's colour |
| `IconCloudIssue` | `icon-cloud-issue.png` | 256x256 | 8,389 | Cloud with an exclamation mark, cream, drawn as a template in the control's colour |
| `IconCloudSlash` | `icon-cloud-slash.png` | 256x256 | 11,643 | Cloud with a slash (offline, unavailable), cream, drawn as a template in the control's colour |
| `IconClock` | `icon-clock.png` | 256x256 | 14,957 | Clock (saved offline, daily limit), cream, drawn as a template in the control's colour |
| `IconSeal` | `icon-seal.png` | 256x256 | 18,358 | Verified medal with a check mark, cream, drawn as a template in the control's colour |
| `IconHourglass` | `icon-hourglass.png` | 256x256 | 10,485 | Hourglass (limit reached), cream, drawn as a template in the control's colour |
| `IconHand` | `icon-hand.png` | 256x256 | 7,998 | Raised hand (rejected), cream, drawn as a template in the control's colour |
| `IconClear` | `icon-clear.png` | 256x256 | 10,983 | Cross in a circle (clear a slider), cream, drawn as a template in the control's colour |
| `NearbyRoast01` to `NearbyRoast50` | `nearby-roast-01.jpg` to `nearby-roast-50.jpg` | 640x320 | 1,017,516 in all (13,927 to 28,812 each) | Tile backgrounds, 50 different roasting close-ups, dark warm tone for a scrim (M2-T89) |

`TitlePillAmber` was changed after generation (M2-T59): `scripts/art/flatten_amber.py` blends every pixel 50 % towards `#FABE5A` (alpha untouched), because dark espresso text on the generated pill was only 2.4:1 on its darkest edge pixel; after it the worst pixel is 5.2:1. The generated original is not kept; run the script on a regenerated pill. `scripts/art/measure.py` prints the worst-pixel numbers the contrast check is written from.

The palette follows the app: espresso `#3A2216`, cream `#F3E3C8`, amber `#E8942A`. Keep this README
with the images if they are reused.
