#!/usr/bin/env bash
# Applies WINTER-P2-P3.patch to a checkout of the base commit. Refuses to run on any other HEAD.
set -euo pipefail
BASE=7070fee1a6b3e55ebb9e2394877e5bbf0a96560e
HEAD_SHA=$(git rev-parse HEAD)
if [ "$HEAD_SHA" != "$BASE" ]; then
  echo "HEAD is $HEAD_SHA, but this patch needs base $BASE." >&2
  exit 1
fi
PATCH="${1:?usage: apply-p2-p3.sh /path/to/WINTER-P2-P3.patch (run from the repo root)}"
git apply --check "$PATCH"
git apply "$PATCH"
echo "Applied. Next: npm test && npm run test:play && (cd desktop/src-tauri && cargo test)"
