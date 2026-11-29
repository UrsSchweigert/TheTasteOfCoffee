# Cuts the two icon references out of the owner's mockup (the cup-shot and add-brew icons) and scales
# them 3x, as the model input for the icon redraw. The boxes were found by matching the first
# round's crops against the mockup.
# Usage: python3 scripts/art/crops.py <mockup image (JPEG or webp)> <work dir>
import os, sys
from PIL import Image
mockup, work = sys.argv[1], sys.argv[2]
os.makedirs(os.path.join(work, 'crops'), exist_ok=True)
im = Image.open(mockup).convert('RGB')
assert im.size == (1116, 2000), im.size
for name, (x, y) in (('cupshot', (110, 715)), ('addbrew', (645, 715))):
    im.crop((x, y, x + 180, y + 170)).resize((540, 510), Image.LANCZOS).save(os.path.join(work, 'crops', name + '.jpg'), quality=92)
