# Integration matrix

What is used by the runtime or an example, not only by tests. "Test only" means no example or runtime path imports the module.

| Module | Imported by | Runtime/example use |
|---|---|---|
| `render/gltf.ts` | model viewer, draco viewer, large mesh example | yes |
| `render/draco.ts` | draco viewer | yes |
| `render/renderer.ts` (WebGL2, PBR, shadows, skin shader) | examples, tests | yes |
| `render/math.ts` (gl-matrix) | renderer, camera, all examples | yes |
| `physics/world3d.ts` (Jolt) | third-person example | yes |
| `physics/jolt-world.ts` | physics test only | test only (duplicate) |
| `game/ozz/*` | ozz tests | test only |
| `game/runtime/skinning.ts` | runtime-systems test | test only |
| `game/runtime/animation.ts` | runtime-systems test | test only |
| `game/runtime/audio.ts` | runtime-systems test | test only |
| `game/runtime/editor.ts` | runtime-systems test | test only |
| `game/runtime/particles.ts` (CPU) | effects fallback | yes (fallback) |
| `game/effects` (Effekseer adapter) | engine-defaults test | test only (fake runtime) |
| `game/recast-navigation` | game test | test only |
| `game/meshoptimizer` | game test | test only |
| `cli/*` (WINTER CLI, MCP) | CLI tests, `bin/winter.js` | yes |
| `vendor/zod`, `vendor/gl-matrix`, `vendor/draco` | parser, math, draco | yes |

## Phase feature status

For Phase 3 character physics (status of each feature, with the test that proves it), see `docs/PHASE3_INTEGRATION_MATRIX.md`.

