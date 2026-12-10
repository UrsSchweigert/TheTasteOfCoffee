"""Finish the signature pictures.

  python3 scripts/art-site/finish-signature.py <work dir> <out dir>
      for every picture in <work dir>: <out dir>/signature-N.png (transparent, white strokes, cropped, max 1200 px wide)
      and <out dir>/contact-sheet.png (labelled 1..6 on dark brown #3E271B)
  python3 scripts/art-site/finish-signature.py <work dir> <out dir> --pick N
      writes site/assets/brand/mokiva-signature.png and .webp (under 60 KB) from the chosen one
      (--brand <dir> changes the target folder; used by the tests)
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

BROWN = (0x3E, 0x27, 0x1B)
MAX_W = 1200
MARGIN = 24
HERE = os.path.dirname(os.path.abspath(__file__))
BRAND = os.path.normpath(os.path.join(HERE, '..', '..', 'site', 'assets', 'brand'))


def to_alpha(im):
    """White strokes; luminance becomes alpha through a gentle curve (black background to 0, soft edge kept)."""
    lum = im.convert('L')
    lut = [round(255 * min(1.0, max(0.0, (v - 12) / 200.0)) ** 0.85) for v in range(256)]
    out = Image.new('RGBA', im.size, (255, 255, 255, 0))
    out.putalpha(lum.point(lut))
    return out


def finish(im):
    out = to_alpha(im)
    box = out.getchannel('A').point(lambda v: 255 if v > 24 else 0).getbbox()
    if box is None:
        raise ValueError('no ink found')
    l, t, r, b = box
    out = out.crop((max(0, l - MARGIN), max(0, t - MARGIN), min(out.width, r + MARGIN), min(out.height, b + MARGIN)))
    if out.width > MAX_W:
        out = out.resize((MAX_W, max(1, round(out.height * MAX_W / out.width))), Image.LANCZOS)
    return out


def sources(src):
    return sorted(f for f in os.listdir(src) if f.startswith('signature-') and f.lower().endswith(('.png', '.jpg')))


def contact_sheet(items, path, cell=(600, 260)):
    cols = 2
    rows = (len(items) + cols - 1) // cols
    pad = 20
    sheet = Image.new('RGB', (cols * cell[0] + (cols + 1) * pad, rows * cell[1] + (rows + 1) * pad), BROWN)
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.load_default(size=28)
    except TypeError:
        font = ImageFont.load_default()
    for i, im in enumerate(items):
        x = pad + (i % cols) * (cell[0] + pad)
        y = pad + (i // cols) * (cell[1] + pad)
        t = im.copy()
        t.thumbnail((cell[0] - 20, cell[1] - 20), Image.LANCZOS)
        sheet.paste(t, (x + (cell[0] - t.width) // 2, y + (cell[1] - t.height) // 2), t)
        d.text((x + 8, y + 4), str(i + 1), fill=(255, 255, 255), font=font)
    sheet.save(path)


def pick(out_dir, n, brand):
    src = os.path.join(out_dir, f'signature-{n}.png')
    if not os.path.exists(src):
        raise SystemExit(f'no {src}; run the finishing step first')
    im = Image.open(src).convert('RGBA')
    os.makedirs(brand, exist_ok=True)
    png = os.path.join(brand, 'mokiva-signature.png')
    im.save(png, optimize=True)
    webp = os.path.join(brand, 'mokiva-signature.webp')
    while True:
        for q in (90, 80, 70, 60, 50, 40):
            im.save(webp, 'WEBP', quality=q, method=6)
            if os.path.getsize(webp) < 60_000:
                break
        if os.path.getsize(webp) < 60_000 or im.width < 300:
            break
        im = im.resize((round(im.width * 0.85), max(1, round(im.height * 0.85))), Image.LANCZOS)
    print(png, webp, os.path.getsize(webp))


def main(argv):
    pos, n, brand = [], None, BRAND
    i = 0
    while i < len(argv):
        if argv[i] == '--pick':
            n = int(argv[i + 1])
            i += 2
        elif argv[i] == '--brand':
            brand = argv[i + 1]
            i += 2
        else:
            pos.append(argv[i])
            i += 1
    if len(pos) != 2:
        raise SystemExit(__doc__)
    src, dst = pos
    if n is not None:
        return pick(dst, n, brand)
    os.makedirs(dst, exist_ok=True)
    done = []
    for k, f in enumerate(sources(src), 1):
        im = finish(Image.open(os.path.join(src, f)).convert('RGB'))
        out = os.path.join(dst, f'signature-{k}.png')
        im.save(out, optimize=True)
        done.append(im)
        print(out, im.size)
    if not done:
        raise SystemExit('no signature pictures found')
    sheet = os.path.join(dst, 'contact-sheet.png')
    contact_sheet(done, sheet)
    print(sheet)


if __name__ == '__main__':
    main(sys.argv[1:])
