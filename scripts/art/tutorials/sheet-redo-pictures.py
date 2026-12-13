"""Contact sheets for the redo of the weak pictures (M10-T81, 2026-12-13).

python3 scripts/art/tutorials/sheet-redo-pictures.py <ai dir> [--methods a,b]
<ai dir> = tutorial-step-pictures-ai: reads <ai>/<method>/<step>.jpg (old set), <ai>/new-steps/<method>/<step>.jpg (new set),
<ai>/new-heroes/<method>/pick.jpg (new hero), writes <ai>/sheets-new/<method>.png (new hero, then each step old over new) and <ai>/overview-new.png.
"""
import os, sys, textwrap
import json
from PIL import Image, ImageDraw, ImageFont

repo = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
ai = sys.argv[1]
only = sys.argv[sys.argv.index('--methods') + 1].split(',') if '--methods' in sys.argv else None
tut = json.load(open(f'{repo}/contracts/reference/tutorials.v1.json'))['tutorials']
txt = json.load(open(f'{repo}/contracts/reference/tutorial-texts.v1.json'))['en']
heroes = json.load(open(f'{repo}/scripts/art/tutorials/heroes.v1.json'))['heroes']
font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 16)
os.makedirs(f'{ai}/sheets-new', exist_ok=True)
W, H = 360, 270
new_dir = f'{ai}/new-steps'
methods = [m for m in tut if os.path.isdir(f'{new_dir}/{m}') and (not only or m in only)]

def newp(m, s):
    p = f'{new_dir}/{m}/{s}.jpg'
    return p if os.path.exists(p) else None

def hero_new(m):
    p = f'{ai}/new-heroes/{m}/pick.jpg'
    return p if os.path.exists(p) else None

for m in methods:
    steps = tut[m]
    cols = 4
    items = []
    h = hero_new(m)
    if h: items.append((f'NEW HERO ({heroes[m]})', h, f'{ai}/{m}/{heroes[m]}.jpg'))
    for i, s in enumerate(steps, 1):
        n = newp(m, s['id'])
        if s['id'] == heroes[m] and h: continue
        items.append((f"{i}. {txt[m + '.' + s['id']]}" + ('' if n else ' (unchanged)'), n or f'{ai}/{m}/{s["id"]}.jpg', f'{ai}/{m}/{s["id"]}.jpg'))
    rows = (len(items) + cols - 1) // cols
    CH = 70
    im = Image.new('RGB', (cols * W, rows * (2 * H + CH)), '#2A1810')
    d = ImageDraw.Draw(im)
    for n, (cap, f, old) in enumerate(items):
        x, y = (n % cols) * W, (n // cols) * (2 * H + CH)
        im.paste(Image.open(old).convert('RGB').resize((W - 8, H - 8)), (x + 4, y + 4))
        im.paste(Image.open(f).convert('RGB').resize((W - 8, H - 8)), (x + 4, y + H + 4))
        d.text((x + 8, y + 8), 'old', fill='white', font=font)
        d.text((x + 8, y + H + 8), 'new', fill='white', font=font)
        d.multiline_text((x + 8, y + 2 * H), '\n'.join(textwrap.wrap(cap, 44)[:3]), fill='#F3E3C8', font=font)
    im.save(f'{ai}/sheets-new/{m}.png')

# overview: per redone method two rows, old above new (new hero first in the new row where there is one)
tw, th = 200, 150
maxn = max(len(tut[m]) for m in methods) + 1
ov = Image.new('RGB', (130 + maxn * tw, len(methods) * 2 * th + 10), '#2A1810')
d = ImageDraw.Draw(ov)
for r, m in enumerate(methods):
    y0 = r * 2 * th
    d.text((6, y0 + 8), m, fill='#F3E3C8', font=font)
    d.text((6, y0 + 30), 'old', fill='#F3E3C8', font=font)
    d.text((6, y0 + th + 8), 'new', fill='#F3E3C8', font=font)
    for c, s in enumerate(tut[m]):
        o = Image.open(f'{ai}/{m}/{s["id"]}.jpg').convert('RGB').resize((tw - 4, th - 4))
        ov.paste(o, (130 + c * tw, y0 + 2))
        n = newp(m, s['id'])
        if s['id'] == heroes[m] and hero_new(m): n = hero_new(m)
        pic = Image.open(n or f'{ai}/{m}/{s["id"]}.jpg').convert('RGB').resize((tw - 4, th - 4))
        ov.paste(pic, (130 + c * tw, y0 + th + 2))
        if not n: d.rectangle((130 + c * tw, y0 + th + 2, 130 + c * tw + 40, y0 + th + 20), fill='#2A1810'); d.text((132 + c * tw, y0 + th + 3), 'same', fill='white', font=font)
ov.save(f'{ai}/overview-new.png')
