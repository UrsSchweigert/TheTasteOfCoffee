# art/icons: the Cupmark icon set (M14-T43)

Our own icon set, drawn in one style (option A of `docs/design/icon-system.md` section 6). Part 1 (this folder and
`docs/design/icon-set-preview.html`) draws the set and shows it to the owner (M14-T44). No Swift and no asset changes
until the owner approves; part 2 then replaces the `Icon*` PNGs with these SVGs.

## The grid

- Artboard 24 by 24 pt (`viewBox="0 0 24 24"`), 2 pt clear on every side (drawing area 20 pt).
- Stroke 1.5 pt, round caps and joins, 1.5 pt corner radius where a corner is drawn, outline style.
- One optical size: a circle fills the 20 pt area, a square about 18 pt, tall and wide shapes are centred on the same weight.
- Fills only for `IconBean` (also the rating bean), `IconStarFill`, `IconBookmarkFill`, `IconPlay` and `IconStop`.
- One colour (black in the file; the app tints it as a template). No gradient, opacity, raster or text.
- No interior detail under 1.5 pt.

## Layout

- `src/geometry.mjs`: a small geometry kit (paths, rounded polylines, circles) and the outliner. It turns every stroke
  into filled capsules with one winding, so the exported file has one filled path and no stroke.
- `src/icons.mjs`: one function per icon, the six coffee concepts first. This is the source of the drawings; change an icon here.
- `svg/`: the exported files, one per icon, named like the image set (`IconBean.svg`). Never edit by hand.
- `reference/old/`: the current PNGs at 96 px and `reference/sf/`: the SF Symbols that stay, rendered at 96 px; both are
  only for the preview sheet (the old PNGs go away in part 2).
- `check-icons.mjs`: the rules as a check (`scripts/ios-scripts.test.mjs` runs it on every SVG).

## How to export and preview

```
node art/icons/build.mjs            # src/icons.mjs -> svg/*.svg
node art/icons/build-preview.mjs    # -> docs/design/icon-set-preview.html
swift art/icons/render-sf-symbols.swift art/icons/reference/sf    # only to refresh the SF Symbol masks (macOS)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=1600,3480 \
  --screenshot=docs/design/icon-set-preview.png file://$PWD/docs/design/icon-set-preview.html
```

Then crop the empty bottom of the PNG. No dependency beyond Node, Chrome (for the PNG) and, for the SF masks, Xcode's Swift.
