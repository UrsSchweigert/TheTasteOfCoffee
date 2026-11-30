# M2-T80: the function icons. Cuts the model-drawn icons out of the 2 by 2 sheets (out/sheet*-a.jpg, flat dark
# brown background) and draws the geometric ones (share, sign out, the cloud with an issue, play, stop, reset, the
# clear cross, the badge of "delete account") as 4x vector shapes; derives the filled star (the bookmark is the model's filled one, unchanged).
# One colour (cream) at 256x256 RGBA with a transparent background; the app draws them as templates in the colour
# of the control they sit on. Writes final2/icons80/.
# Usage: python3 scripts/art/icons80.py <work dir>
import sys, os, math
from PIL import Image, ImageDraw, ImageFilter, ImageChops, ImageOps
import numpy as np
os.chdir(sys.argv[1])
os.makedirs('final2/icons80', exist_ok=True)
CREAM = (0xF3, 0xE3, 0xC8)
S = 1024; SW = 40
BG = np.array([0x2A, 0x18, 0x10], dtype=float)

def new(): return Image.new('L', (S, S), 0)
def line(d, pts, w=SW):
    for a, b in zip(pts, pts[1:]): d.line([a, b], fill=255, width=w)
    for p in pts: d.ellipse((p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2), fill=255)
def outline(mask, w=SW):
    return ImageChops.subtract(mask, mask.filter(ImageFilter.MinFilter(int(w) | 1)))
def fit(mask, margin=70):
    bb = mask.getbbox(); c = mask.crop(bb); sc = (S - 2 * margin) / max(c.size)
    c = c.resize((max(1, round(c.width * sc)), max(1, round(c.height * sc))), Image.LANCZOS)
    o = new(); o.paste(c, ((S - c.width) // 2, (S - c.height) // 2)); return o
def save(mask, name):
    m = mask.filter(ImageFilter.GaussianBlur(1.2)).resize((256, 256), Image.LANCZOS)
    im = Image.new('RGBA', (256, 256), CREAM + (0,)); im.putalpha(m); im.save(f'final2/icons80/{name}.png', optimize=True)

def cut(sheet, quad):
    """The mask (1024 px, flat background to 0, cream to 255) of one quarter of a sheet, centred in its quarter box."""
    im = Image.open(f'out/{sheet}-a.jpg').convert('RGB')
    x, y = (quad % 2) * 512, (quad // 2) * 512
    a = np.asarray(im.crop((x, y, x + 512, y + 512)), dtype=float)
    v = (a[:, :, 0] - BG[0]) / (CREAM[0] - BG[0])
    v = np.clip((v - 0.12) / 0.7, 0, 1)
    m = Image.fromarray((v * 255).astype('uint8')).resize((S, S), Image.LANCZOS)
    return m
def filled(mask):
    """The shape with its inside filled."""
    b = mask.point(lambda v: 255 if v > 128 else 0)
    pad = ImageOps.expand(b, 1, fill=0)
    inv = ImageChops.invert(pad); ImageDraw.floodfill(inv, (0, 0), 0)  # inv keeps only the holes
    holes = inv.crop((1, 1, S + 1, S + 1))
    # the flood fill from (0,0) removed the outside; what remains in inv is the holes (white) and the shape (black)
    return ImageChops.lighter(b, holes)

# ---- model-drawn
for name, (sheet, quad) in {
    'lock': ('sheet1', 1), 'warning': ('sheet1', 2), 'trash': ('sheet1', 3),
    'group': ('sheet2', 2), 'list': ('sheet6', 1), 'star': ('sheet3', 0), 'clock': ('sheet3', 3),
    'seal': ('sheet5', 3), 'hourglass': ('sheet4', 1), 'hand': ('sheet4', 2), 'cloud-slash': ('sheet4', 3),
}.items():
    save(fit(cut(sheet, quad)), name)
star = fit(cut('sheet3', 0)); save(fit(filled(star)), 'star-fill')
bm = fit(cut('sheet6', 0)); save(bm, 'bookmark-fill')  # (an outline bookmark was drawn too and not shipped: the swipe action keeps the system symbol)

# ---- delete account: the model's person (sheet2 top right) with a drawn cross badge at the lower right
person = fit(cut('sheet2', 1), 140)
bx, by, br = 700, 700, 190
d = ImageDraw.Draw(person); d.ellipse((bx - br - 50, by - br - 50, bx + br + 50, by + br + 50), fill=0)
badge = new(); db = ImageDraw.Draw(badge)
db.ellipse((bx - br, by - br, bx + br, by + br), outline=255, width=SW)
k = 85; line(db, [(bx - k, by - k), (bx + k, by + k)], SW); line(db, [(bx + k, by - k), (bx - k, by + k)], SW)
save(fit(ImageChops.lighter(person, badge), 70), 'delete-account')

# ---- share: an open tray and an arrow rising out of it
m = new(); d = ImageDraw.Draw(m)
line(d, [(330, 430), (200, 430), (200, 880), (824, 880), (824, 430), (694, 430)])
line(d, [(512, 640), (512, 130)]); line(d, [(512, 130), (370, 270)]); line(d, [(512, 130), (654, 270)])
save(fit(m), 'share')
# ---- sign out: a bracket open on the right and an arrow going out
m = new(); d = ImageDraw.Draw(m)
line(d, [(480, 160), (190, 160), (190, 864), (480, 864)])
line(d, [(380, 512), (860, 512)]); line(d, [(860, 512), (720, 372)]); line(d, [(860, 512), (720, 652)])
save(fit(m), 'sign-out')
# ---- cloud with an issue: a cloud outline with an exclamation mark
def cloud():
    c = new(); d = ImageDraw.Draw(c)
    for (cx, cy, r) in ((330, 600, 190), (520, 460, 250), (720, 580, 200)): d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    d.rounded_rectangle((170, 560, 880, 790), radius=115, fill=255)
    return c.filter(ImageFilter.GaussianBlur(10)).point(lambda v: 255 if v > 128 else 0)
c = cloud(); o = outline(c, SW); d = ImageDraw.Draw(o)
line(d, [(520, 450), (520, 600)], 52); d.ellipse((520 - 30, 690 - 30, 520 + 30, 690 + 30), fill=255)
save(fit(o), 'cloud-issue')
# ---- play, stop, reset, clear cross
m = new(); d = ImageDraw.Draw(m)
tri = new(); ImageDraw.Draw(tri).polygon([(280, 160), (280, 864), (820, 512)], fill=255)
tri = tri.filter(ImageFilter.GaussianBlur(22)).point(lambda v: 255 if v > 128 else 0)
save(fit(tri, 110), 'play')
sq = new(); ImageDraw.Draw(sq).rounded_rectangle((200, 200, 824, 824), radius=90, fill=255); save(fit(sq, 140), 'stop')
m = new(); d = ImageDraw.Draw(m)
# a clockwise arrow (arc with an arrow head at its end), mirrored left to right: counterclockwise, "reset"
R = 340; ca = math.radians(300)
d.arc((512 - R, 512 - R, 512 + R, 512 + R), start=40, end=300, fill=255, width=SW + 6)
ex, ey = 512 + R * math.cos(ca), 512 + R * math.sin(ca)
tx, ty = -math.sin(ca), math.cos(ca); nx, ny = math.cos(ca), math.sin(ca); th = math.radians(42); L = 190
for sgn in (1, -1):
    wx = ex + (-tx * math.cos(th) + sgn * nx * math.sin(th)) * L; wy = ey + (-ty * math.cos(th) + sgn * ny * math.sin(th)) * L
    line(d, [(wx, wy), (ex, ey)], SW + 6)
save(fit(ImageOps.mirror(m)), 'reset')
m = new(); d = ImageDraw.Draw(m)
d.ellipse((120, 120, 904, 904), outline=255, width=SW)
k = 150; line(d, [(512 - k, 512 - k), (512 + k, 512 + k)], SW); line(d, [(512 + k, 512 - k), (512 - k, 512 + k)], SW)
save(fit(m, 60), 'clear')
print(sorted(os.listdir('final2/icons80')))
