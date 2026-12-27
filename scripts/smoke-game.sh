#!/usr/bin/env bash
# Builds the smoke game from the compiled engine and runs it in Electron's Chromium under Xvfb.
# Needs: npx tsc build (dist/), a Jolt package (JOLT_DIST, defaults to node_modules/jolt-physics/dist),
# desktop-electron/node_modules (electron), and xvfb-run. Result: evidence/electron-game-smoke.json
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JOLT_DIST="${JOLT_DIST:-$ROOT/node_modules/jolt-physics/dist}"
WORK="$(mktemp -d)"
ENGINE="$WORK/engine"
GAME="$WORK/game"
cp -r "$ROOT/dist" "$ENGINE"
mkdir -p "$ENGINE/vendor/jolt"
cp "$JOLT_DIST"/* "$ENGINE/vendor/jolt/"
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
