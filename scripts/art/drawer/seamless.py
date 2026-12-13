#!/usr/bin/env python3
"""Makes a texture tile seamless (M14-T69, the brew drawer's wood; needs Pillow and NumPy).

Usage: python3 seamless.py <in.jpg> <out.png>

On each axis the picture is cross-faded with a copy rolled by half its size: the middle keeps the original, the
edges take the copy, whose own wrap-around lies in the middle of the original. Prints, per axis, the mean difference
across the wrap-around and between two neighbouring inner pixels; the two should be of the same order.
"""
import sys

import numpy as np
from PIL import Image


def fix_axis(img, axis):
    n = img.shape[axis]
    rolled = np.roll(img, n // 2, axis=axis)
    x = np.arange(n, dtype=np.float64)
    d = np.abs(x - n / 2) / (n / 2)              # 0 in the middle, 1 at the edges
    m = 0.5 * (1 + np.cos(np.pi * d))            # 1 in the middle (original), 0 at the edges (copy)
    shape = [1, 1, 1]
    shape[axis] = n
    m = m.reshape(shape)
    return img * m + rolled * (1 - m)


def main(src, dst):
    a = np.asarray(Image.open(src).convert('RGB')).astype(np.float64)
    t = fix_axis(fix_axis(a, 0), 1)
    for axis in (0, 1):
        wrap = np.abs(np.take(t, 0, axis=axis) - np.take(t, -1, axis=axis)).mean()
        inner = np.abs(np.take(t, 10, axis=axis) - np.take(t, 11, axis=axis)).mean()
        print('axis', axis, 'wrap', round(float(wrap), 2), 'inner', round(float(inner), 2))
    Image.fromarray(np.clip(t, 0, 255).astype(np.uint8)).save(dst)
    print('wrote', dst)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], sys.argv[2])
