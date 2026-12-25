#!/usr/bin/env bash
# Builds Recast Navigation (voxel navmesh build) and Detour (queries) to WebAssembly with Zig's
# bundled clang (no Emscripten, no CMake), the same toolchain as scripts/build-ozz.sh.
#
#   RECAST_SRC=/path/to/recastnavigation scripts/build-recast.sh
#
# Output: assets/wasm/recast.wasm and desktop/ui/engine/wasm/recast.wasm (copied by build-desktop-ui).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RC_SRC="${RECAST_SRC:-$ROOT/vendor/native/recastnavigation}"
ZIG="${ZIG:-python3 -m ziglang}"
BUILD="$ROOT/.build/recast"
mkdir -p "$BUILD/wasm" "$ROOT/assets/wasm"

[ -d "$RC_SRC/Recast/Source" ] || { echo "recast source not found at $RC_SRC (set RECAST_SRC)"; exit 1; }
INC="-I$RC_SRC/Recast/Include -I$RC_SRC/Detour/Include"
FLAGS="-std=c++17 -O2 -fno-exceptions -fno-rtti -DNDEBUG -DRC_DISABLE_ASSERTS"

OBJS=()
for f in "$RC_SRC"/Recast/Source/*.cpp "$RC_SRC"/Detour/Source/*.cpp "$ROOT/native/recast/recast_wasm.cc"; do
  o="$BUILD/wasm/$(echo "$f" | md5sum | cut -c1-12).o"
  if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then
    $ZIG c++ -target wasm32-wasi $FLAGS $INC -c "$f" -o "$o"
  fi
  OBJS+=("$o")
done
$ZIG c++ -target wasm32-wasi $FLAGS -mexec-model=reactor -Wl,--export-dynamic -Wl,--no-entry -Wl,--strip-all -Wl,--gc-sections -Wl,-z,stack-size=8388608 \
  "${OBJS[@]}" -o "$ROOT/assets/wasm/recast.wasm"
echo "wrote assets/wasm/recast.wasm ($(stat -c %s "$ROOT/assets/wasm/recast.wasm") bytes)"
