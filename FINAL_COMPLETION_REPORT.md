# Final completion report: "Remaining fix" roadmap, items 37-116

Date: 2026-12-28. Working copy: `WINTER-ENGINE-main` (not a git repository; changes are files in the working copy).
This report replaces earlier completion claims where they disagree. Historical files now carry a pointer to this one.

Status legend used below:

| Status | Meaning |
|---|---|
| **DONE** | Code exists in the working copy and automated tests for it pass in this environment (stated per row). |
| **PARTIAL** | Some implementation and/or tests exist, but a stated part of the item is missing, not integrated, or not verified. |
| **NOT DONE** | No implementation found (grep/source inspection). |
| **NOT VERIFIED / BLOCKED** | Implementation may exist, but the item needs hardware, a real GUI/app session, a clean machine, or live services that were not available here. |

## 1. What was added or fixed in this pass

| Change | Files |
|---|---|
| Script sandbox escape closed: no host object or host function is put in the vm context; state is parsed inside the context, `log` is defined in the context; output is returned as a JSON string; result-size cap added | `desktop-electron/backend/script-runner.cjs` |
| Sandbox runtime selection: the child is started with Node's permission model and **no network grant**; host picks `WINTER_NODE` -> plain Node -> `node` on PATH -> Electron in Node mode; probes the runtime and reports `networkIsolated` truthfully; strips `NODE_OPTIONS`/`NODE_PATH` from the child; adds `runtimeInfo()` | `desktop-electron/backend/script-sandbox.cjs` |
| Sandbox tests: host-constructor escape attempts refused; raw network denial under the permission model; sandbox never passes a network grant; selected runtime reports real network isolation; oversized result rejected | `test/electron-gameplay-sandbox.test.js` |
| AI game creation and repair on the shared registry: deterministic natural-language planner, asset selection, `createGame` (approval, unknown-ref handling, rollback on failure), failure diagnosis, runtime diagnosis, performance analysis, repair loop with approval + rollback, debugging brief | `src/ai/game-builder.ts`, `test/ai-game-builder.test.js` |
| Animation state machine: states, parameters, conditions (numeric/boolean/trigger, any-state, priority), exit time, crossfades, transition log | `src/game/runtime/animation-state-machine.ts`, `test/animation-state-machine.test.js` |
| Two-bone IK, aim rotations, look-at delta | `src/game/runtime/ik.ts`, `test/ik-retarget.test.js` |
| Skeleton retargeting by bone name: world rotation deltas from bind pose, height-scaled root motion, aliases, unmatched bones keep bind pose | `src/game/ozz/retarget.ts`, `test/ik-retarget.test.js` |
| `SceneStore.read()` accessor on `ToolRegistry` (scene + version for builders) | `src/ai/registry.ts` |
| Exports | `src/game/runtime/index.ts`, `src/game/ozz/index.ts` |
| Windows test fixes (path separators): `test/local-ai.test.mjs` expected `resolve('/games/demo')`; `test/winter.test.js` expected `resolve('/p')` | those test files |
| Exported player honours the scene's shadow setting (item 42): `environment.shadows.enabled` and `environment.shadows.quality` (`low` 512 / `medium` 1024 / `high` 2048, clamped to the GPU's max texture size) now pick the shadow map instead of the automatic GPU tier, whose low preset (software/unrecognised renderer) silently dropped shadows a scene had explicitly enabled. Other tier defaults (render scale, bloom, SSAO) are unchanged | `desktop-electron/player/player.js` |
| Browser input adapter fixture: added `<link rel="icon" href="data:,">` so headless Chrome's automatic `/favicon.ico` request no longer 404s and fails the test's failed-request check | `test/fixtures/input-adapter.html` |
| Stale docs reconciled with pointers/corrections | this file; banners in `WINTER_ENGINE_MASTER_COMPLETION.md`, `FEATURE_STATUS.md`, `STATUS_RUN14.md`, `AI_REGISTRY_STATUS.md`, `AI_COMPLETION_STATUS.md`, `CI_STATUS.md`, `VERIFICATION.md`, `KNOWN_LIMITATIONS.md`, `CHANGES_ELECTRON_HARDENING.md`, `docs/WINDOWS_BUILD_STATUS.md`; updated network-sandbox limit in `ELECTRON_STATUS.md`; Node/sandbox version note and status pointer in `README.md` |

Dependency note: `puppeteer-core@25.13.0` (already listed in `package.json` / `package-lock.json`) was missing from
`node_modules`; it was installed with `npm install --no-save --ignore-scripts puppeteer-core@25.13.0` to run the
existing browser tests. `package.json` and `package-lock.json` were not edited.

## 2. Verification actually run (this Windows machine, Node v26.14.0, Chrome installed locally)

| Command | Result |
|---|---|
| `node node_modules\typescript\bin\tsc -p scripts/winter.tsconfig.build.json` | exit 0, no errors |
| `node scripts/run-engine-tests.mjs` (unit suite, rebuilds `dist/`, excludes `*.browser.test.mjs` and `*.live.test.mjs`) | **105 files, 808 tests, 796 pass, 0 fail, 12 skipped, exit 0** (run 18:19:02-18:19:37 local time; the previous run after the Windows path fixes gave the same totals) |
| `node --test test/electron-gameplay-sandbox.test.js` | 24 tests, 24 pass, 0 fail |
| `node --test test/ai-game-builder.test.js test/animation-state-machine.test.js test/ik-retarget.test.js test/local-ai.test.mjs` | 40 tests, 40 pass, 0 fail |
| `node --test test/winter.test.js` | 15 tests, 15 pass, 0 fail |
| `npm run desktop:ui` | succeeded (compiled engine + Babylon editor bundles copied) |
| `npm run build:babylon-bridge` | succeeded (3.45 MB, Babylon 9.40.0) |
| `CHROME_PATH=<Chrome> node --test --test-timeout=180000 test/*.browser.test.mjs` (all 26 browser files, before `desktop:ui`/bridge build) | 67 tests, 62 pass, **5 fail** (see below) |
| Same 5 browser files re-run after building the missing artifacts | **19 tests, 19 pass** across the 5 files, each confirmed after its fix: `asset-browser` + `input-adapter` 10/10, `p2` + `audio-engine` + `babylon` 9/9 |
| All 26 browser files with `--test-concurrency=2 --test-timeout=180000` after the fixes | **26 files, 67 tests, 67 pass, 0 fail, 0 skipped, exit 0** (110 s). An attempt just before it gave 66/67: `audio-engine` "spatial voices attenuate..." hit the 120 s Puppeteer protocol timeout while other work was loading the machine; the same test passed 7/7 alone, 11/11 alongside `asset-browser`, and in this rerun |

Browser failures in the first run and what they were:

- `asset-browser.browser.test.mjs`, `babylon.browser.test.mjs`, `input-adapter.browser.test.mjs`: 404s for
  `/engine/render/*.js` and `/dist/babylon-bridge.js`. These files are build outputs produced by `npm run desktop:ui`
  and `npm run build:babylon-bridge`, which `.github/workflows/windows.yml` runs before the browser step. They were
  absent in the first ad-hoc run. After building them, `babylon` and `input-adapter` still failed in a batch for two
  smaller reasons: `input-adapter.browser.test.mjs` counted a failed request for the browser's automatic
  `/favicon.ico` (fixed by adding a data-URI icon to `test/fixtures/input-adapter.html`); `asset-browser` failed in a
  batch run while `desktop/ui/app.js` and `index.html` were being changed in the working copy at the same time (it
  passed 4/4 when run alone, and 4/4 again in the final re-run). These are test/harness fixes, not product code.
- `audio-engine.browser.test.mjs` "spatial voices attenuate with distance": timed out in the first batch run
  (`Runtime.callFunctionOn` protocol timeout after 120 s) while it passed 7/7 alone in 3.7 s. In the re-run with
  fewer parallel browser processes it passed 7/7.
- `p2.browser.test.mjs` "exported game renders multiple terrains with shadows...": `document.body.dataset.shadows`
  was `"0"` instead of `"1"`. This was a real defect (item 42): the exported player resolved the automatic quality
  tier from the GPU, and a software/unrecognised renderer (headless Chrome's SwiftShader here) gets the `low` tier,
  whose preset has no shadow map - even though the scene explicitly sets `environment.shadows = { enabled: true,
  quality: "medium" }` and the `quality` field was ignored. `player.js` now builds the shadow map from the scene's
  shadow setting (`low` 512, `medium` 1024, `high` 2048, clamped to the GPU's max texture size) and keeps the tier
  for render scale, bloom and SSAO. The test passes (1/1), including the gameplay-state reload checks.

Note on the working copy: other edits (desktop UI files under `desktop/ui/`, `src/physics/world3d.ts`,
`src/game/runtime/play-session.ts`, `desktop-electron/backend/commands.cjs`, `desktop-electron/main.cjs`,
`desktop-electron/backend/static-server.cjs`) were being written by another session during this pass. The results
above are from the tree at the times stated; the unit run at 18:19:02 compiled cleanly and finished with 0 failures.

Not run / not available: `npm ci` on a clean checkout, GitHub Actions CI (`windows.yml`, `desktop-windows.yml`),
Electron GUI launch, electron-builder NSIS installer, clean Windows VM, live AI providers (Ollama, LM Studio,
llama.cpp, ChatGPT, Claude Desktop, OpenCode). No live-service test result is claimed anywhere in this report.

## 3. Item status (37-116)

Evidence keys: **U** = unit suite (`scripts/run-engine-tests.mjs`), **B** = browser suite (headless Chrome via
`test/*.browser.test.mjs`), **S** = sandbox tests, **G** = `test/ai-game-builder.test.js`,
**A** = `test/animation-state-machine.test.js` + `test/ik-retarget.test.js`.

### Renderer / GPU (37-48)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 37 | Actual WebGPU detection | DONE (engine level) | `src/render/gpu-capabilities.ts` `detectGraphics` uses `navigator.gpu.requestAdapter` and adapter info; `test/gpu-webgpu-detect.test.js` (hardware adapter, fallback flagged software, no info, no `navigator.gpu`); browser detection in `test/gpu-quality.browser.test.mjs`. No real WebGPU device was available here; the WebGL 2 path is what headless Chrome reports. |
| 38 | Complete GPU capability report | DONE (engine level) | `GraphicsCapabilities` (api, renderer, vendor, software, limits, extensions, webgpu, missing); `test/gpu-quality.test.js`, `gpu-quality.browser.test.mjs` passed in B. |
| 39 | GPU-based quality-tier selection | DONE | `chooseQuality`; `test/gpu-quality.test.js` (unsupported, WebGL 1, software -> low, RTX classes, override + limited fallback, small texture limit). |
| 40 | Quality presets -> renderer settings | DONE (engine level) | `PRESETS` in `src/render/quality.ts`, `applyQuality` in `src/render/quality-apply.ts`; `test/quality-switch-leaks.test.js` (U), `phase3-quality.browser.test.mjs` and "each quality tier renders a real frame / switching tiers at runtime is exact" in `gpu-quality.browser.test.mjs` (B). |
| 41 | PBR material rendering | PARTIAL | `src/render/gltf.ts` parses base colour, metallic/roughness factor and textures, normal and emissive textures; `render-pixels.browser.test.mjs` measures "PBR: a smooth metal sphere has a brighter..." highlight. No full PBR BRDF/IBL (ambient is constant, no HDR environment); not verified on other GPUs. |
| 42 | Shadow quality / settings | PARTIAL | `DirectionalShadowMap`, light-matrix math test (`render-shadow-matrix.test.js`), pixel test "a box above the floor darkens the floor when shadows are on" (B). Scene `environment.shadows` (`enabled`, `quality` low/medium/high) is validated in `desktop-electron/backend/environment.cjs`. Fixed here: the exported player now builds the shadow map from the scene's setting (`low` 512, `medium` 1024, `high` 2048, capped by GPU max texture size) instead of the automatic GPU tier (whose `low` preset silently dropped shadows a scene explicitly asked for); `test/p2.browser.test.mjs` passes (B). Editor GUI shadow controls (inspector panel) and shadow quality across presets not verified visually. |
| 43 | Post-processing config | PARTIAL | `PostProcess` (`src/render/post.ts`), `PostSettings`; pixel tests for bloom and SSAO pass in B; no editor post-processing panel verified. |
| 44 | GPU particle simulation | NOT DONE | `src/render/gpu-particles.ts` only draws a CPU-supplied particle buffer in a point shader; there is no GPU-side simulation pass. |
| 45 | LOD transitions | DONE (engine level) | `selectLod`, `LodHysteresis`, `lodIndex` in `src/game/runtime/lod.ts`; `test/phase3-lod.test.js` (U), `applyQuality` LOD thresholds. Not wired to an editor UI. |
| 46 | Instancing / draw-call batching | PARTIAL | `InstanceCuller` groups visible instances by LOD (`src/game/runtime/render-batching.ts`, `test/render-batching.test.mjs`); no true GPU instanced draw path verified. |
| 47 | Large-scene / GPU memory tests | PARTIAL | `test/large-mesh.test.js` + `large-mesh.browser.test.mjs` (mesh over 65k vertices), `phase4-cleanup.test.js`, `quality-switch-leaks.test.js`. No long-running GPU memory growth measurement. |
| 48 | Renderer fallback and device-loss recovery | DONE (engine level, headless Chrome) | `test/render-context-loss.browser.test.mjs` passed in B: stopped drawing while lost, rebuild on restore, no reaction after dispose. Fallback messaging covered by `chooseQuality` tests. |

### Animation (49-56)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 49 | Animation state machine | DONE (library) | NEW `AnimationStateMachine` (`src/game/runtime/animation-state-machine.ts`); `test/animation-state-machine.test.js` (A): states, validation, looping, `play`, non-looping clamp. Not wired into the desktop UI or gameplay entities. |
| 50 | Blending | DONE (library) | Existing `ozz` blending/crossfade (`test/ozz-blend.test.js`, `ozz-crossfade.test.js`) plus smoothstep crossfade in the new state machine (A). |
| 51 | Transition conditions / parameters | DONE (library) | Number, boolean, trigger (consumed on fire), `any`-state, exit time, priority, ordered conditions, invalid definitions rejected (A). |
| 52 | Inverse kinematics | DONE (math), PARTIAL (integration) | NEW `solveTwoBoneIK` (clamping, pole vector, degenerate pole), `aimRotation`, `quatFromTo`, `lookAtDelta` in `src/game/runtime/ik.ts`; `test/ik-retarget.test.js` (A). Not yet applied to skinned poses in `PlaySession`/editor. |
| 53 | Retargeting | DONE (library), PARTIAL (integration) | NEW `buildRetargetMap`, `retargetPose`, `retargetPoseByName`, `normalizeBoneName` in `src/game/ozz/retarget.ts`; world rotation deltas from bind pose, height-scaled root motion, aliases, `requireAll`, unmatched bones keep local bind pose (A). Not yet wired to clip import/playback. |
| 54 | Skeletal skinning | DONE (engine level) | `test/skinning.test.js`, `ozz.test.js`, `play-animation.test.js`, phase4 suites (U). Not verified on a character in the desktop GUI. |
| 55 | Animation authoring UI | NOT DONE | The desktop inspector only selects a single skeleton/clip (`desktop/ui/app.js`); no state-machine/graph authoring UI exists. `test/desktop-editor.browser.test.mjs` is not in the 26 browser files run here (needs the desktop UI harness) — not verified. |
| 56 | Animation editing <-> scene commands | PARTIAL | `setAnimation` in `desktop/ui/scene-commands.js` and `entity_set_animation` in `src/ai/scene-tools.ts` exist (clip + loop only; `test/editor-scene-commands.test.js`). The new state machine, IK and retargeting have no scene commands. |

### Terrain, world, navigation (57-65)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 57 | Terrain authoring tools | PARTIAL | Backend `addTerrain`/`addEdit` (`desktop-electron/backend/terrain.cjs`), `src/game/terrain3d`, acceptance test `test/electron-terrain-debug-acceptance.test.js`, `test/p2.browser.test.mjs` exports a game with terrain (browser result above). No full GUI terrain editor verified. |
| 58 | Terrain streaming | NOT DONE | No streaming/chunk unload code found. |
| 59 | World memory management | NOT DONE | No world-level streaming/unload manager found; only per-resource disposal tests. |
| 60 | Origin rebasing | NOT DONE | No rebasing code found. |
| 61 | Hierarchical LOD | NOT DONE | Per-object LOD only (`lod.ts`); no HLOD/cluster merging. |
| 62 | Navigation baking | PARTIAL | `src/game/recast-navigation/native.ts`, `scene-bake.ts` (`bakeNavigationFromScene`); `test/recast-native.test.js`, `navigation-agent.test.mjs` (U). Not verified in editor or exported game. |
| 63 | Dynamic navigation obstacles | PARTIAL | `NavigationObstacle` is part of `NavigationAgentOptions` (steering-style avoidance in `navigation-agent.ts`); no navmesh tile rebuild / Detour obstacle API usage found. |
| 64 | Crowd avoidance | PARTIAL | Separation/avoidance in `src/game/ai/steering.ts` (`avoidCircles`) and `navigation-agent.ts`; `test/phase345-agent.test.js`, `navigation-agent.test.mjs`. No crowd benchmark. |
| 65 | Large-world / performance tests | PARTIAL | `phase345-agent.test.js`, `physics-soak.test.js`, `large-mesh.*`, `render-batching.test.mjs`; no large-world benchmark harness. |

### Audio and UI (66-73)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 66 | Audio occlusion | DONE (engine level, browser) | `src/game/runtime/audio.ts` occlusion amount; `test/audio-engine.browser.test.mjs` ("spatial occlusion accepts a bounded amount and reverb is controllable") passed. Not measured by ear or in a real device. |
| 67 | Spatial audio | DONE (engine level, browser) | `playAt` with listener position/max distance; `audio-engine.browser.test.mjs` spatial attenuation test (result in section 2; passed when run alone). |
| 68 | Audio mixer / authoring UI | PARTIAL | Per-voice volume/loop and master controls exist in `audio.ts`; the desktop inspector has volume/loop fields. No multi-bus mixer or authoring UI. |
| 69 | UI document serialization round-trip | PARTIAL | `UiDocument` + `validateUiDocument` + `UiAuthoringDocument` (`src/ui/authoring.ts`); only validation is tested (`test/ui-authoring.test.mjs` asserts duplicate ids and unsupported kinds). No dedicated JSON round-trip test. |
| 70 | UI authoring workflows | PARTIAL | `UiAuthoringDocument` supports atomic `update`/`add`/undo/redo; no GUI authoring panel or workflow test. |
| 71 | Reliable runtime UI mounting | PARTIAL | `UiCanvasRuntime` (`src/ui/runtime.ts`), `ui-renderer.browser.test.mjs` passed in B; not verified inside exported games or Electron. |
| 72 | Input / focus / event handling | PARTIAL | `UiInteraction`, hit testing, focus in `src/ui/ui.ts`; `test/ui-core.test.js`, `test/input-adapter.browser.test.mjs` (result above). |
| 73 | Font / text rendering | PARTIAL | BMFont parsing/layout in `src/ui/font.ts`, `font-manager.ts`; `test/ui-core.test.js`, `test/ui-renderer.browser.test.mjs` (B). Not verified on a real device/GUI. |

### Asset pipeline (74-79)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 74 | Asset reimport | NOT DONE | No reimport command found; import exists (`project.cjs` import, `test/electronic` asset tests), re-importing a changed file is not implemented/tested. |
| 75 | Dependency tracking | PARTIAL | `assetUsage` / `sceneReferences` in `desktop-electron/backend/asset-workflow.cjs`; "usage tracking" asserted in `test/asset-pipeline.test.js`. |
| 76 | Missing / corrupt asset detection in editor | DONE (backend/core) | `checkAssets` / `signatureProblem` in `src/core/asset-check.ts`, `test/asset-check.test.js` (missing, corrupt, truncated, duplicates); backend `test/asset-pipeline.test.js`. Editor UI surfacing not verified in GUI. |
| 77 | Asset validation in export | DONE (backend) | `desktop-electron/backend/export-game.cjs` + `test/asset-pipeline.test.js`, `test/electron-export-verify.test.js` (U). |
| 78 | Asset placement / transform | DONE (engine level) | `placeAsset` (`asset-workflow.cjs`), `asset_place` registry tool, `test/asset-pipeline.test.js`, `test/ai-game-builder.test.js`, `test/asset-browser.browser.test.mjs` (result in section 2). |
| 79 | Asset changes propagate to packaged games | NOT VERIFIED | Export copies files at export time; no test that a changed asset updates an already exported/packaged game. |

### Security-critical scripting (80-88)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 80 | Replace unsafe `new Function` runtime | PARTIAL | Gameplay/Electron script execution uses `script-runner.cjs` (vm, no host objects, `codeGeneration` strings/wasm off); `RuntimeScriptSystem` (`src/game/runtime/script-runtime.ts`) still compiles trusted scripts with `new Function` and was not migrated. |
| 81 | Browser Worker sandbox | NOT DONE | No Worker sandbox code or browser test. |
| 82 | Electron runner unified with one execution path | PARTIAL | `commands.cjs` `script_run` and `acceptance.cjs` both go through `script-sandbox.cjs` -> `script-runner.cjs` (tested in S). The engine runtime and browser path are separate. |
| 83 | Genuine network isolation | DONE on Node >= 22.13 / PARTIAL in Electron 33 package | S proves: `--permission` without a network grant fails sockets with `ERR_ACCESS_DENIED`; the sandbox selects a runtime by probing actual denial; the sandbox never passes a network grant. Host-object escape is refused (`log.constructor.constructor('return process')` -> "Code generation from strings disallowed"). Limit: Electron 33 bundles Node 20.18.3, whose permission model has no network resource; when no newer Node exists the fallback reports `networkIsolated: false` (verified by running the sandbox under Electron's binary with Node mode). |
| 84 | Memory / CPU / execution-time / output limits | DONE | Heap cap 48 MB (memory bomb test), vm timeout + host `SIGKILL` (endless loop test), 20,000-char source cap, 2 MB result cap (new test), 100 log lines x 500 chars. All in S. |
| 85 | Runtime debugger | NOT DONE | No debugger. |
| 86 | Breakpoints / variable inspection | NOT DONE | No debugger/breakpoints. |
| 87 | Performance profiler | PARTIAL | `profiler` core + overlay helpers (`test/profiler.test.js`, `profiler-overlay.test.js`), profiler panel in desktop UI (unverified). No GPU profiling. |
| 88 | Runtime error collection / diagnostics | PARTIAL | `ScriptDiagnostic` with phase/message/stack and retry (`test/script-recovery-diagnostics.test.js`), `test/electron-diagnostics.test.js`, `diagnoseRuntime` in `src/ai/game-builder.ts` (G). No persistent crash reporting. |

### Export and release (89-94)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 89 | Verify standalone Windows export | NOT VERIFIED | Export tests pass on Windows (`electron-export-game.test.js`, `electron-export-verify.test.js`, `export-source-zip.test.js`, `game-export.browser.test.mjs` in B). No packaged Windows desktop build or standalone export was launched on a clean machine. |
| 90 | Asset / dependency packaging | PARTIAL | Export copies referenced assets and writes a SHA-256 manifest: `test/asset-pipeline.test.js`, `test/electron-export-game.test.js`, `electron-export-verify.test.js`. Uses a fake engine fixture in several tests. |
| 91 | Exported game runtime bootstrap | PARTIAL | `test/p2.browser.test.mjs` (exported two-terrain game rendered in Chrome with shadows, physics, gameplay save across reload) and `test/game-export.browser.test.mjs` pass in B. Not run in the Electron player window. |
| 92 | Clean exported games without dev deps | NOT VERIFIED | No test runs an export with `node_modules` removed / on a clean machine. |
| 93 | Installer / update workflow | NOT VERIFIED | `desktop-electron` has electron-builder NSIS config (`npm run dist`), not run here; no update mechanism test. |
| 94 | Clean-machine release acceptance tests | NOT DONE / BLOCKED | Needs a clean Windows VM and installer; not available here. |

### AI game creation / repair (95-104)

All in `src/ai/game-builder.ts`, tested in `test/ai-game-builder.test.js` (G, 14 tests) against the real `ToolRegistry`,
`SceneStore` and `sceneTools`. The planner/proposer are injectable; the deterministic planner and rule-based
diagnosis are what was tested. No live LLM was called.

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 95 | Natural-language game creation | DONE (deterministic planner; injectable model planner) | `planGame`, `createGame` (G): request -> round-registry steps; unknown words still build ground + player; injected async planner supported. A model-driven planner was not tested against a live model. |
| 96 | AI scene / entity creation | DONE | `createGame` creates entities through `entity_create`/`entity_set_physics`/`entity_set_component` with approval on each write, `$entity:Name` reference resolution, rollback of already-committed steps on refusal/failure/unknown ref (G). |
| 97 | Automatic asset selection and placement | DONE | `selectAssets` (name/tag ranking, focused-role bonus, unrelated excluded), `asset_place` step generated for non-audio assets (G). |
| 98 | AI component configuration | DONE (covered components) | Plan configures Character, Light, RigidBody via `entity_set_physics`/`entity_set_component` (G). Components outside the planner are not generated. |
| 99 | AI build / test workflow | PARTIAL | `repairLoop` runs a caller-supplied `verify` (rounds, history passed to verifier). No built-in project build/test runner is invoked by the module. |
| 100 | Automatic error diagnosis | DONE | `diagnoseText` / `diagnoseFailures`: missing asset, build, scene, physics, script, test, network, unknown; script diagnostics always classified as script (G). |
| 101 | AI repair with approval + rollback | DONE | `repairLoop`: each fix is a registry call (approval required); a failed repair undoes every applied fix in reverse; declined approval reported as `declined: true`; empty proposals stop cleanly (G). |
| 102 | Runtime issue diagnosis | DONE | `diagnoseRuntime` combines errors, missing assets, script diagnostics and performance; errors sorted first (G). |
| 103 | AI performance analysis | DONE | `analyzePerformance`: frame-time percentiles, fps, low-1% fps, budgets for average/p95/spikes/GPU p95/draw calls/triangles/bodies/memory, each with a concrete suggestion (G). Rule-based, not model-based. |
| 104 | AI debugging assistance | DONE | `assistDebugging` prioritised brief with next steps (G). |

### Verification, docs, report (105-116)

| # | Item | Status | Evidence and limit |
|---|---|---|---|
| 105 | Fix both current Windows CI failures | DONE for the two unit failures found here | On Windows the full unit suite failed in `test/local-ai.test.mjs:76` (`'C:\\games\\demo'` vs `'/games/demo'`) and `test/winter.test.js:32` (`'C:\\p'` vs `'/p'`). Both tests now expect `resolve(...)`. Unit suite result in section 2. The GitHub workflow itself was not run. |
| 106 | Verify engine unit tests | DONE | `node scripts/run-engine-tests.mjs` (18:19 local): **105 files, 808 tests, 796 pass, 0 fail, 12 skipped, exit 0**. The 12 skipped tests are skipped by the tests themselves (hardware/install-dependent guards in the suite). |
| 107 | Browser integration tests | DONE (headless Chrome, this machine) | 26 files, 67 tests, **67 pass, 0 fail, 0 skipped**, exit 0 in the final full run (section 2). One intermittent timeout was seen in the audio spatial test under CPU load; it passed on rerun and alone. Hardware-GPU rendering, pointer lock and real gamepads are not exercised by headless Chrome (tests say so themselves). |
| 108 | Electron integration tests | PARTIAL | `test/electron-*.test.js` backend suites pass in U (sandbox, export, MCP, saves, restore, acceptance, etc.). The Electron app binary was not launched; no GUI E2E. |
| 109 | Rendering / GPU tests | DONE in this environment (headless Chrome) | `render-pixels`, `gpu-quality`, `render-context-loss`, `large-mesh`, `render.browser`, `water-sky`, `phase3-quality`, `phase3-lod` unit tests; see B. GPU model/driver on this machine is whatever Chrome reports (the suite itself notes the real renderer is classified as software here). Not verified on physical-GPU variety. |
| 110 | Physics / animation tests | DONE | `physics*.test.js` (incl. real Jolt), `animation-state-machine.test.js`, `ik-retarget.test.js`, ozz/phase4/skinning play-animation suites in U. |
| 111 | Memory-leak tests | PARTIAL | `quality-switch-leaks.test.js`, `phase4-cleanup.test.js`, `physics-soak.test.js`; no whole-app heap-growth soak. |
| 112 | Long-duration runtime tests | NOT DONE | No multi-hour soak; `physics-soak.test.js` is short. |
| 113 | Clean install / packaging | NOT VERIFIED | `npm ci` on a clean checkout and `electron-builder` were not run. `desktop:ui` and `build:babylon-bridge` were run here and succeeded. |
| 114 | Reconcile inaccurate completion docs | DONE | Banners/corrections added to `WINTER_ENGINE_MASTER_COMPLETION.md`, `FEATURE_STATUS.md`, `STATUS_RUN14.md`, `AI_REGISTRY_STATUS.md`, `AI_COMPLETION_STATUS.md`, `CI_STATUS.md`, `VERIFICATION.md`, `KNOWN_LIMITATIONS.md`, `CHANGES_ELECTRON_HARDENING.md`, `ELECTRON_STATUS.md`, `docs/WINDOWS_BUILD_STATUS.md`, plus a note in `README.md`; this report is the current status. |
| 115 | Verify major features in the actual GUI | NOT VERIFIED / BLOCKED | No Electron window/session was launched. Closest evidence: desktop backend tests and headless-Chrome browser tests (incl. `asset-browser.browser.test.mjs`, `phase3-demo`, `play-mode`, `third-person`, `ui-renderer`). |
| 116 | Evidence-based final completion report | DONE | This file. |

## 4. Summary counts (items 37-116)

Counts from the table above (rows whose status mixes DONE and PARTIAL - 52, 53, 83 - are counted as PARTIAL):

| Status | Count | Items |
|---|---|---|
| DONE (with the per-row evidence and environment limits) | 32 | 37, 38, 39, 40, 45, 48, 49, 50, 51, 54, 66, 67, 76, 77, 78, 84, 95, 96, 97, 98, 100, 101, 102, 103, 104, 105, 106, 107, 109, 110, 114, 116 |
| PARTIAL | 30 | 41, 42, 43, 46, 47, 52, 53, 56, 57, 62, 63, 64, 65, 68, 69, 70, 71, 72, 73, 75, 80, 82, 83, 87, 88, 90, 91, 99, 108, 111 |
| NOT DONE | 11 | 44, 55, 58, 59, 60, 61, 74, 81, 85, 86, 112 |
| NOT VERIFIED / BLOCKED | 7 | 79, 89, 92, 93, 94, 113, 115 |
| **Total** | **80** | items 37-116 |

Reading the counts honestly:

- 32 of 80 items are done and backed by tests run here; most of those are **engine/library-level** or **backend-level**
  passes in Node or headless Chrome (software renderer), not GUI passes.
- The items added in this pass (new code): animation state machine (49-51), IK and retargeting libraries (52-53, math
  side only), AI game creation / diagnosis / repair on the registry (95-104), and the sandbox escape + runtime
  probing + output cap (83-84, with the Electron 33 network limit stated).
- Nothing in this pass touched the desktop UI authoring panels, the renderer shaders, world streaming, the installer,
  or a live AI provider. Items needing a real desktop session (115, 108, 93), a clean machine (89, 92, 94, 113), or
  hardware verification (79, 109 on physical GPUs) remain unverified.

## 5. Remaining highest-value gaps (honest order)

1. Wire the new animation library (state machine, IK, retargeting) into `PlaySession`/desktop UI, and add animation
   authoring UI + scene commands (items 49-56 integration).
2. Migrate `RuntimeScriptSystem` off `new Function` (item 80) and add a browser Worker sandbox (81).
3. Get a packaged Electron build running on a real desktop (115, 108, 93) and run a clean-machine acceptance pass
   (89-94, 113).
4. World streaming, origin rebasing, HLOD (58-61) and asset reimport (74) are not started.
5. GPU particle simulation (44), runtime debugger/breakpoints (85-86), long-duration soak tests (112).
6. Electron 33 bundles Node 20.18 without a network permission resource; bundling a newer Node (or moving to an
   Electron release with Node >= 22.13 for the script child) would make item 83 hold inside the packaged app too.
7. Migrate MCP server / old Electron AI / CLI onto the shared registry (tracked by the separate items 1-18 list).

## 6. Reproduce

```powershell
cd WINTER-ENGINE-main
node node_modules\typescript\bin\tsc -p scripts/winter.tsconfig.build.json
node scripts/run-engine-tests.mjs
node --test test/electron-gameplay-sandbox.test.js test/ai-game-builder.test.js test/animation-state-machine.test.js test/ik-retarget.test.js
npm run desktop:ui; npm run build:babylon-bridge
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
node --test --test-timeout=180000 test/asset-browser.browser.test.mjs test/audio-engine.browser.test.mjs test/babylon.browser.test.mjs test/input-adapter.browser.test.mjs test/p2.browser.test.mjs
node --test --test-concurrency=2 --test-timeout=180000 test/*.browser.test.mjs
```

Browser runs assume `puppeteer-core` is installed in `node_modules` (it is a devDependency; here it was missing and
was added with `--no-save`), `npm run desktop:ui` and `npm run build:babylon-bridge` have been run, and
`CHROME_PATH` points at Chrome (or Chrome is in its standard Windows location).
