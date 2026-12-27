# WINTER Phase 3 + Phase 4 — v5 verification (in progress, NOT complete)

## Environment repairs (node_modules was left partial by an interrupted npm ci; these were restored from the lockfile versions, outside the repo, then linked in)
- typescript 6.0.3 (lockfile). Installed was 5.9.3.
- csstype 3.2.4 (lockfile). Installed index.d.ts was truncated (413,844 of 961,799 bytes), causing a TS1010 build error.
- @types/node 26.6.12 (lockfile). Was missing, causing TS2688.
- jolt-physics 1.1.2 (lockfile). Was missing jolt-physics.wasm-compat.js.
- puppeteer-core 25.13.0 and @sparticuz/chromium 158.0.1 (lockfile).
- A clean `npm ci` at the root still has NOT completed; it stalled at 340 packages twice.

## Results
- `npm run build:winter`: exit 0.
- Node suite: 365 tests, 365 pass, 0 fail, 0 skipped.
- Browser: UAL character test passes with the pinned harness. Full browser suite last completed 25/25 before the environment repairs; not re-run after them.

## Measured (Chromium, examples/ual-character)
- Joints: 53.
- Palette max deviation from identity at scripted start pose: 2.5613 (start pose is not bind pose).
- Hips path length over ~6 s run: 5.098 m (path length, not net displacement).

## Phase 4 items NOT done
- Bind-pose palette identity test (needs a bind-pose sample exposed by the engine).
- 0.931 m displacement: definition not established; not reproduced.
- Animated ancestors: not implemented; loader rejects them.
- Multi-root / mixed ancestor-depth tests, invalid hierarchy tests, missing-animation tests, resource-cleanup tests: not written.
- Rust: not changed or checked.
- Phase 5: not started.
