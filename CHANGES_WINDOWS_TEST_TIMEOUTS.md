# Windows browser test timeouts: fixes

## #1 test/babylon.browser.test.mjs
Cause: the test loads /dist/babylon-bridge.js, which is built by `npm run build:babylon-bridge`.
windows.yml never ran that step, so the page's module import failed and `ready` never became true.
Fix: windows.yml now runs `npm run build:babylon-bridge` before the browser tests. The test also
reports page errors and failed requests when the bridge does not load.

## #3 test/play-character.browser.test.mjs and #4 test/play-enemy.browser.test.mjs
Cause: the static server checked `file.startsWith(root + "/")`. On Windows, path.join returns
backslash paths, so every request (the editor page, engine modules, and /__repo/ assets) got a 403.
The editor never started, and `waitForFunction(window.winterEditor)` timed out after 60s.
Fix: new helper test/harness/inside.mjs (`insideDir`) compares paths with the platform separator.

## #5 test/play-mode.browser.test.mjs
Cause: same symptom (editor never reaches Play within 60s). Its server had no root check, so the
likely cause is a module or request failure. The test now reports it.
Fix: test/harness/page-diagnostics.mjs records page errors and HTTP 4xx/5xx and failed requests,
and attaches them to the timeout message, so the next Windows failure names its cause.

## #6 Parent-suite timeouts
Caused by #1, #3 and #4 (per-test timeouts in the same `node --test` run). No separate change.

## Not verified here
Run `node --test test/play-character.browser.test.mjs` on Windows with CHROME_PATH set. If a 403 or
module error still appears, the failure message now lists it.

## Round 3: remaining failures (commit bc6b216)

1. Jolt module resolution. Root cause: desktop/ui/index.html had no import map, so the bare import
   `jolt-physics` in engine/physics/world3d.js could not resolve in the browser. Fix: add an import map
   mapping `jolt-physics` to ./engine/vendor/jolt/jolt-physics.js (the same mapping the exporter writes).
   This covers the test server and the packaged Electron UI, since copy-ui.cjs copies desktop/ui.
2. Ozz runtime 404. Root cause: app.js loads ./engine/wasm/ozz.wasm, but build-desktop-ui.mjs only copied
   dist/, and ozz.wasm is built into assets/wasm/. Fix: the build now copies assets/wasm/ozz.wasm.
   This was the actual cause of the Character and enemy Play failures after the Jolt fix.
3. P2 exported-game 404. Root cause: the exported player page links icon.png, which was not in
   PLAYER_FILES and not in the player folder, so the exporter never shipped it. Fix: icon.png is copied
   into desktop-electron/player and exported as bytes. test/p2.browser.test.mjs now records failed
   responses and failed requests with their URLs. The console-error assertion is unchanged.
   The export fixture in electron-export-verify.test.js also writes icon.png, since it is now required.
4. third-person landing check: a fixed 1.2 s sleep raced the airtime under load. The check now polls with
   a 5 s bound, like the takeoff check. The assertions are unchanged.

Results on Linux: npm test 620 tests (618 pass, 2 skipped); browser suite 41/41 pass; Electron and P2
integration 180/180 pass. The Windows installer workflow was not run here.
