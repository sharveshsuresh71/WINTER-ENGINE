# Winter Engine: native feature status (0.3.0 in progress)

A feature is "done" only with passing tests and a runtime demo. Status below reflects tests that run in this repo.


## Status legend

- MISSING: no implementation.
- IN_PROGRESS: partial implementation, not yet tested end to end.
- IMPLEMENTED: code exists, not yet tested against the runtime.
- TESTED: automated tests pass, but no runtime demonstration.
- RUNTIME_VERIFIED: runtime behaviour demonstrated in headless Chromium or a real run.
- BLOCKED: cannot proceed; the blocker is stated in the row.

| Feature | Status | Evidence / gap |
|---|---|---|
| Entity/component ECS | Working (tests) | `src/core/ecs.js`: create, query, destroy, system errors reported by name. |
| Scene save/load | Working (tests) | `src/core/scene.js`: JSON round-trip; unknown components rejected. |
| Fixed-timestep loop | Working (tests) | `src/core/loop.js`: exact steps, clamped long frames. Browser RAF hookup untested. |
| Resource lifecycle | Working (tests) | `src/core/resources.js`: cache, refcount, release, load errors. |
| Input (keyboard, gamepad, actions) | Partial (tests) | `src/core/input.js`: action mapping and analogue move. No browser event adapter or mouse-look wiring yet. |
| Physics: rigid bodies, shapes | Working (tests) | `src/physics/world3d.js`: box/sphere bodies rest on floors; kinematic bodies. Heightfield terrain colliders (`addHeightField`) added in 0.3.0: a sphere rests on a hill, a character stands on raised terrain. |
| Physics: collision events | Working (tests) | `OnContactAdded` queue, drained per step. |
| Physics: raycast | Working (tests) | Fixed in 0.3.0: the old call used the 2-argument `CastRay`, which `jolt-physics` 1.1.2 only declares on `TransformedShape`. Now uses the 7-argument `NarrowPhaseQuery.CastRay` with a closest-hit collector. Test runs, not skipped. |
| Physics: constraints | Missing | Hinge/distance settings exist in the package; not wired or tested. |
| Physics: character controller | Working (tests) | `addCharacter`, `moveCharacter`, `characterState` in `src/physics/world3d.js`. Upright dynamic capsule (yaw-only DOFs), not Jolt `CharacterVirtual`. Jump only when vertical speed ~0. Lands, walks, jumps in tests. No slope or step-up handling yet. |
| GLB/GLTF loading | RUNTIME_VERIFIED | `src/render/gltf.ts` (`parseGltf`): binary GLB and embedded-data glTF, node transforms, triangles with normals, UVs, base colour and embedded texture bytes. Rejects skins, morph targets, non-triangle modes and external buffer files with clear errors. Static meshes only; no skeletal animation yet. Uploaded to the GPU and drawn with materials, textures, hierarchy and camera orbit by `src/render/model.ts` and `examples/model-viewer` (`test/model-viewer.browser.test.mjs`). |
| 3D mesh rendering, camera, lights | Working (browser test) | `src/render/`: WebGL 2 forward renderer, depth test, one directional light, texture cache, frustum culling. Verified in headless Chromium (`npm run test:render`), screenshot in `test-output/`. |
| Ocean (Gerstner waves, Fresnel, foam) | Working (browser test) | `src/render/ocean.ts`. CPU-displaced grid that follows the eye. Sum-of-sines model, not the FFT spectrum used by Godot Ocean Waves. Verified in headless Chromium (`test/water-sky.browser.test.mjs`). |
| Clouds (raymarched slab) | Working (browser test) | `src/render/clouds.ts`. Procedural fBm density, Beer absorption, Henyey-Greenstein sun phase, premultiplied alpha. Drawn before opaque geometry, so objects sit over clouds. No 3D noise textures. Approach follows SunshineClouds2 (MIT per store listing; archive has no LICENSE, confirm with author). |
| Shadows, post-processing, LOD | Missing | |
| Third-person demo | Working (browser test) | `examples/third-person/index.html` with `src/render/third-person.ts`: heightfield terrain (physics and render share one grid), grass, a physics character, and a follow camera via the Phantom Camera bridge (`applyPhantomCamera` now takes a separate look-at point). Keyboard moves and jumps the hero. Verified in headless Chromium by `test/third-person.browser.test.mjs`. The hero is a box and grass is box blades: placeholders for real meshes. |
| Netfox, meshoptimizer, Spatial Gardener cores | Working (typecheck) | `src/game/netfox`, `src/game/meshoptimizer`, `src/game/godot-spatial-gardener`. Standalone TS subsets, not full ports. |
| Windows build | Not verified in this sandbox | Windows CI job added (`.github/workflows/windows.yml`). Passes only once it has run on GitHub. |
| Animation, audio, particles, navigation, UI, scripting, debugging, asset pipeline, editor | Missing | |
| AI integration (Claude Desktop, OpenCode, ChatGPT paste) | Partial | Config generation, prompt pack, reply apply, read-only MCP. Not connected to scenes or engine actions. |
| Gamedev agent skills | Documentation only | They describe capabilities; they don't provide them. |
| Bundled plugins (Ocean Waves, Phantom Camera, SunshineClouds2, Recast Navigation) | Partly ported | Copied to `plugins/` by `winter new`. None run inside Winter yet. Phantom Camera is ported (`src/game/phantom-camera`) and bound to the renderer camera (`applyPhantomCamera`). Recast: `src/game/recast-navigation` now builds navmesh polygons from triangles (`buildNavPolygonsFromTriangles`, `navMeshFromTriangles`) with slope filtering and shared-edge adjacency; it is a graph baker, not a voxel Recast pipeline. Ocean and clouds are rebuilt for the WebGL 2 renderer (see the Ocean and Clouds rows). Godot-only project files were removed from `vendor/plugins`; the original GLSL and GDScript reference is kept in `vendor/reference/`. SunshineClouds2 license: MIT per store listing, confirm with author. |
| Terrain and grass | Working (tests) | Chunk size 129x129 vertices (128 cells) so each chunk is one Recast tile. | `src/game/terrain3d` (heightfield, normals, raycast) and `src/game/godot-grass` (deterministic placement, slope filter). `src/game/bridges.ts` turns a heightfield into a renderable mesh (`heightFieldToMesh`, 16-bit index limit, max 256x256 per chunk) and places grass on it (`grassOnHeightField`). Drawn in the third-person demo (verified in headless Chromium). |

## Roadmap progress (Phase 2 slice)

| Item | Status | Evidence / gap |
|---|---|---|
| Loaded-model renderer (GPU meshes) | RUNTIME_VERIFIED | `src/render/model.ts` `uploadModel`; two-material hierarchy and checker texture visible in `test/model-viewer.browser.test.mjs`. |
| Materials and textures (base colour) | RUNTIME_VERIFIED | Embedded PNG bound; texture failures reported in `warnings`. Only baseColor is bound; metallic-roughness, normal and emissive maps are MISSING. |
| Resource cleanup | TESTED | `dispose()` frees VAOs, buffers, textures. No automated test yet. |
| Tangents, normal maps, emissive, metallic-roughness | MISSING | Parser ignores TANGENT and material maps other than baseColor. |
| Skeletal animation and skinning | MISSING | Parser rejects skinned meshes with an explicit error. |
| Animation playback, blending, state machines | MISSING | Not started. |
| Shadows, post-processing, tone mapping, AO | MISSING | Not started. |
| LOD, frustum culling, instancing | MISSING (frustum culling exists in renderer, not measured for models) | Renderer culls per mesh bounds. |
| Physics raycast binding | IN_PROGRESS | Raycast test passes using the 7-argument CastRay; the original 2-argument crash in `TransformedShape` is documented. Not re-investigated in this pass. |
| Character physics (constraints, slopes, stairs) | MISSING | Not started. |
| Audio, UI, particles, navigation, scripting, debugging | MISSING | Not started. |
| Asset pipeline and editor | MISSING | Not started. |
| Windows CI | IMPLEMENTED | Workflow exists; no run recorded here. |
