#!/usr/bin/env bash
# One model call. Usage:
#   ART_DIR=<work dir> scripts/art/run.sh <model> <out-name> <cost> <image-ref|-> <seed> <prompt> [extra-json]
# Writes $ART_DIR/out/<out-name>.<ext> and appends one line to $ART_DIR/log.md.
# image-ref is a file (sent as the reference image) or - for none; extra-json is merged into the
# request, for example '{"aspect_ratio":"9:21"}'. FAL_KEY comes from the environment, or a proxy adds it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="${ART_DIR:?set ART_DIR to the work directory}"
mkdir -p "$dir/out"; cd "$dir"
export NODE_USE_ENV_PROXY=1
model=$1; name=$2; cost=$3; ref=$4; seed=$5; prompt=$6; extra=${7:-}
python3 -I -c "
import json,sys
d={'prompt':sys.argv[1],'seed':int(sys.argv[2])}
if sys.argv[3]!='-': d['image_url']='@'+sys.argv[3]
if sys.argv[4]: d.update(json.loads(sys.argv[4]))
json.dump(d,open('req.json','w'))" "$prompt" "$seed" "$ref" "$extra"
node "$here/fal.mjs" "$model" req.json "out/$name" 2>&1 | grep -v -e UNDICI -e trace-warn || true
echo "- $model | out/$name* | seed $seed | input $ref | ~\$$cost | prompt: $prompt $extra" >> log.md
