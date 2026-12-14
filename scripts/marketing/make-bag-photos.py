#!/usr/bin/env python3
"""Front photos of three made-up coffee bags for the marketing screenshots (Debug only, ADR 0091).

Usage: python3 scripts/marketing/make-bag-photos.py <motif dir> [out dir]
  <motif dir> holds motif1.jpg, motif2.jpg, motif3.jpg: one-colour ink drawings made with fal-ai/flux/schnell
  (768x768, 4 steps, seeds 5101 to 5103; prompts in scripts/marketing/bags/README.md).
  out dir defaults to scripts/marketing/bags/.

The roasters and coffees are made up; no real brand, mark or person. The package fills the middle of the picture
(10 % margin left and right, 8 % top and bottom), where the UI-test stand-in for Vision says the package is, and the
two lines of large print sit where it says the words are, so the app cuts the front as it does from a real photo.
"""
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

W, H = 900, 1200
PACK = (90, 96, 810, 1104)
FUTURA = '/System/Library/Fonts/Supplemental/Futura.ttc'
DIDOT = '/System/Library/Fonts/Supplemental/Didot.ttc'
AVENIR = '/System/Library/Fonts/Avenir Next.ttc'

BAGS = [
    # file, bag colour, ink, second ink, roaster (two lines), coffee, small line, motif, wordmark font
    ('bag1.jpg', (184, 140, 94), (58, 36, 20), (122, 62, 30), ('HOLLOWPINE', 'ROASTERS'), 'Sunrise Ridge', 'FILTER  ·  LIGHT ROAST', 'motif1.jpg', (FUTURA, 4)),
    ('bag2.jpg', (30, 29, 28), (232, 217, 189), (201, 164, 106), ('KESTRELFIELD', 'COFFEE'), 'Night Orchard', 'ESPRESSO  ·  MEDIUM ROAST', 'motif2.jpg', (DIDOT, 0)),
    ('bag3.jpg', (172, 84, 56), (243, 230, 208), (243, 230, 208), ('VELMORA', 'ROASTERY'), 'Copper Bloom', 'SINGLE ORIGIN  ·  SMALL LOT', 'motif3.jpg', (AVENIR, 5)),
]


def font(path, size, index=0):
    return ImageFont.truetype(path, size, index=index)


def centred(draw, y, text, f, fill, spacing=0):
    if spacing:
        widths = [draw.textlength(c, font=f) for c in text]
        total = sum(widths) + spacing * (len(text) - 1)
        x = (W - total) / 2
        for c, w in zip(text, widths):
            draw.text((x, y), c, font=f, fill=fill)
            x += w + spacing
    else:
        draw.text(((W - draw.textlength(text, font=f)) / 2, y), text, font=f, fill=fill)


def paper(colour, seed):
    rnd = random.Random(seed)
    base = Image.new('RGB', (W, H), colour)
    noise = Image.effect_noise((W, H), 18).filter(ImageFilter.GaussianBlur(0.6))
    fibres = Image.new('L', (W, H), 128)
    d = ImageDraw.Draw(fibres)
    for _ in range(900):
        x, y = rnd.randrange(W), rnd.randrange(H)
        d.line((x, y, x + rnd.randrange(-14, 14), y + rnd.randrange(-3, 3)), fill=rnd.choice((110, 150)), width=1)
    grain = Image.blend(noise, fibres, 0.5)
    return Image.blend(base, Image.merge('RGB', [Image.eval(grain, lambda v, c=c: max(0, min(255, c + (v - 128) // 4))) for c in colour]), 0.9)


# A stray mark of a drawing, painted out before use: (left, top, right, bottom) in fractions of the drawing.
ERASE = {'motif2.jpg': (0.58, 0.40, 0.78, 0.52)}


def ink_mask(path, box):
    """The dark strokes of the motif as a mask, fitted into box (w, h)."""
    im = ImageOps.grayscale(Image.open(path))
    w, h = im.size
    if path.name in ERASE:
        l, t, r, b = ERASE[path.name]
        ImageDraw.Draw(im).rectangle((l * w, t * h, r * w, b * h), fill=255)
    # Drop the outer border (a stray mark in a corner) and keep the drawing.
    im = im.crop((int(w * 0.04), int(h * 0.04), int(w * 0.9), int(h * 0.9)))
    mask = ImageOps.invert(im).point(lambda v: 0 if v < 60 else min(255, (v - 60) * 2))
    bbox = mask.getbbox()
    mask = mask.crop(bbox)
    mask.thumbnail(box, Image.LANCZOS)
    return mask


def make(motifs, out, spec, seed):
    name, colour, ink, ink2, roaster, coffee, small, motif, (wfont, windex) = spec
    pic = Image.new('RGB', (W, H), (233, 230, 225))
    bag = paper(colour, seed)
    m = Image.new('L', (W, H), 0)
    ImageDraw.Draw(m).rectangle(PACK, fill=255)
    pic.paste(bag, (0, 0), m)
    d = ImageDraw.Draw(pic)
    # Wordmark: the large words at y 0.40 to 0.48 and 0.54 to 0.59 of the picture are where the stand-in says they are,
    # so here the coffee's name and the roaster carry the big print; the motif sits above.
    mm = ink_mask(motifs / motif, (340, 235))
    layer = Image.new('RGB', mm.size, ink2 if name != 'bag1.jpg' else ink)
    pic.paste(layer, ((W - mm.size[0]) // 2, 255 + (235 - mm.size[1]) // 2), mm)
    big = font(wfont, 74, windex)
    centred(d, 515, roaster[0], big, ink, spacing=6)
    centred(d, 603, roaster[1], font(wfont, 40, windex), ink, spacing=14)
    d.line((W / 2 - 90, 676, W / 2 + 90, 676), fill=ink2, width=3)
    centred(d, 700, coffee, font(DIDOT, 70, 2 if name == 'bag2.jpg' else 0), ink)
    centred(d, 798, small, font(AVENIR, 26, 0), ink2, spacing=2)
    centred(d, 1010, 'NET WT 250 g', font(AVENIR, 22, 0), ink, spacing=3)
    pic.save(out / name, quality=86)


def main():
    motifs = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent / 'bags'
    out.mkdir(parents=True, exist_ok=True)
    for i, spec in enumerate(BAGS):
        make(motifs, out, spec, 900 + i)


if __name__ == '__main__':
    main()
