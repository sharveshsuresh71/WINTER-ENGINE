# Dependency inventory (Phase 0)

## Runtime / build dependencies (npm)
- `jolt-physics` (dependency)
- devDependencies: `typescript`, `puppeteer-core`, `@sparticuz/chromium`, `@types/node`

## Native / vendored libraries
| Library | Location | Version (verified) | License | Status |
|---|---|---|---|---|
| ozz-animation | vendor/native/ozz-animation | 0.17.0 (matches upstream tag) | MIT (LICENSE.md, verified identical to upstream) | Repaired in Phase 1; wasm build reproduces committed binary |
| Recast/Detour/DetourCrowd/DetourTileCache/DebugUtils | vendor/native/recastnavigation | near 1.6.0, exact commit unknown (CHANGELOG head is 1.6.0 / Unreleased; detour source differs from upstream tag v1.6.0 in comments and a few assertions) | zlib (License.txt) | Compiles; Catch2 tests run; NOT used by the engine at runtime |
| Recast plugin copy | vendor/plugins/recast-navigation | unknown | see License.txt | DAMAGED: 43 empty files, 54 misplaced files. Not referenced by build scripts. NOT INTEGRATED. |
| draco | vendor/draco | wasm decoder (draco_decoder_gltf.wasm) | Apache-2.0 (LICENSE present) | Shipped; tests pass (draco.test.js) |
| meshoptimizer | vendor/ | see LIBRARY_INTEGRATION_MATRIX / Phase 8 | MIT | Not yet verified |
| Catch2 | vendor/native/recastnavigation/Tests/Contrib/catch2 | amalgamated | BSL-1.0 | Used for Recast tests |
| glfw | vendor/native/ozz-animation/extern/glfw | bundled with ozz samples | zlib | Samples only; not used by engine |
| Plugin assets | vendor/plugins/{phantom-camera,godot-ocean-waves,sunshine-clouds-2} | — | per plugin | Contains empty files; NOT INTEGRATED |

## Toolchain dependencies added during Phase 0/1
- `ziglang` 0.17.1 (pip, user-level): used only by `scripts/build-ozz.sh`. Not a project dependency; document in build instructions.
