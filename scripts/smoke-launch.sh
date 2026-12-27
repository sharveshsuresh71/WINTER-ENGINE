#!/usr/bin/env bash
# Launches the Electron editor under a virtual display and checks that the window loads and the
# bridge answers. Writes the result to evidence/electron-launch.json. Needs: npm install in desktop-electron,
# and xvfb-run (apt install xvfb). Exit status is the app's (0 = passed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/desktop-electron"
OUT="$ROOT/evidence/electron-launch.json"
mkdir -p "$ROOT/evidence"
cd "$APP"
set +e
WINTER_SMOKE=1 WINTER_SMOKE_OUT="$OUT" xvfb-run -a node_modules/.bin/electron . --no-sandbox >/tmp/winter-smoke.log 2>&1
STATUS=$?
set -e
echo "electron exit status: $STATUS"
[ -f "$OUT" ] && cat "$OUT"
exit $STATUS
