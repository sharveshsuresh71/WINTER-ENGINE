#!/usr/bin/env bash
# Builds ozz-animation's runtime to WebAssembly with Zig's bundled clang (no Emscripten needed),
# and builds the native gltf2ozz converter used to turn glTF rigs into .ozz assets.
#
#   OZZ_SRC=/path/to/ozz-animation-master scripts/build-ozz.sh
#
# Outputs: assets/wasm/ozz.wasm, and tools/bin/gltf2ozz (host platform).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OZZ_SRC="${OZZ_SRC:-$ROOT/vendor/native/ozz-animation}"
ZIG="${ZIG:-python3 -m ziglang}"
BUILD="$ROOT/.build/ozz"
mkdir -p "$BUILD/wasm" "$BUILD/host" "$ROOT/assets/wasm" "$ROOT/tools/bin"

[ -d "$OZZ_SRC/include/ozz" ] || { echo "ozz source not found at $OZZ_SRC (set OZZ_SRC)"; exit 1; }
INC="-I$OZZ_SRC/include -I$OZZ_SRC/src"
FLAGS="-std=c++17 -O2 -fno-exceptions -fno-rtti -DNDEBUG"
WASM_FLAGS="-std=c++17 -Os -fno-exceptions -fno-rtti -DNDEBUG"

# 1. WebAssembly runtime: base + animation runtime + geometry runtime + wrapper.
RUNTIME_SRC=$(find "$OZZ_SRC/src/base" "$OZZ_SRC/src/animation/runtime" "$OZZ_SRC/src/geometry/runtime" -name '*.cc' | grep -v -i 'test')
WASM_OBJS=()
for f in $RUNTIME_SRC "$ROOT/native/ozz/ozz_wasm.cc"; do
  o="$BUILD/wasm/$(echo "$f" | md5sum | cut -c1-12).o"
  if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then
    $ZIG c++ -target wasm32-wasi $WASM_FLAGS $INC -c "$f" -o "$o"
  fi
  WASM_OBJS+=("$o")
done
$ZIG c++ -target wasm32-wasi $WASM_FLAGS -mexec-model=reactor -Wl,--export-dynamic -Wl,--no-entry -Wl,--strip-all -Wl,--gc-sections \
  "${WASM_OBJS[@]}" -o "$ROOT/assets/wasm/ozz.wasm"
echo "wrote assets/wasm/ozz.wasm ($(stat -c %s "$ROOT/assets/wasm/ozz.wasm") bytes)"

# 2. Host converter: gltf2ozz (glTF -> .ozz skeleton and animations).
JSON_INC="-I$OZZ_SRC/extern/jsoncpp/dist -I$OZZ_SRC/src/options -I$OZZ_SRC/src/animation/offline/gltf/extern"
HOST_SRC=$(find "$OZZ_SRC/src/base" "$OZZ_SRC/src/animation/runtime" "$OZZ_SRC/src/geometry/runtime" "$OZZ_SRC/src/animation/offline" -name '*.cc' | grep -v -i 'fbx\|/tools/\|/gltf/\|test\|dump2ozz')
HOST_OBJS=()
for f in $HOST_SRC; do
  o="$BUILD/host/$(echo "$f" | md5sum | cut -c1-12).o"
  [ -f "$o" ] || $ZIG c++ -target x86_64-linux-gnu $FLAGS $INC -c "$f" -o "$o"
  HOST_OBJS+=("$o")
done
$ZIG c++ -target x86_64-linux-gnu -std=c++17 -O2 -DNDEBUG $JSON_INC -c "$OZZ_SRC/extern/jsoncpp/dist/jsoncpp.cpp" -o "$BUILD/host/jsoncpp.o"
$ZIG c++ -target x86_64-linux-gnu $FLAGS $JSON_INC $INC -c "$OZZ_SRC/src/options/options.cc" -o "$BUILD/host/options.o"
for f in import2ozz import2ozz_config import2ozz_skel import2ozz_track import2ozz_anim; do
  $ZIG c++ -target x86_64-linux-gnu $FLAGS -Dmain=ozz_import_unused_main $JSON_INC $INC \
    -c "$OZZ_SRC/src/animation/offline/tools/$f.cc" -o "$BUILD/host/tool_$f.o"
done
$ZIG c++ -target x86_64-linux-gnu $FLAGS $JSON_INC $INC \
  "$OZZ_SRC/src/animation/offline/gltf/gltf2ozz.cc" "${HOST_OBJS[@]}" "$BUILD/host/jsoncpp.o" "$BUILD/host/options.o" "$BUILD"/host/tool_*.o \
  -o "$ROOT/tools/bin/gltf2ozz"
echo "wrote tools/bin/gltf2ozz"
