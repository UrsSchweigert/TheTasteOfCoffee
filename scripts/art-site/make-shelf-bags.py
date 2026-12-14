#!/usr/bin/env python3
"""The companion site's "Your shelf" picture: three made-up bags with printed labels on the app's shelf.

Usage: python3 scripts/art-site/make-shelf-bags.py [out.webp]
  out defaults to site/assets/art/shelf-bags.webp (860x520 WebP).

No model call. Made with Pillow from the app's own title-screen art (TitleMarble, TitleShelfBack, TitleShelfFront,
TitleBagShadow, TitleBagCream in ios/Cupmark/Assets.xcassets) and the made-up bag fronts of scripts/marketing/bags/
(Hollowpine Roasters "Sunrise Ridge", Kestrelfield Coffee "Night Orchard", Velmora Roastery "Copper Bloom"), the same
bags as the app screenshots in site/assets/shots/. The cream bag's shape and light are used for all three bags: each bag is
recoloured to its front's paper colour, and the front is printed on the bag's face, following the bag's light and creases.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / 'ios/Cupmark/Assets.xcassets'
BAGS = ROOT / 'scripts/marketing/bags'
W, H = 860, 520

# Front panel of the bag photos (make-bag-photos.py PACK) and the face of the cream bag (250x340) it is printed on.
PACK = (90, 96, 810, 1104)
FACE = (64, 48, 236, 318)       # left, top, right, bottom of the front face, below the folded top
FOLD_BOTTOM = 46                # the folded top ends here; the print starts just below it
# The face of the bag photo crop, trimmed a little so the print does not run into the seams.
CROP = (0.03, 0.06, 0.97, 0.985)


def art(name, file):
    return Image.open(ART / f'{name}.imageset' / file).convert('RGBA')


def as_float(im):
    return np.asarray(im).astype(np.float32)


def bag(front_path, dark=False):
    """One bag (RGBA, 250x340): the cream bag's shape and light, the front's colour, the front printed on the face."""
    shape = as_float(art('TitleBagCream', 'title-bag-cream.png'))
    alpha = shape[:, :, 3]
    lum = shape[:, :, :3].mean(axis=2)
    # Light of the cream bag relative to its face (about 220 on the flat face).
    shade = lum / 220.0

    photo = Image.open(front_path).convert('RGB').crop(PACK)
    pw, ph = photo.size
    l, t, r, b = CROP
    photo = photo.crop((int(pw * l), int(ph * t), int(pw * r), int(ph * b)))
    paper = np.median(as_float(photo).reshape(-1, 3), axis=0)

    fw, fh = FACE[2] - FACE[0], FACE[3] - FACE[1]
    face = photo.resize((fw, fh), Image.LANCZOS)
    # Unsharp after the large down-scale keeps the small type crisp.
    face = face.filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=1))

    colour = np.empty(shape[:, :, :3].shape, np.float32)
    colour[:] = paper
    # The print, feathered into the paper colour at its edges (the paper colour matches, so no seam shows).
    feather = Image.new('L', (fw, fh), 0)
    inner = Image.new('L', (fw - 12, fh - 12), 255)
    feather.paste(inner, (6, 6))
    feather = as_float(feather.filter(ImageFilter.GaussianBlur(3)))[:, :, None] / 255.0
    region = colour[FACE[1]:FACE[3], FACE[0]:FACE[2]]
    colour[FACE[1]:FACE[3], FACE[0]:FACE[2]] = region * (1 - feather) + as_float(face) * feather

    out = colour * shade[:, :, None]
    if dark:
        # Matt black takes light as a grey sheen rather than as a brighter colour.
        out += np.clip(shade - 0.9, 0, None)[:, :, None] * 90.0
        # The side gusset and folds read as darker black.
        out -= np.clip(0.9 - shade, 0, None)[:, :, None] * 25.0
    # The foot of the bag a touch darker, as on the shelf.
    ys = np.arange(out.shape[0], dtype=np.float32)[:, None, None]
    out *= 1 - np.clip((ys - 290) / 50.0, 0, 1) * 0.18
    rgba = np.dstack([np.clip(out, 0, 255), alpha]).astype(np.uint8)
    return Image.fromarray(rgba)


def main():
    out_path = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'site/assets/art/shelf-bags.webp'

    marble = art('TitleMarble', 'title-marble.jpg').convert('RGB')
    # A calm band of the marble, zoomed a little so the veins have the scale of the page's hero.
    band = marble.crop((60, 640, 800, 1088)).resize((W, H), Image.LANCZOS)
    canvas = band.convert('RGBA')

    shelf_w = W + 8
    back = art('TitleShelfBack', 'title-shelf-back.png')
    front = art('TitleShelfFront', 'title-shelf-front.png')
    back = back.resize((shelf_w, round(back.height * shelf_w / back.width)), Image.LANCZOS)
    front = front.resize((shelf_w, round(front.height * shelf_w / front.width)), Image.LANCZOS)
    top = 392
    canvas.alpha_composite(back, (-4, top))
    surface = top + back.height - 6     # where the bags stand, a little into the board's top

    shadow = art('TitleBagShadow', 'title-bag-shadow.png')
    bags = [
        bag(BAGS / 'bag1.jpg'),
        bag(BAGS / 'bag2.jpg', dark=True),
        bag(BAGS / 'bag3.jpg'),
    ]
    scale = 0.94
    bw, bh = round(250 * scale), round(340 * scale)
    gap = 36
    total = 3 * bw + 2 * gap
    x = (W - total) // 2
    for b in bags:
        b = b.resize((bw, bh), Image.LANCZOS)
        s = shadow.resize((round(bw * 1.15), round(shadow.height * scale)), Image.LANCZOS)
        canvas.alpha_composite(s, (x + (bw - s.width) // 2 + 6, surface - s.height // 2 - 2))
        # The cream bag's alpha runs to row 338 of 340; stand its foot on the surface.
        canvas.alpha_composite(b, (x, surface - round(338 * scale)))
        x += bw + gap
    canvas.alpha_composite(front, (-4, top + back.height - 2))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert('RGB').save(out_path, 'WEBP', quality=84, method=6)
    print(f'{out_path}  {out_path.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
