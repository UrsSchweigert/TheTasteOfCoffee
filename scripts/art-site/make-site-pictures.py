"""Pictures of the companion site that reuse art the project already owns (no model call):
    python3 scripts/art-site/make-site-pictures.py            # writes site/assets/art/*.webp

- method-<method>.webp, weigh-dose.webp: tutorial step pictures of the app (ios/Cupmark/Assets.xcassets/tutorial_*.imageset,
  HEIC, read with sips, so this runs on a Mac), 800x600.
- roast-<name>.webp: four of the app's roasting close-ups (NearbyRoast<NN>.imageset), 640x320.
- roastery.webp, cafe-phone.webp: 4:3 crops (hands only, no face) of the two promo photographs that site/assets/bg holds as
  duotones; the colour originals are read from the git history (the commit before the one that removed site/assets/promo).
Every file is webp under 200 KB."""
import io
import os
import subprocess
import sys
import tempfile

from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ASSETS = os.path.join(ROOT, 'ios', 'Cupmark', 'Assets.xcassets')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'site', 'assets', 'art')
PROMO_COMMIT = '707e2cdfa^'

# site name -> tutorial step picture (the hero step of each method, see art/tutorials/README.md)
STEPS = {
    'method-fully-automatic': 'fully_automatic_start_brew',
    'method-pod-machine': 'pod_machine_insert_pod',
    'method-espresso': 'espresso_pull_shot',
    'method-moka-pot': 'moka_pot_watch_flow',
    'method-v60': 'v60_pour_slowly',
    'method-kalita': 'kalita_pour_in_rounds',
    'method-chemex': 'chemex_pour_slowly',
    'method-batch-filter': 'batch_filter_wait_for_brew',
    'method-french-press': 'french_press_press_down',
    'method-aeropress': 'aeropress_press_gently',
    'method-cold-brew': 'cold_brew_steep',
    'method-cezve': 'cezve_watch_foam',
    'method-siphon': 'siphon_draw_down',
    'weigh-dose': 'espresso_weigh_dose',
}
ROASTS = {'roast-steam': 14, 'roast-scoop': 19, 'roast-crates': 38, 'roast-cup': 42}
# name -> (file in the old promo folder, top edge of the 1152x864 crop)
PROMO = {'roastery': ('roastery.jpg', 330), 'cafe-phone': ('cafe-phone.jpg', 400)}


def save(im, name):
    out = os.path.join(OUT, name + '.webp')
    for q in (80, 72, 64, 56):
        im.save(out, 'WEBP', quality=q, method=6)
        if os.path.getsize(out) < 200_000:
            break
    print(out, im.size, os.path.getsize(out))


os.makedirs(OUT, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    for name, step in STEPS.items():
        png = os.path.join(tmp, step + '.png')
        heic = os.path.join(ASSETS, f'tutorial_{step}.imageset', f'tutorial_{step}.heic')
        subprocess.run(['sips', '-s', 'format', 'png', heic, '--out', png], check=True, capture_output=True)
        save(Image.open(png).convert('RGB').resize((800, 600), Image.LANCZOS), name)
for name, n in ROASTS.items():
    save(Image.open(os.path.join(ASSETS, f'NearbyRoast{n:02d}.imageset', f'nearby-roast-{n:02d}.jpg')).convert('RGB'), name)
for name, (src, top) in PROMO.items():
    raw = subprocess.run(['git', '-C', ROOT, 'show', f'{PROMO_COMMIT}:site/assets/promo/{src}'], check=True, capture_output=True).stdout
    im = Image.open(io.BytesIO(raw)).convert('RGB')
    save(im.crop((0, top, im.width, top + im.width * 3 // 4)).resize((800, 600), Image.LANCZOS), name)
