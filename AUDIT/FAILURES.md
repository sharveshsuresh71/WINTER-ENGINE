# Failures found in Phase 0

## F-01 Ozz vendored source corrupted (CRITICAL) — FIXED
- Files: `vendor/native/ozz-animation/**` (whole tree)
- Command: `bash scripts/build-ozz.sh`
- Error: `include/ozz/base/maths/soa_float.h:44:6: error: incomplete type in call to object of type 'struct OZZ_BASE_DLL'` and following errors (`Float3` unknown, `max` undeclared).
- Root cause: `soa_float.h` contained the `Box` header (include guard `OZZ_OZZ_BASE_MATHS_BOX_H_`). Compared with upstream ozz-animation 0.17.0 (tag from github.com/guillaumeblanc/ozz-animation, commit 744eb9d), the vendored tree was scrambled: of 711 vendored files, 12 matched upstream at their own path, 597 had the exact content of a different upstream file, 102 were empty.
- Fix: replaced the vendor tree with upstream 0.17.0 (excluding .git). Result: sha256 of the tree is identical to upstream (a5f4669e…).
- Evidence: `build-ozz.sh` now succeeds; rebuilt `assets/wasm/ozz.wasm` has SHA-256 identical to the blob committed at HEAD (34116dbae6954788…). Ozz-related tests (ozz, skinning, play-animation, gltf, character): 39 / 39 pass.

## F-00 Native blend layers shared pose buffer (HIGH) — FIXED
- Two layers on one sampler overwrote each other's pose. Fixed with per-layer buffers in oz_blend; tests in test/ozz-blend.test.js.

## F-02 Recast plugin copy damaged (HIGH) — REMOVED FROM ZIP
- vendor/plugins/recast-navigation deleted from the working tree (unused, damaged). Recast native is still not integrated (see F-04).
- Files: `vendor/plugins/recast-navigation/**`
- 43 empty files; 54 files misplaced (content of other upstream files, e.g. `Doxyfile` at a path where another file belongs). Example: `Recast/CMakeLists.txt` is empty.
- Not referenced by any build script or source file in `src/`, `scripts/` or `test/`. Left unmodified pending decision: restore from upstream or delete (user decision; we will not delete).

## F-03 Other vendor plugins with empty files (MEDIUM) — FIXED IN WORKING TREE
- 42 empty files restored from the newest non-empty git version. Duplicate copies under vendor/plugins removed; bundled copies in vendor/reference restored and verified (0 empty). NOT yet committed: HEAD still contains the empty blobs.
- `vendor/plugins/phantom-camera` (30 empty), `godot-ocean-waves` (6), `sunshine-clouds-2` (5). Not referenced by the engine build. Need upstream restore or removal decision.

## F-04 Recast native source not integrated (HIGH, feature gap) — OPEN
- `src/game/recast-navigation/index.ts` is a TypeScript triangle-graph navmesh ("not a voxel Recast build", per src/plugins.js). Phase 2 requires a native Recast/Detour integration.

## F-05 Missing build tools in this sandbox (ENVIRONMENT)
- `cmake`, `clang++`, `cargo` not present; Windows not available. Native CMake builds and Rust tests could not be executed. Recorded as NOT TESTED.

## F-06 Stale documentation (LOW) — OPEN
- `LIBRARY_INTEGRATION_MATRIX.md` says "no code integrated yet", which is untrue for Ozz.

## F-07 Git mode drift (LOW) — ACKNOWLEDGED
- `assets/wasm/ozz.wasm` mode restored to 644. `tools/bin/gltf2ozz` is a rebuilt host binary (differs from HEAD by content, mode 755).

## F-10 Upstream Recast: zero detail sample distance reads out of bounds (HIGH) — WORKAROUND
- `rcBuildPolyMeshDetail` with detailSampleDist == 0 leaves `buildPolyDetail`'s hull array unfilled, then triangulates it. Reproduced with AddressSanitizer (stack-buffer-overflow in RecastMeshDetail.cpp, triangulateHull push_back).
- Workaround in native/recast/recast_wasm.cc and native.ts: a zero or negative distance becomes cellSize * 6. Upstream source is unmodified.

## F-11 Recast partial paths reported as success (HIGH) — FIXED
- TypeScript used DT_PARTIAL_RESULT = 1<<29; the vendored header defines it as 1<<6. Unreachable goals were returned as `ok` with a path ending at the closest floor point.
- Fixed the constant; partial results now return status `unreachable` with no points. Regression: test/recast-native.test.js "an unreachable goal ...".
