# Changes for the Windows CI failures

- `npm test` now runs scripts/run-engine-tests.mjs (node:test, excludes browser and live tests). It rebuilds dist/ first, because dist/ is gitignored.
- `npm run desktop:ui` runs scripts/build-desktop-ui.mjs (builds dist/ if missing, syncs Babylon editor bundles, writes desktop/ui/engine/profiler.js).
- `npm run test:render` runs the WebGL browser test; set CHROME_PATH on Windows.

Verification status: the engine TypeScript build (npm run build:winter) was still running when this package was made, so the unit test results after rebuild are not yet confirmed. Run `npm ci`, `npm run desktop:ui`, `npm test`, and `npm run test:render` to confirm.
