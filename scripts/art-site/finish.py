"""Finish the site art: python3 scripts/art-site/finish.py <work dir> <site/assets/art>
The wide picture (closing) is 1600 px wide, the others 800 px; webp, quality lowered until each file is under 200 KB."""
import os
import sys

from PIL import Image

src, dst = sys.argv[1:3]
os.makedirs(dst, exist_ok=True)
for f in sorted(os.listdir(src)):
    if not f.lower().endswith(('.png', '.jpg')):
        continue
    name = os.path.splitext(f)[0]
    im = Image.open(os.path.join(src, f)).convert('RGB')
    w = 1600 if name == 'closing' else 800
    if im.width != w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    out = os.path.join(dst, name + '.webp')
    for q in (82, 74, 66, 58, 50, 42):
        im.save(out, 'WEBP', quality=q, method=6)
        if os.path.getsize(out) < 200_000:
            break
    print(out, im.size, os.path.getsize(out))
