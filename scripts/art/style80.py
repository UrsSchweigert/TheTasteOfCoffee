# M2-T80: the style reference for the function icon sheets: four existing icons (gear, bean, gallery, bars; cream
# line art, one stroke width) on the flat dark brown #2A1810 background, 1024x1024. Written to <work dir>/style.png.
# Usage: python3 scripts/art/style80.py <work dir>
import os, sys
from PIL import Image
work = sys.argv[1]
cat = os.path.join(os.path.dirname(__file__), '..', '..', 'ios', 'Cupmark', 'Assets.xcassets')
names = [('IconSettings', 'icon-settings.png'), ('IconBeanCream', 'icon-bean-cream.png'), ('IconGallery', 'icon-gallery.png'), ('IconStatisticsCream', 'icon-statistics-cream.png')]
sheet = Image.new('RGB', (1024, 1024), (0x2A, 0x18, 0x10))
for i, (n, f) in enumerate(names):
    im = Image.open(os.path.join(cat, n + '.imageset', f)).convert('RGBA').resize((384, 384), Image.LANCZOS)
    sheet.paste(im, (64 + i % 2 * 512, 64 + i // 2 * 512), im)
sheet.save(os.path.join(work, 'style.png'))
