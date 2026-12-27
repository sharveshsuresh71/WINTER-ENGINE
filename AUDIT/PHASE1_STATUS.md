# Phase 1 (Ozz animation) status

Verified on Linux (Ubuntu 24.04, Node 22). Windows has not been run for any row below.

| Acceptance item | Status | Evidence |
|---|---|---|
| Native library builds on Windows | PARTIAL | Ozz runtime: 26/26 sources cross-compile for x86_64-windows-gnu (Zig). Not run on Windows. |
| Animation assets load | COMPLETE for CesiumMan | test/ozz.test.js (4 tests), test/ozz-blend.test.js |
| Real character animation plays | COMPLETE for CesiumMan | test/character.browser.test.mjs: headless Chromium renders skinned mesh, animation changes pixels, pause/resume/loop verified |
| Rigged UAL character animates in a browser | COMPLETE (Linux Chromium) | test/ual-character.browser.test.mjs: each movement state draws a different non-blank frame, idle/walk poses checked, identity palette at rest; screenshots in test-output/ual-*.png. Passes headless. Not run on Windows Chrome. |
| No missing symbols / linker errors | COMPLETE for wasm | build-ozz.sh succeeds; wasm exports verified; wasm SHA matches committed blob |
| Skeleton loading, clip loading, sampling, local/model transforms | COMPLETE | test/ozz.test.js (4 tests) |
| Animation blending (N layers, weights) | COMPLETE | native oz_blend (per-layer buffers); test/ozz-blend.test.js (4 tests) |
| Animation state transitions (timed crossfade) | COMPLETE | src/game/ozz/crossfade.ts; test/ozz-crossfade.test.js (4 tests) |
| Looping and playback speed | COMPLETE | src/game/ozz/playback.ts; test/character.browser.test.mjs |
| Multiple animated characters | NOT TESTED | no multi-character test yet |
| GLB/GLTF skeletal compatibility | PARTIAL | two assets rendered: CesiumMan (gltf2ozz) and the UAL rig; no broader asset set |
| Invalid / missing asset tests | PARTIAL | invalid-archive errors covered in ozz.test.js; missing-file handling not tested at the asset-loader level |

Native blend bug fixed: layers sharing one sampler overwrote each other's pose; each layer now has its own buffer.
