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
