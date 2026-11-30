# M2-T80: contact sheet of the function icons, read from the asset catalogue: large on espresso, then at 24 pt
# (72 px at 3x) in the three tints they are drawn in: cream on the dark pill, espresso on the amber pill and
# the accent on a cream card. No text in the picture.
# Usage: python3 scripts/art/sheet80.py <output.png> [catalogue dir]
import os, sys
from PIL import Image, ImageDraw
out = sys.argv[1]
cat = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', '..', 'ios', 'Cupmark', 'Assets.xcassets')
NAMES = ['IconShare', 'IconSignOut', 'IconDeleteAccount', 'IconWarning', 'IconLock', 'IconGroup', 'IconPlay', 'IconStop', 'IconReset',
         'IconList', 'IconStar', 'IconStarFill', 'IconBookmark', 'IconBookmarkFill', 'IconTrash', 'IconCloudIssue', 'IconCloudSlash',
         'IconClock', 'IconSeal', 'IconHourglass', 'IconHand', 'IconClear']
ESPRESSO = (0x3A, 0x22, 0x16); CREAM = (0xF3, 0xE3, 0xC8); AMBER_PILL = (0xFA, 0xBE, 0x5A); ACCENT = (0x8A, 0x4A, 0x10); CARD = (0xFB, 0xF5, 0xE9)
def load(n):
    d = os.path.join(cat, n + '.imageset')
    f = [x for x in os.listdir(d) if x.endswith('.png')][0]
    return Image.open(os.path.join(d, f)).convert('RGBA')
def tint(im, rgb):
    t = Image.new('RGBA', im.size, rgb + (255,)); t.putalpha(im.getchannel('A')); return t
cols = 6; cell = 200; rows = -(-len(NAMES) // cols)
W = cols * cell; H = rows * cell + 3 * 110
sheet = Image.new('RGB', (W, H), (0x2A, 0x18, 0x10))
for i, n in enumerate(NAMES):
    im = load(n).resize((170, 170), Image.LANCZOS)
    sheet.paste(im, ((i % cols) * cell + 15, (i // cols) * cell + 15), im)
y = rows * cell
for k, (bg, fg) in enumerate(((ESPRESSO, CREAM), (AMBER_PILL, (0x2A, 0x18, 0x10)), (CARD, ACCENT))):
    ImageDraw.Draw(sheet).rectangle((0, y + k * 110, W, y + k * 110 + 109), fill=bg)
    for i, n in enumerate(NAMES):
        im = tint(load(n), fg).resize((48, 48), Image.LANCZOS)
        sheet.paste(im, (6 + i * 54, y + k * 110 + 31), im)
sheet.save(out, optimize=True)
print(out, sheet.size)
