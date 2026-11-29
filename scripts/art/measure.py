# Measures the extreme pixels of the title screen art that `IMAGES` in scripts/check-ios-colours.mjs (and
# `ThemeColourTests`) are written from, straight from the image sets of the asset catalogue, and the
# worst-pixel contrast of the text colours on them. Run it after a picture changes and copy the pixel values
# (one step on the conservative side) into both places.
# Usage: python3 scripts/art/measure.py        (from the repository root; needs Pillow and NumPy)
from PIL import Image
import numpy as np

CATALOGUE = 'ios/Cupmark/Assets.xcassets'
CREAM, ESPRESSO = (0xF3, 0xE3, 0xC8), (0x2A, 0x18, 0x10)


def lum(c):
    c = np.asarray(c, float) / 255
    c = np.where(c <= 0.03928, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]


def contrast(a, b):
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def load(name, file):
    return np.array(Image.open(f'{CATALOGUE}/{name}.imageset/{file}').convert('RGBA')).astype(int)


def extremes(label, pixels, text):
    luminance = lum(pixels)
    darkest, lightest = pixels[luminance.argmin()], pixels[luminance.argmax()]
    worst = min(contrast(lum(text), luminance.min()), contrast(lum(text), luminance.max()))
    print(f'{label}: darkest {darkest.tolist()} lightest {lightest.tolist()} worst contrast with the text {worst:.2f}')


marble = load('TitleMarble', 'title-marble.jpg')[..., :3].reshape(-1, 3)
extremes('marble (whole picture; the plate covers it)', marble, CREAM)
dark = load('TitlePillDark', 'title-pill-dark.png')[20:160, 90:610]
extremes('dark pill, text zone', dark[dark[..., 3] >= 250][:, :3], CREAM)
amber = load('TitlePillAmber', 'title-pill-amber.png')
extremes('amber pill, every opaque pixel', amber[amber[..., 3] >= 250][:, :3], ESPRESSO)
labels = np.concatenate([
    load(f'TitleBag{n}', f'title-bag-{n.lower()}.png')[132:288, 76:208, :3].reshape(-1, 3) for n in ('Kraft', 'Black', 'Cream')
])
extremes('bag labels (76..208 by 132..288)', labels, ESPRESSO)
