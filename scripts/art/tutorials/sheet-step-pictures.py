"""Contact sheets for the step pictures (M10-T81). One PNG per method (hero first, then the steps with number and English text) and an overview.

python3 scripts/art/tutorials/sheet-step-pictures.py <work dir with state.json> <sheets out dir> [--final <final dir>]
With --final the sheets show the finalized JPEGs, otherwise the newest candidates from state.json.
"""
import json, os, sys, textwrap
from PIL import Image, ImageDraw, ImageFont

repo = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
work, out = sys.argv[1], sys.argv[2]
final = sys.argv[sys.argv.index('--final') + 1] if '--final' in sys.argv else None
os.makedirs(out, exist_ok=True)
tut = json.load(open(f'{repo}/contracts/reference/tutorials.v1.json'))['tutorials']
txt = json.load(open(f'{repo}/contracts/reference/tutorial-texts.v1.json'))['en']
heroes = json.load(open(f'{repo}/scripts/art/tutorials/heroes.v1.json'))['heroes']
st = json.load(open(f'{work}/state.json'))
font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 16)
W, H, CH, cols = 480, 360, 110, 4

def path_of(m, s):
    return f'{final}/{m}/{s}.jpg' if final else st[m][s]['file']

def sheet(m, tag):
    items = [(f'Hero: {heroes[m]}', path_of(m, heroes[m]))]
    for i, s in enumerate(tut[m], 1):
        items.append((f"{i}. {txt[m + '.' + s['id']]}", path_of(m, s['id'])))
    rows = (len(items) + cols - 1) // cols
    im = Image.new('RGB', (cols * W, rows * (H + CH)), '#2A1810')
    d = ImageDraw.Draw(im)
    for n, (cap, f) in enumerate(items):
        x, y = (n % cols) * W, (n // cols) * (H + CH)
        im.paste(Image.open(f).convert('RGB').resize((W - 10, H - 10)), (x + 5, y + 5))
        d.multiline_text((x + 8, y + H), '\n'.join(textwrap.wrap(cap, 48)[:4]), fill='#F3E3C8', font=font)
    im.save(f'{out}/{m}{tag}.png')

tag = '' if final else '_candidates'
for m in tut:
    sheet(m, tag)
# overview: every picture of every method, small, one row per method
tw, th = 240, 180
maxn = max(len(v) for v in tut.values())
ov = Image.new('RGB', (110 + maxn * tw, len(tut) * th), '#2A1810')
d = ImageDraw.Draw(ov)
for r, m in enumerate(tut):
    d.text((6, r * th + 8), m, fill='#F3E3C8', font=font)
    for c, s in enumerate(tut[m]):
        ov.paste(Image.open(path_of(m, s['id'])).convert('RGB').resize((tw - 4, th - 4)), (110 + c * tw, r * th + 2))
ov.save(f'{out}/overview{tag}.png')
