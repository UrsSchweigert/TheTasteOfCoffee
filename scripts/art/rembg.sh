#!/usr/bin/env bash
# Background removal. Usage: ART_DIR=<work dir> scripts/art/rembg.sh <in.jpg> <out-name> [model]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="${ART_DIR:?set ART_DIR to the work directory}"
mkdir -p "$dir/out"; cd "$dir"
export NODE_USE_ENV_PROXY=1
model=${3:-fal-ai/imageutils/rembg}
printf '{"image_url":"@%s"}\n' "$1" > req.json
node "$here/fal.mjs" "$model" req.json "out/$2" 2>&1 | grep -v -e UNDICI -e trace-warn || true
echo "- $model | out/$2* | input $1 | ~\$0.002-0.01 | background removal" >> log.md
