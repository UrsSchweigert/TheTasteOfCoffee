"""Finishing steps for the tutorial pictures (M10-T3). Python 3 with Pillow; no network, no key.

  finish.py sheet  <out dir>                      contact-sheet.png from manifest.json
  finish.py finish <out dir> <Assets.xcassets>    long side 800 px, JPEG q78, one Tutorial*.imageset per picture
"""
import json
import os
import sys

from PIL import Image, ImageDraw

LONG_SIDE = 800


def manifest(out):
    with open(os.path.join(out, "manifest.json")) as f:
        return json.load(f)["pictures"]


def sheet(out):
    pics = manifest(out)
    cols, w, h = 4, 320, 240
    rows = max(1, (len(pics) + cols - 1) // cols)
    img = Image.new("RGB", (cols * w, rows * (h + 36)), "#2A1810")
    d = ImageDraw.Draw(img)
    for i, p in enumerate(pics):
        x, y = (i % cols) * w, (i // cols) * (h + 36)
        with Image.open(os.path.join(out, "pictures", p["file"])) as im:
            im = im.convert("RGB")
            im.thumbnail((w - 8, h))
            img.paste(im, (x + 4, y))
        d.text((x + 4, y + h + 4), "%s / %s" % (p["method"], p["step"]), fill="#F3E3C8")
        d.text((x + 4, y + h + 18), p["name"], fill="#F3E3C8")
    img.save(os.path.join(out, "contact-sheet.png"))


def finish(out, assets):
    for p in manifest(out):
        folder = os.path.join(assets, p["asset"] + ".imageset")
        fname = p["name"] + ".jpg"
        with Image.open(os.path.join(out, "pictures", p["file"])) as im:
            im = im.convert("RGB")
            im.thumbnail((LONG_SIDE, LONG_SIDE), Image.LANCZOS)
            os.makedirs(folder, exist_ok=True)
            im.save(os.path.join(folder, fname), "JPEG", quality=78, optimize=True)
        with open(os.path.join(folder, "Contents.json"), "w") as f:
            json.dump({"images": [{"filename": fname, "idiom": "universal"}], "info": {"author": "xcode", "version": 1}}, f, indent=2)
            f.write("\n")
        print("imageset", p["asset"])


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "sheet" and len(sys.argv) == 3:
        sheet(sys.argv[2])
    elif cmd == "finish" and len(sys.argv) == 4:
        finish(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
