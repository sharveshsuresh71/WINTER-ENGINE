# Windows CI fixes: status

Verified on Linux (Ubuntu 24.04, Node 22, Chromium 158):
- `npm run build:winter` (TypeScript engine build) exits 0 with no errors.
- `node scripts/run-engine-tests.mjs`: 342 tests, 340 pass, 0 fail, 2 skipped.
- `npm ci --dry-run`: accepts the lockfile (no sync error).
- `CHROME_PATH=<chrome> node --test test/render.browser.test.mjs`: 1 test passes, writes test-output/render-demo.png.

Not verified here:
- Windows runner: `npm ci`, `npm run desktop:ui`, the Windows unit test step, the Windows Rust build, and the NSIS installer build.
- Windows Chrome for the WebGL test (CHROME_PATH is required on Windows).

Changes:
- `npm test` runs scripts/run-engine-tests.mjs (rebuilds dist/, runs node:test unit files, excludes browser and live tests).
- `npm run desktop:ui` runs scripts/build-desktop-ui.mjs (builds dist/ if missing, syncs Babylon editor bundles, writes desktop/ui/engine/profiler.js).
- `npm run test:render` runs the WebGL browser test.
- All browser test launchers add `--no-sandbox` only when running as root (required in some Linux containers; not used on Windows).
