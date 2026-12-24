# P0 and P1: Play mode unified with the engine; Jolt character movement

## P0: Play mode runs in the engine
- New `src/game/runtime/play-session.ts`: `PlaySession` owns the Jolt world, bodies, character
  controller, per-step pose sync and teardown. No runtime imports, so it runs in Node and the browser.
- `desktop/ui/app.js`: Play logic now calls `PlaySession`. The UI only resolves scene entities to
  world poses, maps keys to input, plays scene sounds and draws the simulated poses.
- `scripts/build-desktop-ui.mjs`: copies `play-session.js` into the desktop engine folder.
- Fixed in `desktop/ui/app.js`: the `$` helper was defined as `$$`, so every button handler threw.
- Fixed in `desktop/ui/index.html`: restored the markup whose element ids match the script
  (Play/Stop and other controls were missing). The redesigned page from commit 2a082fc is kept in git history.

## P1: Jolt character movement and scene entities
- Camera-relative movement through the Jolt character controller, jump from the ground, grounded state.
- The character turns to face its direction of travel and keeps heading when still; it starts with its authored yaw.
- Static, dynamic and character entities are synced each step; static bodies are not reported as moving.
- Physics entities with a parent are rejected at Play start (unchanged rule, now enforced in the engine).

## Tests
- `test/play-session.test.js`: 10 Node tests (falling body, walking, jumping, facing, teardown, validation).
- `test/play-mode.browser.test.mjs`: headless Chromium test of the real editor with a mocked Tauri backend.
  Run with `npm run test:play`.
- `package.json`: adds `test/play-session.test.js` to `npm test` and the `test:play` script.

## Apply
Copy each file in this archive over the same path in the project, or run `git apply P0-P1.patch`.
The patch covers the modified files and the three new test/source files.
