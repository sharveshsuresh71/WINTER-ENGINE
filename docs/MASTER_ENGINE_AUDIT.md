# WINTER ENGINE master audit (Phase 0)

Scope: the repository as uploaded (not a Git checkout), version 0.4.0. Every claim below was checked with a command in this pass. Status labels: MISSING, IN_PROGRESS, IMPLEMENTED, TESTED, RUNTIME_VERIFIED, BLOCKED.

"Runtime caller" means a page under `examples/`, the CLI under `src/cli` or `bin/`, or another `src/` module that a runtime path uses. A module imported only by `test/` is not integrated.

## 0. Baseline (re-run in this pass)

- `npm run build`: exit 0.
- `npm test`: 162 pass, 0 fail.
- `npm run test:render` (headless Chromium): 8 pass, 0 fail.
- Git: not a repository. There is no branch, history, or working-tree state to inspect. Nothing was initialised.
- `test-output/` holds browser-test screenshots. `.gitignore` covers it.

## 1. Repository shape

| Area | Files | Lines | Notes |
|---|---|---|---|
| `src/cli` | 8 | 507 | CLI entry (`bin/winter.js` imports `dist/cli/winter.js`) |
| `src/core` | 5 | 318 | ECS, loop, input, scene, resources |
| `src/game` | 29 | 974 | Many subsystems; most are not runtime-connected (section 3) |
| `src/physics` | 1 | 689 | `world3d.ts`, the single physics authority |
| `src/render` | 14 | 1752 | WebGL2 renderer, GLTF, model, camera, shadow, clouds, ocean |
| `src/vendor` | 336 | 93249 | Vendored zod and other code |
| `examples` | 6 pages | | character, draco-viewer, large-mesh, model-viewer, render-demo, third-person |
| `test` | 28 files | | Node tests plus 8 browser tests |
| `scripts` | 6 | | Asset and fixture builders (`build-ozz.sh`, GLTF fixtures) |

Dependencies in `package.json`: runtime `jolt-physics ^1.1.2`. Dev: `@sparticuz/chromium`, `puppeteer-core`, `typescript`, `@types/node`. Recast Navigation, Ozz, Draco, meshoptimizer, glTF Transform, KTX2/Basis, Effekseer, Monaco and any AI provider SDK are NOT in `package.json`. Their code lives in `src/game/*` or `vendor/`, or is absent. See `ENGINE_DEPENDENCY_MAP.md`.

## 2. Entry points

- Runtime: there is no `WinterEngine.create()` or central application object. Each example page composes its own renderer, camera and physics directly. Verified by reading the example imports.
- Editor: no editor entry point in `examples/` or `bin/`. `game/runtime/editor` is referenced only by a test.
- CLI: `bin/winter.js` launches `src/cli/winter.ts`, which provides project commands and plugin and provider management. It is not a game runtime.
- Build: `tsc -p tsconfig.json` to `dist/`. No bundler. Examples load `dist/*.js` through import maps.

## 3. Subsystem status

Evidence is from the inventory and targeted search. Runtime caller = a page, CLI command, or runtime module that imports the code.

| Subsystem | Status | Runtime caller | Tests | Notes |
|---|---|---|---|---|
| Physics, `world3d.ts` (rigid bodies, heightfield, raycast, events) | TESTED, RUNTIME_VERIFIED for the third-person demo (earlier release, re-run in browser this pass) | `examples/third-person` | `physics.test.js`, `physics3d.test.js`, `game.test.js` | Authoritative |
| Physics, CharacterVirtual controller and public API | TESTED (Node 16+26+3 tests, browser 1+1) | `examples/third-person` via legacy wrappers; new API used directly only by the browser fixture | `character-api.*`, `character-controller.test.js`, `character.*` | Public API: `docs/CHARACTER_CONTROLLER.md` |
| Physics, `jolt-world.ts` | REMOVED in Milestone 3 | none | none | Duplicate, deleted |
| Character motor, `game/runtime/character-motor.ts` | IMPLEMENTED, not connected | none | `runtime-systems.test.js` | Non-authoritative; kept because its test cannot be deleted |
| Renderer, WebGL2 (`render/renderer`, `gl`, `math`, `geometry`) | TESTED; RUNTIME_VERIFIED for examples in headless Chromium (software GL) | 4 example pages | `render.*`, `water-sky`, `model-viewer`, `draco`, `large-mesh` browser tests | Software GL only; no GPU claim |
| GLTF/GLB import (`render/gltf`, `draco`) | TESTED | `model-viewer`, `character`, `draco-viewer`, `large-mesh` | `gltf.test.js`, `draco.test.js` | |
| GPU skinning (`game/runtime/skinning`) | TESTED in unit tests | no direct import from examples; the character example imports `render/renderer` and `game/ozz/index`, and which skinning path it takes was NOT verified | `skinning.test.js` | Verify before claiming runtime use |
| Ozz animation (`game/ozz/index`, `playback`, `joint-map`) | TESTED in unit tests (`ozz.test.js`) | `examples/character` imports `game/ozz/index` | `ozz.test.js` | `ozz` and `playback` have no runtime caller of their own |
| Animation runtime (`game/runtime/animation`) | TESTED in unit tests | none | `runtime-systems.test.js` etc. | Not connected to the character example |
| Terrain (`game/terrain3d`) | TESTED; RUNTIME_VERIFIED in third-person browser test | `examples/third-person` | `game.test.js` and others | Mesh via `game/bridges.ts` |
| Grass (`game/godot-grass`) | TESTED in unit tests | third-person demo via `bridges.ts`, per FEATURE_STATUS | unit tests | |
| Ocean (`render/ocean`) | TESTED in unit tests and a browser test | `src/cli/plugins.ts` reference only; the water-sky browser test | `water-sky.browser.test.mjs` | |
| Clouds (`render/clouds`) | TESTED in unit tests | `src/cli/plugins.ts` reference only | `render.test.js` | |
| Shadows (`render/shadow`) | IMPLEMENTED, no test | imported by `src/render/renderer.ts`, so reached through the renderer; not verified in a running example | none | No test file mentions it |
| Engine core (`core/ecs`, `loop`, `scene`, `input`, `resources`) | TESTED in unit tests | `core/loop`, `core/scene`, `core/input` referenced by examples or bin only in part | `core.test.js` | Not used as the application lifecycle. Examples manage their own loop |
| LOD (`game/runtime/lod`) | TESTED in unit tests | none | `runtime-systems.test.js` | |
| Particles (`game/runtime/particles`), effects (`game/effects`) | TESTED in unit tests | none | `runtime-systems.test.js` | No runtime caller |
| Audio (`game/runtime/audio`) | TESTED with mocks only | none | `runtime-systems.test.js` | Device playback NOT verified |
| Editor (`game/runtime/editor`) | TESTED in unit tests | none | `runtime-systems.test.js` | No editor UI exists |
| Navigation (`game/recast-navigation`) | IMPLEMENTED, tested in unit tests | `src/cli/plugins.ts` reference only | unit test | Not a runtime path; no Recast WASM in dependencies |
| Dynamic-state/Scripting (`game/dsm`) | IMPLEMENTED in unit tests | none | `dsm.test.js` | |
| Limboai, netfox, meshoptimizer (`game/*`) | IMPLEMENTED, no test file names them | none | none | Unverified |
| CLI (`src/cli`) | TESTED (CLI tests in `winter.test.js`) | `bin/winter.js` | `winter.test.js` and related | |
| AI providers (`cli/providers`, `cli/mcp`) | IMPLEMENTED in unit tests | CLI only | unit tests | Not an in-engine assistant |
| Effekseer, Monaco, KTX2/Basis, glTF Transform, Recast WASM | MISSING | none | none | Named in the master prompt; not present |
| Asset pipeline (import, optimise, LOD, cache) | IN_PROGRESS | `scripts/` builders | fixtures and `gltf`/`draco` tests | No general pipeline, cache, or validation layer |
| Build and export | IN_PROGRESS | `npm run build` | build only | No game build or export command |

## 4. Known defects found in this audit

1. `world.jolt`, `system`, `bi` were removed in Milestone 3, but earlier docs (`docs/ENGINE_AUDIT.md`, `INTEGRATION_MATRIX.md`) may still describe them. They need updating.
2. `FEATURE_STATUS.md` and `CHANGELOG.md` have not been updated for Milestones 3 phases 1 to 4. Phase 8 of Milestone 3 is still open.
3. Several docs claim things that no runtime caller uses (audio, particles, effects, editor). The status table above is the corrected view.
4. `addBody` leaks the shape-settings object on each rigid body (pre-existing, controller path fixed in Phase 4).
5. Heightfield, box and sphere shapes are created via `*ShapeSettings.Create().Get()` without freeing the settings or result (pre-existing).

## 5. Resource ownership (summary)

- Physics world: owns the Jolt interface, filters, contact listener and every body and controller. Freed by `destroy()`, which is idempotent.
- Character controllers: own `CharacterVirtual`, `ExtendedUpdateSettings` and a gravity vector. Freed by `dispose()`.
- Renderer and GPU resources: see `render/gl`. Context-loss recovery is NOT implemented (no handler found; verified by search for `webglcontextlost` returning no match).
- Audio and effects: no runtime lifecycle; only mocks.

## 6. Platform limitations

- Browser: tested only in headless Chromium with SwiftShader (software WebGL). No GPU, device audio, or mobile test.
- Node: Node 22 used here; `package.json` declares `>=18`, not tested on 18.
- Physics: Jolt is WASM, single-threaded build used.

## 7. Verification evidence

- Baseline runs listed in section 0.
- Inventory and grep checks listed in section 3; method: search for import paths under `src`, `examples`, `bin`, `src/cli`, `test`.

## Milestone 0 re-verification (2026-12-24)

Commands and results, run in this session:

| Check | Command | Exit | Result |
|---|---|---|---|
| Build | `npm run build` | 0 | passes |
| Unit | `npm test` | 0 | 181 pass, 0 fail |
| Browser/render | `npm run test:render` | 0 | 9 pass, 0 fail |

Toolchain: Node v22.24.0, npm 10.9.9, rustc/cargo 1.97.0. Wine not installed. Repository is not a Git checkout.

Desktop prerequisites on this Linux host (Tauri evaluation):
- `@tauri-apps/cli` 2.13.1 is available from npm.
- webkit2gtk-4.1, gtk+-3.0 and libsoup-3.0 are NOT installed, so a Tauri window cannot be built or launched on this host yet.
- The Windows Rust target is not installed; `makensis` (NSIS) and `cargo-xwin` are not installed.
- No Windows machine is available, so Windows runtime verification is BLOCKED.

Status of the spec's named subsystems, based on runtime callers (not tests):
- Physics, character controller, renderer, terrain: connected through `createEngine` in the third-person example.
- Animation (Ozz/skinning): used by the character example only; not connected to physics or the engine loop. IN_PROGRESS.
- Audio, navigation, particles/effects, input, scripting: no runtime caller outside tests. TESTED only where unit tests exist. MISSING as runtime features.
- Editor (`game/runtime/editor`): no runtime caller. MISSING as an application.
- Desktop shell, project manager, scene save/load, Windows export: MISSING.
- AI assistant (`src/cli`, providers): configuration and CLI only; no in-editor assistant. MISSING.
