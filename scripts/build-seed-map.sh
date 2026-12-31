#!/usr/bin/env bash
# Reproduce the local seed-map engine without distributing Minecraft binaries.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UPSTREAM=b790b76f54fdd3afd1cb99674eb3fea1923a1bd7
: "${WASI_SDK_PATH:?Set WASI_SDK_PATH to a wasi-sdk 27 installation}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone -q https://github.com/FragrantResult186/cubiomes-bedrock.git "$TMP/cubiomes"
git -C "$TMP/cubiomes" checkout -q --detach "$UPSTREAM"
cmp "$TMP/cubiomes/LICENSE" "$ROOT/engine/seed-map/CUBIOMES-LICENSE.txt"
"$WASI_SDK_PATH/bin/clang" -O3 -fwrapv -include limits.h -ffunction-sections -fdata-sections \
  -I"$TMP/cubiomes" -mexec-model=reactor -Wl,--gc-sections -Wl,--strip-all \
  -Wl,--export=studio_seed -Wl,--export=studio_sample -Wl,--export=studio_biomes -Wl,--export=studio_heights \
  "$ROOT/engine/seed-map/studio_biomes.c" "$TMP/cubiomes"/{biomenoise,noise,biomes,layers,mt}.c -lm -o "$TMP/bedrock-biomes.wasm"
mkdir -p "$ROOT/public/seed-map"
cp "$ROOT/engine/seed-map/CUBIOMES-LICENSE.txt" "$ROOT/public/seed-map/CUBIOMES-LICENSE.txt"
gzip -n -9 -c "$TMP/bedrock-biomes.wasm" > "$ROOT/public/seed-map/bedrock-biomes.wasm.gz"
sha256sum "$ROOT/public/seed-map/bedrock-biomes.wasm.gz"
