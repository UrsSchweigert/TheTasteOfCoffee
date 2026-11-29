# Flattens the shading of the amber pill (M2-T59) so dark espresso text (#2A1810) reaches at least 4.5:1 on
# every opaque pixel: each pixel is blended 50 % towards a lighter amber, alpha untouched. The original was
# only 2.4:1 on its darkest edge. Prints the worst-pixel contrast before and after.
# Usage: python3 scripts/art/flatten_amber.py <in.png> <out.png>   (run on the generated pill, not on its own output)
import sys
from PIL import Image
import numpy as np

TARGET = np.array((250, 190, 90), float)  # lighter amber
AMOUNT = 0.5
ESPRESSO = (0x2A, 0x18, 0x10)


def lum(c):
    c = np.asarray(c, float) / 255
    c = np.where(c <= 0.03928, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]


def worst(rgb, alpha):
    low = lum(rgb[alpha >= 250]).min()
    return (lum(ESPRESSO) + 0.05) / (low + 0.05) if low < lum(ESPRESSO) else (low + 0.05) / (lum(ESPRESSO) + 0.05)


src, dst = sys.argv[1], sys.argv[2]
a = np.array(Image.open(src).convert('RGBA')).astype(float)
print('before: worst espresso contrast %.2f' % worst(a[..., :3], a[..., 3]))
a[..., :3] = a[..., :3] * (1 - AMOUNT) + TARGET * AMOUNT
print('after: worst espresso contrast %.2f' % worst(a[..., :3], a[..., 3]))
Image.fromarray(np.clip(np.rint(a), 0, 255).astype('uint8'), 'RGBA').save(dst, optimize=True)
