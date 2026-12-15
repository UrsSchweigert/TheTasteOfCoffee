# art/icons: the Cupmark icon set (M14-T43)

Our own icon set, drawn in one style (option A of `docs/design/icon-system.md` section 6). Part 1 (this folder and
`docs/design/icon-set-preview.html`) drew the set; the owner approved the sheet on 2026-12-10 (M14-T44). Part 2 copied each
`svg/Icon*.svg` into its `ios/Cupmark/Assets.xcassets/Icon*.imageset` (vector data preserved, template, single scale) and
deleted the PNGs. To change an icon: edit `src/icons.mjs`, run `node art/icons/build.mjs`, copy the file into its image set.

## The grid

- Artboard 24 by 24 pt (`viewBox="0 0 24 24"`), 2 pt clear on every side (drawing area 20 pt).
- Stroke 1.5 pt, round caps and joins, outline style. Corner radius: 1.5 pt is the default; small corners use 0.8 to 1.2 pt and large frames 2 to 3 pt (the sheet lists them).
- Everything, round caps included, stays inside 2 to 22 pt; `check-icons.mjs` measures every path.
- One optical size: a circle fills the 20 pt area, a square about 18 pt, tall and wide shapes are centred on the same weight.
- Fills only for `IconBean` (also the rating bean), `IconStarFill`, `IconBookmarkFill`, `IconPlay` and `IconStop`.
- One colour (black in the file; the app tints it as a template). No gradient, opacity, raster or text.
- At least 1.5 pt of space between two separate strokes and inside every counter. Exceptions, on purpose: where strokes join or cross (cloud slash, hill meeting the photo frame, hourglass neck) and the root of the V-notches between the gear's teeth.

## Layout

- `src/geometry.mjs`: a small geometry kit (paths, rounded polylines, circles) and the outliner. It turns every stroke
  into filled capsules with one winding, so the exported file has one filled path and no stroke.
- `src/icons.mjs`: one function per icon, the six coffee concepts first. This is the source of the drawings; change an icon here.
- `svg/`: the exported files, one per icon, named like the image set (`IconBean.svg`). Never edit by hand.
- `reference/old/`: the current PNGs at 96 px, for the sheet's "old icon" column. They stay until part 2 is merged: the sheet cannot be rebuilt without them, and the owner may ask for a new sheet after changes. After part 2 this folder is deleted and the sheet is frozen.
- `reference/sf/`: the SF Symbols that stay, rendered at 96 px, for the sheet only. They are never copied into the asset catalogue (the app draws them with `Image(systemName:)`).
- `check-icons.mjs`: the rules as a check. `node art/icons/check-icons.mjs` checks every `svg/*.svg` and exits 1 on a problem; `scripts/ios-art-icons.test.mjs` runs it.

## How to export and preview

```
node art/icons/build.mjs            # src/icons.mjs -> svg/*.svg
node art/icons/build-preview.mjs    # -> docs/design/icon-set-preview.html
swift art/icons/render-sf-symbols.swift art/icons/reference/sf    # only to refresh the SF Symbol masks (macOS)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=1600,3800 \
  --screenshot=docs/design/icon-set-preview.png file://$PWD/docs/design/icon-set-preview.html
```

Then crop the empty bottom of the PNG and reduce it to 64 colours to keep it small. No dependency beyond Node, Chrome (for the PNG) and, for the SF masks, Xcode's Swift.
