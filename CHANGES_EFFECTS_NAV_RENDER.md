# Changes: effects, navigation and rendering (section 6), plus section 3 follow-ups

Status key: VERIFIED means a test in this repo runs it. NOT DONE means the work is still open.

## Done and verified

### WebGL context loss and restore (src/render/renderer.ts)
- Before: no handler. A lost context left the renderer issuing GL calls against dead objects.
- Now: the renderer prevents the default on `webglcontextlost` (without that, the browser never restores),
  stops issuing GL calls while lost (`beginFrame`, `drawMesh`, `drawInstanced`, `endFrame` become no-ops),
  and on restore rebuilds its own program, uniforms, default texture and post-process targets. The shadow
  map is dropped (the caller sets it again). Listeners registered with `onContextRestored` run after the
  restore, so the application can re-upload its meshes and textures. `isContextLost()` reports the state.
- VERIFIED in headless Chromium: test/render-context-loss.browser.test.mjs, 4 of 4. A mutation check (the
  preventDefault line removed) makes the restore tests fail, so the test checks the real mechanism.

### Recast plugin copy (vendor/plugins/recast-navigation)
- The copy was damaged: 43 empty files, and its content was shuffled (its CHANGELOG held a license header).
  The native copy (vendor/native/recastnavigation, Recast 1.6.0) is the one the build uses
  (scripts/build-recast.sh), and nothing else referenced the plugin copy. AUDIT/FAILURES.md already
  recorded the copy as damaged and unused. The damaged copy is removed; the native copy is the only source.

### Windows CI (.github/workflows/desktop-windows.yml)
- New job `electron-installer`: engine build, `npm run desktop:ui`, `npm ci` in desktop-electron,
  `npm run dist` (copy-ui, then electron-builder --win nsis), upload the .exe. The Tauri job is kept.
- NOT VERIFIED on Windows. The YAML parses; the job has not run.

### Section 3 follow-ups
- test/character.test.js: a fake animator now carries `skinJointCount`, the field the player reads
  (the change was made in the Ozz joint work). The assertion is unchanged.

## Not done (this round did not reach these)
- Effekseer runtime, three-quarks runtime, Steam Audio, Troika, Ossos: no integration started.
- Humanoit and Handcraft: reference material, not runtime libraries; license of Humanoit unresolved.
- Ocean Waves and SunshineClouds2: native WebGL recreations; the original plugins do not run in WINTER.
- Recast native is not used by the engine runtime (src/game/recast-navigation is still triangle-based).
- Editor viewport picking (BVH in the engine, not connected to the Electron viewport).
- GPU tier benchmarks, RTX 3050 measurements, a full WebGL resource-lifecycle audit.
- Lantern-after-ocean draw order: not rechecked in Chromium.
- Section 3: the UAL-through-ozz test is not yet in the repo; AUDIT/PHASE1_STATUS.md is out of date.
