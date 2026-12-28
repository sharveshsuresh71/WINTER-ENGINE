#!/usr/bin/env bash
# Builds the smoke game from the built editor engine and runs it in Electron's Chromium under Xvfb.
# Needs: `npm run desktop:ui` (desktop/ui/engine: compiled engine, Jolt under vendor/jolt, and the
# browser-safe profiler.js the exporter requires), desktop-electron/node_modules (electron), and xvfb-run.
# Result: evidence/electron-game-smoke.json
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENGINE_SRC="${WINTER_ENGINE_DIR:-$ROOT/desktop/ui/engine}"
if [ ! -f "$ENGINE_SRC/profiler.js" ] || [ ! -f "$ENGINE_SRC/vendor/jolt/jolt-physics.js" ]; then
  echo "the editor engine is not built: run 'npm run desktop:ui' first (missing files under $ENGINE_SRC)" >&2
  exit 1
fi
WORK="$(mktemp -d)"
ENGINE="$WORK/engine"
GAME="$WORK/game"
cp -r "$ENGINE_SRC" "$ENGINE"
node "$ROOT/scripts/build-smoke-game.cjs" "$ENGINE" "$GAME"
mkdir -p "$ROOT/evidence"
OUT="$ROOT/evidence/electron-game-smoke.json"
set +e
cd "$ROOT/desktop-electron"
WINTER_GAME_DIR="$GAME" WINTER_SMOKE_OUT="$OUT" xvfb-run -a node_modules/.bin/electron scripts/game-smoke.cjs --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader >/tmp/winter-game-smoke.log 2>&1
STATUS=$?
set -e
echo "electron exit status: $STATUS"
[ -f "$OUT" ] && cat "$OUT"
exit $STATUS
