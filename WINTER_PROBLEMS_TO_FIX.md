# WINTER — problems to fix (evidence-based)

Nothing here has been changed yet. Each item lists the exact problem, evidence, affected files, root cause, minimal fix and the regression test needed.

## P1. Windows desktop app never run
- Problem: the installer and executable have been built but never launched.
- Evidence: docs/WINDOWS_BUILD_STATUS.md marks "Installer installs and launches on Windows" BLOCKED.
- Files: desktop/src-tauri/tauri.conf.json, desktop/src-tauri/src/*.rs, desktop/ui/*.
- Root cause: no Windows machine in the sandbox.
- Minimal fix: run the release installer on Windows; record the result.
- Regression test: a launch smoke test on Windows (no automated test exists today).

## P2. Desktop editor UI has no automated test
- Problem: desktop/ui/app.js (1557 lines, about 56 event handlers) and desktop/ui/editors.js (213 lines) have no browser test.
- Evidence: test/ has no desktop or editor test. The only UI test is examples/* via the browser suite.
- Root cause: the editor was built without a test harness.
- Minimal fix: add a Chromium test that loads desktop/ui/index.html, opens a scene, selects an entity and runs Play.
- Regression test: that same test.

## P3. Scene creation and editing not verified end to end
- Problem: nothing shows that a user can create a world, add entities and save it to a file, then reopen it.
- Evidence: src/core/scene.ts and src/engine/engine.ts reference scene save/load, but no test drives the editor through them.
- Minimal fix: a test that creates a scene, saves it, reloads it and compares the entity list.

## P4. Audio output not verified on a device
- Problem: src/game/runtime/audio.ts is tested with a fake Web Audio context only.
- Evidence: test "audio manager decodes, plays, tracks and stops voices with a Web Audio adapter" uses a stub.
- Minimal fix: a Chromium test that plays a real short clip and checks AudioContext state, with the headless audio flag.

## P5. Rig has no real fall clip
- Problem: "fall" plays Rig|Jump_Loop, not a dedicated fall motion.
- Evidence: src/game/runtime/character-animator.ts (UAL_CLIP_MAP); assets/characters/UAL/LICENSE.md.
- Root cause: the Quaternius library has no separate fall clip.
- Minimal fix: accept as is, or add a fall clip from another source.

## P6. Rig orientation is Z-up in the asset
- Problem: the UAL GLB is Z-up; the example rotates it -90 degrees about X in examples/ual-character/index.html.
- Evidence: the rest pose lay flat before the rotation; evidence/after-fix-*.png.
- Minimal fix: apply the rotation in the example (done) or at import time. Import-time handling would need its own test.

## P7. Animation loader: animated ancestors are rejected
- Problem: the loader throws "an animated node sits above the skeleton root" for the UAL file until its identity tracks are removed.
- Evidence: src/render/gltf-animation.ts (readSkinSkeleton) and the earlier probe error.
- Root cause: only static ancestors are supported.
- Minimal fix: bake identity tracks at import, or support animated ancestors. The current workaround edited the asset file, which is a data change, not a code fix. Needs a test for a model with an animated ancestor.

## P8. Stale compiled copy: src/physics/world3d.js
- Problem: an old compiled JavaScript copy sits next to world3d.ts and does not contain the Phase 3 changes.
- Evidence: src/physics/world3d.js differs from dist/physics/world3d.js. No build or test imports it.
- Minimal fix: delete after confirming nothing imports it (MANIFEST.json still lists it).

## P9. Duplicated project copies
- Problem: examples/winter-sample/assets/characters/CesiumMan duplicates assets/characters/CesiumMan.
- Evidence: same file names under both paths.
- Minimal fix: point the example at the shared asset, or keep the copy and document why.

## P10. Engine copy inside desktop/ui
- Problem: desktop/ui/engine is produced by scripts/build-desktop-ui.mjs from dist/. It is generated, but committed to the working tree.
- Minimal fix: add it to .gitignore if it is build output, or document it.

## P11. Documentation conflicts
- Problem: docs/MASTER_INTEGRATION_MATRIX.md (module imports) and docs/PHASE3_INTEGRATION_MATRIX.md (feature status) cover overlapping ground.
- Minimal fix: keep both, but state their purpose at the top of each (the first is partly done).

## P12. Event queue grows if the game never drains it
- Problem: world events accumulate without a bound if nothing calls drainEvents or onEvent.
- Evidence: test/phase3-character-platform.test.js drains explicitly; the cause was found by test 15.
- Minimal fix: document, or cap the queue with a counter and a drop policy. Needs a test.

## P13. Windows compiler warnings
- Problem: 13 warnings from Rust 2024 lints about mutable statics in the desktop shell.
- Evidence: cargo check output (docs/WINDOWS_BUILD_STATUS.md).
- Minimal fix: replace static mut with safe alternatives. Needs cargo test afterwards.

## P14. Full monorepo TypeScript build cannot run here
- Problem: tsc -p tsconfig.build.json runs out of memory on a 3 GB, 1-CPU machine.
- Evidence: docs/... baseline run; build:winter (the project's own config) passes.
- Minimal fix: run the full build on a machine with more memory, or accept build:winter as the gate.

---
## Implementation status (dated: 2026-12-26, Phase 1)

- **P1 Windows launch: BLOCKED.** Added a launch smoke step to .github/workflows/desktop-windows.yml (silent install, start, 20 s liveness check). Not run: no Windows machine here. Verify on the first CI run.
- **P2 Desktop editor E2E: PARTIAL.** test/desktop-editor.browser.test.mjs loads the real desktop/ui page and its real app.js. Startup controls, project creation, entity add/rename/position, save, reopen from disk, Play and Stop are driven through the UI and pass (1/1). Caveat: window.__TAURI__ is a stand-in for the Rust commands, running on a temporary folder in Node. The Rust backend itself is not verified by this test.
- **P3 Scene create/save/reopen/Play: PARTIAL.** Create, edit, save, reopen and restored values pass. Play start and stop pass. "The scene actually runs" is not verified yet: the test checks the Play button states only, not entity motion.

---
## Implementation status (dated: 2026-12-26, Phase 3)

- **P4 Audio: PASS for the runtime, PARTIAL for audible output.** src/game/runtime/audio.ts rewritten readably with the same API, plus input validation (volume and rate must be finite; rate > 0), a clear decode error, a disposed guard, and safe dispose for contexts that cannot close. test/audio.browser.test.mjs runs a real AudioContext (decode, two voices, stopAll, dispose closes the context, 20 create/dispose cycles) and an OfflineAudioContext render that measures output: full volume RMS 0.2500, half volume 0.1250 (ratio 0.5), zero volume silent, peak 0.5. This is measured signal, NOT sound through speakers. Spatial (3D) audio: NOT SUPPORTED (no PannerNode path exists); not added.
- **P12 Event queue: PASS.** src/physics/world3d.ts bounds the queue: contacts are normal priority (MAX_NORMAL_EVENTS 4096, oldest dropped and counted); character landed and left-ground events are critical (MAX_CRITICAL_EVENTS 1024, overflow counted separately). eventStats() reports queued and drop counts; drainEvents() resets the counters; destroy() clears the queue. test/phase3-event-queue.test.js (7 tests, real Jolt, real overload) passes.
- **New defect found and fixed: body cap was silent.** Past maxBodies (default 4096) addBody accepted bodies that Jolt did not simulate (measured: cap 50 accepted 80, bodyCount 80). Now addBody and createCharacterController throw RangeError "physics body limit of N reached". Test: "body limit: the world refuses bodies past maxBodies..." passes.
- Verification: npm test 390 tests, 388 pass, 0 fail, 2 skipped. Browser suite 20 files, 27 tests, 27 pass.
