# WINTER ENGINE 0.4.0 — Phase 0 Audit (baseline)

## Starting state (verified)
- Branch: `main` (also `master`, `desktop-windows-ci`, `wip-local`). Working tree clean at start.
- Node v22.24.0, npm 10.9.9. Engine targets Node >=18.
- `npm install` OK. `npm run build` (tsc) passes, exit 0.
- `npm test` (Node suite): 181 tests, 181 pass, 0 fail, 0 skipped.
- Browser tests (`npm run test:render`) NOT run in this phase (need headless Chromium). Not claimed as passing.
- Windows build/desktop installer: BLOCKED here (no Windows machine); CI workflows exist but have not run.

## Architecture (as found)
- `src/core`: ECS, scene, fixed-step loop, resources, input.
- `src/physics`: Jolt wrapper (`world3d.ts`), heightfield colliders, character capsule.
- `src/render`: native WebGL2 renderer (`renderer.ts`, `gl.ts`), glTF/GLB parser, Draco, ocean, clouds, shadow, third-person demo.
- `src/game`: ozz animation, effects, navigation (Recast graph), terrain3d, godot-grass, netfox, meshoptimizer, DSM, phantom-camera, limboai, runtime (audio, particles, LOD, skinning, character motor, editor).
- `desktop/`: Tauri editor (Rust `src-tauri`, UI in `ui`), with e2e tests.
- `src/mcp.js`, `src/apply.js`, `src/providers.js`: CLI AI integration (read-only MCP, prompt pack, reply apply). Not connected to scenes or engine actions.

## Feature status (honest)
| Feature | Status | Evidence |
|---|---|---|
| ECS, scene save/load, fixed loop, resources | WORKING | Node tests |
| Physics rigid bodies, raycast, character capsule | WORKING | physics tests |
| GLB/GLTF static load + render | WORKING | RUNTIME_VERIFIED per FEATURE_STATUS.md |
| Skeletal skinning (glTF) | NOT_IMPLEMENTED | parser rejects skins |
| Ozz animation runtime | PARTIAL | ozz tests in suite; not verified in a running game |
| Directional shadow map | PARTIAL | `shadow.ts` (DirectionalShadowMap) wired into renderer.ts shader, 3x3 PCF. FEATURE_STATUS.md "missing" was out of date (corrected in Phase 1). |
| Post-processing (bloom, tone map, SSAO) | NOT_IMPLEMENTED | roadmap unchecked |
| PBR metallic-roughness, normal maps | NOT_IMPLEMENTED | parser ignores these |
| Ocean, clouds | WORKING | browser tests (not re-run here) |
| Terrain + grass | WORKING | tests; third-person demo |
| AI (yuka-style steering, behaviour tree) | NOT_IMPLEMENTED | `limboai` folder is a partial port, not wired |
| Particles | PARTIAL | `runtime/particles.ts` exists; not in editor |
| Spatial audio | PARTIAL | `runtime/audio.ts`; basic playback only |
| Text/UI rendering | NOT_IMPLEMENTED | none |
| GPU capability detection / quality presets | NOT_IMPLEMENTED | `detect-gpu` not integrated |
| Built-in AI provider assistant | NOT_IMPLEMENTED | prompt pack + read-only MCP only |
| Editor: hierarchy, viewport, inspector, undo/redo, play/stop | WORKING | desktop e2e (Linux/Xvfb) |
| Editor: material, animation, AI, console, asset browser panels | NOT_IMPLEMENTED | none |
| Standalone Windows export ZIP | NOT_IMPLEMENTED | not started |

## Notes on the ask
- The master prompt describes many systems (full AI assistant, export, 8 editor panels, playable game). These are multi-session scopes. This session completed Phase 0 only.
- Several statements in FEATURE_STATUS.md conflict with code (e.g., "Shadows: Missing" while `shadow.ts` exists). Needs a per-file check in Phase 1 before claiming either way.
