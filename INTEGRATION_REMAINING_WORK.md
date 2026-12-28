# WINTER ENGINE — Integration status and completion plan

This report is intentionally evidence-based. A subsystem is not complete merely because a source module exists. Completion requires authoring/serialization, runtime integration, automated coverage, and a real packaged-game run.

## Changes in this patch

### Runtime profiling hook-up
- The editor render loop records frame timing through the shared `Profiler`.
- The exported player render loop records frame timing through the same profiler.
- Editor diagnostics are available from DevTools as `window.winterEditor.profiler()` and can be reset with `window.winterEditor.clearProfiler()`.
- Exported-game diagnostics are available as `window.winterGame.profiler()` and `window.winterGame.clearProfiler()`.
- Reports include frame count, average/min/max frame time, and named sample aggregates.

### Static checks performed
- `node --check desktop/ui/app.js` — passed.
- `node --check desktop-electron/player/player.js` — passed.

A full TypeScript build, automated test suite, Windows build, and physical-GPU validation were not run in this environment because dependencies/toolchains and target hardware are not available here.

## Remaining integration work

| Area | Current evidence in repository | Work still required |
|---|---|---|
| Character controller | Jolt `CharacterVirtual` API and editor Play integration exist; tests cover basic movement/jump. | Add repeatable slope, step-up, ledge, moving-platform and collision acceptance scenes; run them in Windows editor and exported game. |
| Input | Browser keyboard/mouse/gamepad adapter exists; editor and exported player poll gamepads. | Verify mouse-look/pointer-lock and each gamepad mapping in both targets; add device-removal and focus-loss e2e cases. |
| Animation | GLTF skin import, Ozz runtime, animation mixer and editor skinned drawing exist. | Import actual GLTF animation clips into project assets; author clips/transitions in editor; integrate animation palette updates into exported player; test blend/state/IK/retarget workflows. |
| Rendering | PBR, shadows, bloom and SSAO have implementation and pixel tests in the engine renderer. | Verify post-processing order/settings in both editor and export; add visual regression coverage for cascades, tone mapping, SSAO and bloom; test target GPUs. |
| LOD and instancing | LOD selection helpers exist. | Add scene component/schema, editor controls, renderer draw batching/instancing, frustum/occlusion culling and performance tests. |
| Particles | Deterministic CPU emitter and effects presets exist. | GPU particle backend, serializable emitter components, editor authoring/preview, exported runtime integration and stress tests. |
| Navigation | Recast/Detour sources and a TypeScript navigation helper exist. | Complete navmesh baking from scene geometry, persist navmesh assets, add editor visualization/authoring, runtime agents and obstacle avoidance; test paths in actual scenes. |
| Audio | Audio engine and gameplay cue routing exist. | Add spatial source/listener authoring, distance attenuation, occlusion/reverb, mixer controls and cross-platform output tests. |
| Text and UI | UI model, renderer and font manager exist as engine modules. | Define scene serialization, editor canvas/inspector authoring, font asset import, exported runtime mounting/input dispatch, and TrueType rasterization validation. |
| GPU quality | Preset selection and shadow allocation are connected to exported renderer. | Capture physical GPU renderer strings, selected presets, frame timings and shadow screenshots on Windows GPUs including the target RTX 3050. SwiftShader is not hardware validation. |
| Editor | Core scene editing, inspector, asset import and Play exist. | Add authoring panels and persisted schemas for UI, animation, navmesh, particles, terrain and advanced material workflows. |
| Runtime tools | Shared profiler now has editor/export frame hooks. | Add scene/entity inspection, CPU/GPU timing where supported, memory/asset tracking, live overlay, capture/export and debugger controls. GPU timing must report unsupported rather than fabricate values. |
| Scripting | No complete user-facing runtime scripting workflow is established by the current evidence. | Define sandboxed scripting API, lifecycle/events, permissions, hot reload, editor diagnostics, packaged script loading and security tests. |
| Export and packaging | Export pipeline and standalone player exist. | Add automated extract/install/build/launch acceptance on Windows and verify every asset, UI, input, audio, animation, physics and render feature in a packaged game. |

## Required release gates

1. `npm ci`
2. `npm run build:winter`
3. `npm test`
4. `node scripts/build-desktop-ui.mjs`
5. Build and launch the Windows desktop editor.
6. Export a sample game, extract it to a clean path, and launch it without the editor installed.
7. Run the same acceptance scene in editor Play and exported player.
8. Record hardware GPU, driver, selected quality tier, frame-time report, shadow result and any unsupported capabilities.

Do not mark an area complete until its authoring path, serialized representation, runtime, export, automated test and target-platform evidence agree.
