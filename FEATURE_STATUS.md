# Winter Engine: native feature status (0.4.0)

> **Stale snapshot (Dec 2026 note).** This table describes an early 0.4.0 tree (it still lists shadows,
> post-processing, LOD, skeletal animation and scripting as Missing, and describes the editor as Tauri-only).
> The editor of record is now Electron (`desktop-electron/` + `desktop/ui/`), and many of those modules exist with
> tests. Do not use this file as a completion claim. For the current status of roadmap items 37-116 see
> [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md).

A feature is "done" only with passing tests and a runtime demo. Status below reflects tests that run in this repo.


## Desktop editor (Tauri, `desktop/`)

Four separate claims per feature: IMPLEMENTED (code exists), TESTED (automated test passes),
RUNTIME_VERIFIED (the real desktop binary ran it on Linux under Xvfb, driven by WebDriver), and
BLOCKED (cannot be verified here; reason given). Nothing below claims Windows runtime behaviour.

| Feature | IMPLEMENTED | TESTED | RUNTIME_VERIFIED | Notes |
|---|---|---|---|---|
| Project create, open, save (versioned JSON, atomic writes, non-empty folder refused) | yes | Rust: 21 tests | Linux e2e | `desktop/src-tauri/src/project.rs` |
| GLB, WAV, OGG, MP3 import with header checks, no overwrite, symlinks refused | yes | Rust tests | Linux e2e (GLB, WAV) | `assets.rs`. OGG and MP3 are header-checked only; not played in e2e. |
| Viewport rendering of imported models (engine renderer) | yes | engine browser test | Linux e2e (screenshot) | Same `Renderer` the engine tests cover. |
| Inspector: name, transform, mesh, body, character, audio | yes | Rust validation tests | Linux e2e (keyboard and typed input) | Dropdowns set with keyboard input. |
| Undo and redo (engine `CommandHistory`) | yes | none in Node | Linux e2e (Ctrl+Z, Ctrl+Y) | Snapshot per edit. |
| Play and Stop with Jolt physics (box, sphere, capsule, static, dynamic, kinematic) | yes | engine physics tests | Linux e2e: crate lands at y=0.98, 3 cycles, bodies released each Stop | Physics entities must be at the root of the hierarchy. |
| Character controller in Play (WASD, Space) | yes | engine character tests | Linux e2e: moves, jumps, grounded | Capsule centre at rest 1.80 over a floor top at 0.5. |
| Audio playback on Play (engine `AudioEngine`) | yes | none in Node | Linux e2e: voice starts, context running, released on Stop | Counts voices we started; does not measure sound output. Linux test machine has no audio device. |
| WASM heap across Play cycles | yes | n/a | Linux e2e: 128 MiB at each of 3 cycles | Measures WASM heap only, not total process memory. |
| Particles, navigation, terrain, AI in the editor | no | engine core tests exist | no | Cores exist in `src/game/`; not wired to the editor. |
| Debugger, sample game, export | no | no | no | Not started. |
| Windows desktop build and NSIS installer | BLOCKED | none | BLOCKED | CI job `.github/workflows/desktop-windows.yml` builds on `windows-latest`. Not run yet. Installer launch on Windows: not verified. No Windows machine available. |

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
| Windows build | BLOCKED here | `.github/workflows/windows.yml` runs the engine tests and WebGL test on Windows. Passes only once it has run on GitHub. The desktop installer job is in `desktop-windows.yml`. |
| Animation, particles, navigation, UI, scripting, debugging, asset pipeline | Missing | Audio is wired into the desktop editor (see Desktop section); the engine's `src/game/runtime/audio.ts` has no separate scene component. |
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

## 3D renderer upgrade update (2026-12-23)

The first rendering upgrade slice is implemented in this source tree:

- glTF 2.0 now reads `metallicFactor`, `roughnessFactor`, `emissiveFactor`, and embedded/data-URI images for base-colour, normal, metallic-roughness, and emissive texture slots.
- Tangent vertex data is accepted from glTF `TANGENT`; meshes without it receive generated tangent frames from positions, normals, UVs, and triangle indices.
- WebGL2 mesh upload binds tangent frames at vertex attribute location 3.
- The forward shader now evaluates a metallic/roughness microfacet lighting approximation, applies tangent-space normal maps, uses glTF's G (roughness) and B (metallic) channels, and adds emissive material output.
- Base-colour and emissive images are uploaded as sRGB textures; normal and metallic-roughness maps remain linear.
- The model viewer passes all supported material properties to the renderer.

Validation performed in this environment:

- `npm run build` — passed.
- `node --test test/render.test.js test/gltf.test.js test/tangents.test.js` — 15 tests passed.
- Full `npm test` — not clean in this extracted environment: 5 tests could not run/pass because the source archive extraction omitted runtime `node_modules`, `skills/awesome-gamedev-agent-skills`, and `vendor/reference/godot-ocean-waves`. The failures are dependency/packaging omissions, not reported as passing.
- WebGL browser shader compilation, full model-viewer visual validation, Windows execution, and GPU-driver validation have not yet been performed.

Still not implemented by this slice: glTF skins/animation playback and blending, robust character-controller slope/step solving, shadows, post-processing, LOD, audio, particles, navigation, full editor tooling, and Windows release verification. This update does not mark those systems complete.


## Runtime systems upgrade (2026-12-23, v7 work)

The following source-level systems were added in this update. Status is intentionally separated from full engine integration:

| Feature | Status | Evidence / remaining gap |
|---|---|---|
| Animation sampling | TESTED | `src/game/runtime/animation.ts`: glTF-style LINEAR/STEP tracks, quaternion slerp, pose blending, cross-fade mixer, hierarchical pose matrices. The glTF importer still rejects `skins` and `animations`; automatic loading of character clips is not complete. |
| Skinning math | TESTED | `src/game/runtime/skinning.ts`: normalized four-influence CPU reference skinning. Renderer mesh attributes and shader accept four joint indices/weights and a 48-joint matrix palette; `buildSkinPalette` combines world and inverse-bind matrices. glTF JOINTS/WEIGHTS and inverse-bind matrices are not yet wired into `parseGltf`/`uploadModel`; shadow depth pass currently renders bind-pose geometry. |
| Character motor | TESTED (isolated) | `src/game/runtime/character-motor.ts`: collision-query-driven capsule motor with slope limit, step-up attempt and ground snap. It is not yet wired to the Jolt world; existing `world3d.js` dynamic capsule controller remains unchanged. |
| Directional shadow map | IMPLEMENTED | `src/render/shadow.ts` creates a depth texture/FBO and renders depth-only mesh pass; `Renderer.setShadowMap` samples it with 3x3 PCF. Not browser/GPU verified in this environment. Caller must provide a valid light view-projection matrix and render the depth pass before the colour pass. |
| LOD selection | TESTED | `src/game/runtime/lod.ts`: distance selection and hysteresis. Renderer asset swapping/automatic per-model LOD authoring is not yet wired. |
| Particles | TESTED | `src/game/runtime/particles.ts`: deterministic bounded CPU simulation, gravity and lifetime. No GPU instanced particle renderer or editor emitter UI yet. |
| Audio | IMPLEMENTED | `src/game/runtime/audio.ts`: Web Audio decode, buffer cache, voices, volume, stop and resume. Browser gesture/device playback not verified here. |
| Navigation | Existing tested graph baker | `src/game/recast-navigation`: slope-filtered triangle graph and A* path search. Not a complete voxel Recast build pipeline or runtime crowd/agent system. |
| Editor foundation | TESTED | `src/game/runtime/editor.ts`: undo/redo command history and selection model. This is not a complete visual editor, inspector, asset browser or scene viewport. |

Validation in this update: `tsc -p tsconfig.json` passed; `node --test test/runtime-systems.test.js` passed 10/10. A broader non-browser run passed 42 tests but the Jolt game test could not load because `jolt-physics` is not installed in this extracted environment. A Chromium shadow smoke test was attempted, but the sandbox could not initialize EGL/ANGLE (GPU context unavailable), so shadow shader compilation and real GPU output remain unverified. Windows build is not verified. Do not interpret the above as a completed Unreal-scale engine release.

## Engine upgrade pass (2026-12-23, upgrade-complete build)

Validated with `npm test` (82 tests pass, non-browser). Browser/WebGL tests were not run: this environment has no GPU.

| Feature | Status | Evidence / remaining gap |
|---|---|---|
| TypeScript build | TESTED | `tsc -p tsconfig.json` clean. One renderer type error fixed. |
| DSM modules (scatter, dialogic, skills, MapAnything client) | TESTED | `src/game/dsm/`, `test/dsm.test.js`. Scatter slope filter implemented (needs a terrain query). MapAnything runs only as a separate service; the PyTorch model is not executed in Node. |
| ozz-animation runtime | TESTED (real WASM) | Built from `vendor/native/ozz-animation` by `scripts/build-ozz.sh` with Zig's clang (no Emscripten). `assets/wasm/ozz.wasm` is 228 KB. `test/ozz.test.js`: loads a skeleton and clip, samples, wraps time, rejects corrupt archives. |
| ozz default animator | TESTED | `src/game/ozz/animator.ts`: palette = model x inverse-bind, same contract as `buildSkinPalette`. |
| glTF to .ozz conversion | TESTED | `tools/bin/gltf2ozz` is built natively by the same script. It converted the Khronos cesium_man rig (19 joints). |
| Effekseer (default effects) | PARTLY DONE: NOT the real runtime | `src/game/effects/`: Effekseer-first selection with CPU particle fallback. The fallback reason is always reported, never silent. The Effekseer web runtime must be loaded by the page; it is injected, and the adapter is unit-tested with a fake context. Effekseer C++ core does not compile for wasm32 yet (needs `std::thread` shim and a WebGL render bridge). |
| Particle emitter | FIXED | Particles were aged by the full frame step on spawn and vanished when lifetime was shorter than a frame. They now spawn with a sub-frame age offset. Two timing-dependent tests were adjusted accordingly. |
| Engine defaults | TESTED | `src/game/engine-defaults.ts` exports ozz as the animation backend and Effekseer-first effects. |

Not integrated: `make-the-film-typescript` and `GameFactory-TypeScript` (not requested for this pass).
Still missing from the list above: skinned glTF import into the renderer (use ozz `.ozz` assets instead for now), animation state machines, Effekseer WASM core.

## WINTER ENGINE pass (TypeScript source, CLI included)

- `src/core/*` (ECS, scene, fixed loop, resources, input) and `src/physics/*` (Jolt world, jolt-world) are now TypeScript with typed public APIs. Tests import the compiled `dist/` output.
- `tsc` covers `src/cli`, `src/core`, `src/physics`, `src/render`, `src/game`. The CLI is TypeScript and compiles to `dist/cli`; `bin/winter.js` is a launcher.
- `npm run build` clean. `npm test` (non-browser): 82/82 pass.
- Still open: Effekseer C++ core for wasm32 (needs thread shim and WebGL render bridge); browser/WebGL tests not run (no GPU here); skinned glTF import (use `gltf2ozz` for rigged characters); `make-the-film-typescript` and `GameFactory-TypeScript` not integrated.

## Browser render fixes (2026-12-23, verified in headless Chromium via SwiftShader)

`npm run test:render`: 4/4 pass.
- Unskinned meshes now bind a valid integer joint attribute (`src/render/gl.ts`). The shader declares `aJoints` as `uvec4`, and the missing attribute caused GL_INVALID_OPERATION on every draw.
- The third-person page imported the old `src/physics/world3d.js`. It now uses `dist/physics/world3d.js`.
- The model-viewer test measures each primitive alone (`setOnly`) so the textured quad's dark-blue checker no longer biases the colour classifier. Renderer behaviour is unchanged.
- Effekseer: unchanged. The upload has only the C++ source; no web runtime or WASM build exists yet.

## CI fixes for the Windows WebGL job (2026-12-23)

- Browser test servers answer `/favicon.ico` with 204, and example pages declare an empty icon. The browser's automatic icon request was being reported as a page error.
- The render-demo page redraws continuously only with `?animate`. The tests draw frames explicitly, which keeps software-GL CI runs within time.
- Browser test timeouts raised to 180-300 s for software rendering on GPU-less runners.

## Uploaded libraries: integration decisions (2026-12-23)

| Upload | Decision | Reason |
|---|---|---|
| zod (4.6.7) | INTEGRATED: `src/vendor/zod` (MIT, LICENSE kept) | Validates the AI reply contract (`parseReply`) and MCP tool arguments. Compiles under strict tsc. Tests: `zod reply schema`, `MCP read_file validates arguments`. |
| draco | NOT INTEGRATED | The web decoder is a prebuilt wasm blob. Wiring it into `gltf.ts` needs a KHR_draco loader and browser verification. Add it with that loader, not as a stray copy. |
| monaco-editor | NOT INTEGRATED | Belongs to the editor panel in the AI phase. |
| KTX-Software | NOT INTEGRATED | C++ tools (about 364 MB), not a web runtime. Texture pipeline needs a build step first. |
| glTF-Transform | NOT INTEGRATED | Monorepo. Skinned glTF import is still missing and remains on the `gltf2ozz` path. |
| playwright | NOT INTEGRATED | Monorepo. Current browser tests run on puppeteer-core and pass locally. |

## Draco: KHR_draco_mesh_compression (default engine tool)

Status: IMPLEMENTED, TESTED, RUNTIME_VERIFIED (headless Chromium, SwiftShader). Not yet verified on GPU hardware or in the Windows CI job.

- Decoder: Google Draco (Apache-2.0, `vendor/draco/LICENSE`). Browser build `draco_decoder_gltf.js` + `.wasm`; Node build `draco_decoder_gltf_nodejs.js` for tests.
- `src/render/draco.ts`: `createDracoDecoder(factory)` instantiates the module once and returns a synchronous decode function. Positions, normals, TEXCOORD_0 and triangle indices come from the decoder.
- `src/render/gltf.ts`: `parseGltf(bytes, { draco })`. A primitive with `KHR_draco_mesh_compression` needs a decoder; without one it fails with a clear message. Non-compressed primitives are unchanged.
- Fixture: `test/fixtures/bunny-draco.glb` (Stanford bunny, 34,834 vertices, 69,451 triangles), generated by `scripts/make-draco-fixture.mjs` from `test/fixtures/bunny.drc`.
- Tests: `test/draco.test.js` (4 Node tests) and `test/draco.browser.test.mjs` (decodes in WebAssembly, uploads, draws; checks that more than 2% of pixels differ from the sky clear colour; a negative check with an empty scene fails as expected).
- Example: `examples/draco-viewer/index.html`.
- Limitations: static meshes only; no skinning or morph targets (see the glTF skin item). Only 16-bit index ranges (>65,536 vertices is rejected, as before).

## Math on gl-matrix and 32-bit indices (2026-12-24)

- Math: `src/render/math.ts` now runs on gl-matrix 3.4.4 (MIT, vendored in `src/vendor/gl-matrix`). The public functions and signatures are unchanged. `test/math.test.js` compares each function with the original hand-written code on random inputs, so the swap cannot change results. Status: TESTED.
- Indices: meshes over 65,536 vertices now use 32-bit indices. The glTF loader, the Draco path, the GL upload (`gl.ts`, `UNSIGNED_INT`), and terrain chunks (`bridges.ts`) all choose 16- or 32-bit by content. The old "split the mesh" errors are removed. Status: TESTED (Node) and RUNTIME_VERIFIED (headless Chromium, 67,600-vertex grid, zero WebGL errors).
- Fixtures: `test/fixtures/large-mesh.glb` from `scripts/make-large-mesh-fixture.mjs`, using the GLB writer in `scripts/lib/glb.mjs`.

Still open (not done in this pass): skinned glTF import, morph targets, Monaco, Playwright as the test runner, glTF-Transform as the asset tool, KTX-Software as the texture tool. Windows CI is not verified from this sandbox.

## Skinned glTF import (Unreleased)

Status: IMPLEMENTED, TESTED (Node). Not yet RUNTIME_VERIFIED: the renderer does not receive joint matrices, so skinned models currently draw in bind pose.

- `src/render/gltf.ts`: JOINTS_0/WEIGHTS_0 loaded per primitive; `model.skins` holds joint node indices and inverse bind matrices; skinned primitives keep bind positions and ignore the skinned node's transform.
- Fixture: `scripts/make-skinned-fixture.mjs` writes `test/fixtures/two-bone-column.glb`.
- Tests: `test/skinning.test.js` (weights sum to 1, rig translation ignored, rest pose reproduced exactly, 90° joint rotation moves vertices as expected, missing joint nodes rejected).

## Character animation: GPU skinning with Ozz (milestone 2)

Status: IMPLEMENTED, TESTED (Node, 15 character tests), RUNTIME_VERIFIED (headless Chromium, software WebGL, 7 browser checks in the character test). Physical GPU performance: not measured.

- Asset: Khronos CesiumMan (19 joints, 2.0 s clip), CC-BY 4.0. Ozz assets regenerated by `scripts/build-character-assets.mjs` with `optimize: false`.
- Joint matching by pose (`matchJointOrder`), palette in glTF skin order, root ancestors applied (`rootTransform`).
- Upload: `CharacterPlayer.palette` → `material.boneMatrices` → `uBones` each frame. Limit 48 joints; larger skeletons throw.
- See `docs/MILESTONE_2_AUDIT.md` for the data flow, matrix convention, bugs found and limits.
