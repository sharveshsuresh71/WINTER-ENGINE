# WINTER ENGINE — ENGINE ARCHITECTURE

**Baseline:** `WINTER-ENGINE-audit`, branch `browser-fix`, commit `acd233d1e` (M3 complete).

## Overview

WINTER ENGINE is an AI-driven game engine CLI that connects AI tools (Claude Desktop, OpenCode with local models, ChatGPT web) to a single project folder through a shared tool registry. The engine has Electron desktop, browser, and exported-player targets.

## Architecture Layers

### 1. CLI Agent (`src/cli/`)
The command-line agent (`bin/winter.js`) connects AI providers to projects. It reads project files, applies AI replies, and manages project creation.

**Key files:**
- `src/cli/winter.ts` — CLI entry point
- `src/cli/mcp.ts` — MCP stdio server with `winter_*` file-level tools (project_info, read_file, inspect_scene, etc.)
- `src/cli/apply.ts`, `configs.ts`, `project.ts`, `plugins.ts`, `providers.ts`, `version.ts`

### 2. Shared AI Tool Registry (`src/ai/`)
**The single authoritative tool registry** for all AI clients. One permission model, one approval path, one operation history with undo/redo.

**Key files:**
- `src/ai/registry.ts` — `ToolRegistry`, `SceneStore`, `ToolDef`, `CallResult`, `AuditEntry`, audit logging, versioned commit/undo/redo, optimistic concurrency
- `src/ai/scene-tools.ts` — All scene-editing tools (entity_create, entity_set_transform, entity_set_component, entity_set_physics, entity_set_animation, entity_set_material, entity_set_terrain, entity_set_character, asset_place, terrain_edit, terrain_build, project_rename, asset_details, diagnostics_recent, diagnostics_timing, gameplay_save_write)

**AI clients (complementary, non-duplicate tool tables):**
- `src/cli/mcp.ts` — File-level `winter_*` tools (read-only project inspection)
- `desktop-electron/mcp/server.cjs` — Project-level `winter_*` tools (create/open/save project and scene, import assets)
- `desktop-electron/mcp/http.cjs` — HTTP MCP with read-only tool filtering for remote ChatGPT
- `desktop-electron/backend/ai.cjs` — AI-level `ai_*` tools (chat, settings, API keys, execute_tool)

### 3. Physics (`src/physics/`)
Jolt physics WASM integration. Single physics authority — no raw Jolt objects leak to callers.

**Key files:**
- `src/physics/world3d.ts` — `World3D` interface: rigid bodies (box/sphere/capsule), heightfield terrain colliders, character controllers (Jolt CharacterVirtual), constraints (hinge/distance), raycast, contact events, error collection, fixed-timestep loop
- `src/physics/bvh.ts` — Triangle BVH for picking

### 4. Game Runtime (`src/game/runtime/`)
Play mode shared by editor and exported player.

**Key files:**
- `src/game/runtime/play-session.ts` — `PlaySession`: builds Jolt world from scene entities, steps physics/animation, reports simulated poses. Supports rigid bodies, character controllers, terrain heightfields, animation state machines, and IK solving.
- `src/game/runtime/animation-state-machine.ts` — `AnimationStateMachine`: states, transitions, conditions, parameters, entry/exit, crossfade blending, snapshot/save-load
- `src/game/runtime/animation.ts` — `AnimationMixer`, `sampleClip`, `blendPoses`, `buildSkinPalette`, glTF-style clip sampling
- `src/game/runtime/ik.ts` — `solveTwoBoneIK`, `aimRotation`, `lookAtDelta`, vector/quaternion math
- `src/game/runtime/character-animator.ts` — `CharacterAnimator`: locomotion state → clip → mixer → skin palette
- `src/game/runtime/audio.ts` — `AudioEngine`: Web Audio playback, spatial voices, cues
- `src/game/runtime/editor.ts` — `CommandHistory`: undo/redo
- `src/game/runtime/particles.ts` — CPU particle emitter
- `src/game/runtime/lod.ts` — LOD selection
- `src/game/runtime/skinning.ts` — GPU skinning palette

### 5. Gameplay (`src/game/gameplay/`)
Phase 3 gameplay foundation built on Jolt.

**Key files:**
- `src/game/gameplay/character-controller.ts` — `applyControllerInput()`, `controllerState()`, camera-relative move direction
- `src/game/gameplay/locomotion-states.ts` — `LocomotionMachine`: idle/walk/run/jump/fall/land state selection
- `src/game/gameplay/enemy-3d.ts` — `Enemy3D`: navmesh-based enemy AI
- `src/game/gameplay/enemy-ai.ts` — Enemy state machine
- `src/game/gameplay/combat.ts` — `Health`: damage, invulnerability frames
- `src/game/gameplay/audio-cues.ts` — `AudioCueRouter`: gameplay event → sound cues

### 6. Rendering (`src/render/`)
WebGL 2 forward renderer with PBR, shadows, SSAO, bloom, ACES tone map.

**Key files:**
- `src/render/renderer.ts` — `Renderer`: drawMesh, drawInstanced, material application, shadow map, post-process
- `src/render/post.ts` — `PostProcess`: HDR, SSAO, bloom, tone mapping
- `src/render/shadow.ts` — `DirectionalShadowMap`
- `src/render/gltf.ts` — glTF 2.0 parser
- `src/render/model.ts` — `uploadModel`: GPU mesh/texture upload
- `src/render/gl.ts` — WebGL state, program creation, texture loading
- `src/render/gpu-particles.ts` — GPU particle renderer
- `src/render/camera.ts` — `PerspectiveCamera`, frustum culling
- `src/render/quality.ts`, `quality-apply.ts` — Quality tiers

### 7. UI (`src/ui/`, `desktop-electron/ui/`)
Immediate-mode UI renderer and desktop editor.

**Key files:**
- `src/ui/ui.ts` — `layoutUi`, `UiInteraction`, `buildDrawList`
- `src/ui/ui-renderer.ts` — `UiRenderer`: WebGL2 UI drawing
- `src/ui/font.ts`, `font-manager.ts` — BMFont parsing and rendering
- `desktop-electron/ui/app.js` — Editor main: project lifecycle, Play mode, inspector, render loop
- `desktop-electron/ui/features.js` — Tools panel: backup, environment, terrain, materials, saves, scripts, diagnostics
- `desktop-electron/ui/constraints.js` — Constraint authoring
- `desktop-electron/ui/scene-commands.js` — Scene command layer (create/delete/set transform/component)
- `desktop-electron/ui/index.html` — Editor UI layout

### 8. Desktop Shell (`desktop-electron/`)
Electron desktop editor (NOT Tauri).

**Key files:**
- `desktop-electron/main.cjs` — Electron main process: window, IPC, menu, smoke tests
- `desktop-electron/preload.cjs` — `contextBridge`: `window.winter.core.invoke()`, dialog, menu, shell, files
- `desktop-electron/ui/bridge.js` — `invoke()`: single point of contact with desktop shell
- `desktop-electron/backend/commands.cjs` — Command invoker: maps editor UI commands to backend operations
- `desktop-electron/backend/project.cjs` — Project backend: create/open/save scenes, import assets, validate
- `desktop-electron/backend/environment.cjs` — Environment settings: lighting, shadows, post-process, materials
- `desktop-electron/backend/terrain.cjs` — Terrain: heightfield generation from seed + edits
- `desktop-electron/backend/gameplay-state.cjs` — Gameplay saves: checkpoints, inventory, quests, flags
- `desktop-electron/backend/ai.cjs` — AI backend: provider client, chat, 24 tools
- `desktop-electron/backend/diagnostics.cjs` — Diagnostics: log, resource tracker, leak check

### 9. Exported Player
Standalone static game folder exported from a project. Contains engine JS, assets, and a manifest. Runs in any browser.

## Data Flow

```
Editor UI (app.js)
  → validated command (scene-commands.js / features.js)
  → backend command invoker (commands.cjs)
  → backend operation (project.cjs / environment.cjs / terrain.cjs / etc.)
  → scene/project persistence (project.cjs saveScene → winter.project.json / *.scene.json)
  → runtime/PlaySession (play-session.ts → Jolt world → simulated poses)
  → renderer (renderer.ts → WebGL2 draw)
  → exported player (export-game.cjs → standalone folder)
```

## Coordinate System

- Y-up, right-handed. Yaw 0 faces -Z.
- Entity transforms: position (Vec3), rotation (Quat xyzw), scale (Vec3).
- Physics layers: static (0), moving (1), character (2), ghost (3).
- Character controller: Jolt `CharacterVirtual` capsule.

## Performance Targets

- Fixed 60 Hz physics timestep, max 120 substeps per frame
- Max 4096 bodies + controllers (shared budget)
- Quality tiers: low/medium/high (render scale, shadow size, post-process)
- GPU feature detection with CPU fallbacks (SwiftShader on headless CI)