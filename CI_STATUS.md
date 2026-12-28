# Windows CI fixes: status

> **Historical snapshot (Dec 2026).** The counts below are from an early Linux run. Current status of roadmap
> items 37-116, including the two Windows path failures fixed in `test/local-ai.test.mjs` and `test/winter.test.js`
> and the Windows unit run (105 files, 808 tests, 796 pass, 0 fail), is in
> [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md). GitHub Actions itself was not re-run here.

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

## Phase A checkpoint (build and browser launch repair)

Root cause, TypeScript (TS5103): the lockfile pins typescript 6.0.3, which accepts
`ignoreDeprecations: "6.0"`. Machines that resolve TypeScript 5.x reject that value. The build
config is unchanged. `test/toolchain.test.js` now fails when the installed TypeScript major does
not match, and checks that the root pin matches the lockfile.

Root cause, browser (spawn .../chromium ENOENT): the character test launched the bundled
@sparticuz/chromium binary, a Linux executable, on Windows. All 15 browser tests now use
`test/harness/launch-browser.mjs`, which resolves Chrome in this order: CHROME_PATH,
PUPPETEER_EXECUTABLE_PATH, the standard Google Chrome install on Windows, then the bundled binary
on Linux. A missing executable produces a clear error. Edge is not used.

Verified here (Linux):
- `npm run build:winter`: exit 0, 0 errors.
- `node --test test/toolchain.test.js`: 2 pass.
- `CHROME_PATH=<chrome> node --test test/play-character.browser.test.mjs`: 2 pass.
- `node --test test/play-character.browser.test.mjs` with no CHROME_PATH (bundled Linux Chrome): 2 pass.

Not verified: Windows. windows.yml now runs the character browser test with the CI-installed Chrome.

## Phase B: CI gate

windows.yml runs every browser integration test (`node --test test/*.browser.test.mjs`) with
CHROME_PATH set to the Chrome that setup-chrome installs. Locally, on Linux, all 15 browser test
files (17 tests) pass with CHROME_PATH pointing at Chrome. Windows is not yet verified.

## Phase 4 (partial): rendering pixel tests

test/render-pixels.browser.test.mjs renders scenes through the real Renderer, reads back the
framebuffer, and checks measured pixel properties: PBR highlight, shadow darkening, constant
ambient, bloom and SSAO. All 5 pass locally on Linux with Chrome. The windows.yml browser step
includes it (test/*.browser.test.mjs glob). Not verified on Windows. See KNOWN_LIMITATIONS.md
for what is still not covered.
