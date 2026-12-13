#!/usr/bin/env bash
# The brew drawer's wood (M14-T69, ADR 0032 addendum 2026-12-13): three candidates with fal-ai/flux/dev, then the chosen
# one is made seamless (seamless.py). Usage:
#   FAL_KEY=... ART_DIR=<empty work dir> scripts/art/drawer/make-drawer-wood.sh
# The key comes from FAL_KEY only (or a proxy that adds it, as in scripts/art/README.md); it is never printed or written.
# The chosen candidate is passed as the second argument to seamless.py (see scripts/art/README.md).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
run="$here/../run.sh"
: "${ART_DIR:?set ART_DIR to an empty work directory}"
export ART_DIR
size='{"image_size":{"width":1024,"height":1024},"num_inference_steps":28}'
"$run" fal-ai/flux/dev wood-a 0.03 - 9701 "seamless tileable texture of dark roasted wood, espresso brown oak planks with fine straight grain, subtle wear and a soft satin sheen, top-down flat view, even lighting, no objects, no text, no nails, full frame" "$size"
"$run" fal-ai/flux/dev wood-b 0.03 - 9702 "seamless tileable texture of very dark wood boards, close-up of dark roast coffee brown oak, fine grain lines with gentle variation in tone, flat even lighting, straight front view of the boards, no objects, no text, full frame" "$size"
"$run" fal-ai/flux/dev wood-c 0.03 - 9703 "seamless tileable dark walnut wood veneer texture, espresso brown with faint warm amber highlights in the grain, fine parallel grain, matte finish, flat top-down, no objects, no text, full frame" "$size"
echo "Candidates in $ART_DIR/out. Contact sheet: look at them, pick one, then:"
echo "  python3 $here/seamless.py \$ART_DIR/out/wood-b.jpg \$ART_DIR/drawer-wood.png"
echo "  and save the result as ios/Cupmark/Assets.xcassets/DrawerWood.imageset/drawer-wood.jpg (quality 90)."
