# WINTER ENGINE — Architecture Audit

## Engine Overview
WINTER ENGINE is a desktop 3D game engine built with:
- **Frontend**: Three.js + Vite + TypeScript
- **UI**: Tauri2 + HTML/CSS/JS desktop app
- **Physics**: Jolt Physics (WASM)
- **Rendering**: Three.js with custom engine modules
- **Project format**: winter.project.json + summer.json (Three.js projects)

## Core Architecture

### 1. Rendering Architecture
- Three.js r172 as the primary renderer
- Custom engine modules in `desktop/src-tauri/engine/`
- Renderer subsystem: `Renderer` class in `ui/app.js`
- Camera: `PerspectiveCamera`
- Lighting: Directional light with ambient
- Post-processing: Basic effects only
- No PBR materials implemented
- No HDR, bloom, SSAO, or advanced post-processing

### 2. Three.js Integration
- Three.js loaded as a dependency via npm
- Custom engine modules copied from `./engine` by build scripts
- GLB loading via `parseGltf` + `uploadModel`
- Material upload basic, no PBR workflow
- No advanced Three.js features (no WebGPU, no custom shaders beyond basic)

### 3. Material and Lighting System
- **Materials**: Basic MeshStandardMaterial-like, no PBR workflow
- **Lighting**: Single directional light + ambient color
- **Shadows**: Basic shadow mapping enabled
- **HDR**: Not supported
- **Image-based lighting**: Not supported
- **Light probes**: Not supported

### 4. Scene Hierarchy and Inspector
- **Hierarchy tree**: `#tree` in `ui/app.js`
- **Inspector form**: `#form` in `ui/app.js`
- **Entity components**: Transform, mesh, body, character, audio
- **Component editing**: Number inputs for position/rotation/scale
- **Limited**: No animation system, no camera rigs, no complex component wiring

### 5. Asset Importer and Resource Manager
- **GLB import**: `asset_import` Tauri command → `assets::import_asset`
- **Asset listing**: `asset_list` Tauri command
- **Asset reading**: `asset_read` Tauri command
- **Missing asset detection**: `scene_missing_assets` Tauri command
- **Limitations**: No texture compression, no material conversion, no animation retargeting

### 6. Terrain and Environment Systems
- **Terrain**: Not implemented
- **Environment**: Sky not configured
- **Systems**: No procedural generation, no sky system, no fog management

### 7. Physics and Collision Systems
- **Engine**: Jolt Physics via WASM
- **Integration**: `createWorld3D`, `createCharacterController` in `ui/app.js`
- **Bodies**: Static, dynamic, kinematic
- **Shapes**: Box, sphere, capsule
- **Character controller**: Basic movement with jumping
- **Limitations**: No raycasting, no triggers, no collision events, no rigid body debugging

### 8. Character Controller and Animation
- **Character**: Basic controller with keyboard input
- **Animation**: Not supported
- **State machines**: Not implemented
- **Blend spaces**: Not implemented
- **Root motion**: Not supported

### 9. Navigation and AI
- **Navigation**: Recast Navigation integrated via vendor
- **AI**: Basic behavior not implemented
- **Agents**: Not implemented
- **Pathfinding**: Recast present but not exposed through editor

### 10. Audio and Particle Systems
- **Audio**: `AudioEngine` class in `ui/app.js`
- **Features**: Resume/stop, buffer loading, volume control
- **Particles**: Not implemented
- **Spatial audio**: Not supported

### 11. TypeScript Scripting Architecture
- **Entry point**: `src/main.ts`
- **Module system**: Vite + ES modules
- **Plugins**: Summer.js bridge plugin system
- **Dependencies**: Three.js, types, Vite plugins
- **Structure**: `src/` contains all game logic split into feature modules

### 12. Tauri Desktop Integration
- **IPC**: Tauri commands in `src-tauri/src/main.rs`
- **Commands**: project_create, project_open, scene_load, scene_save, asset_*
- **Shell integration**: `window.__TAURI__.shell.openExternal()`
- **Window management**: Tauri builder config

### 13. Build and Packaging Pipeline
- **Build**: `cargo build --release` for Tauri
- **Frontend build**: Vite `vite build`
- **Target**: NSIS installer
- **Assets**: Copied from `dist/` to Tauri `resources/`

### 14. Existing AI and MCP Integrations
- **MCP integrations**: Various vendor plugins (Recast, MeshOptimize, etc.)
- **AI**: None currently integrated into the editor
- **LLM assistance**: Not present

### 15. Performance and Memory Management
- **Frame loop**: `requestAnimationFrame`-based
- **Stats**: Drawn/culled counts only
- **Memory**: No explicit tracking
- **Profiling**: No built-in profiler
- **Garbage collection**: Rely on JS engine

## Critical Issues Identified

### Bugs and Technical Debt
1. **Project opening**: Fixed - `summer.json` fallback now works
2. **Windows paths**: `safe_relative()` rejects backslashes (expected behavior)
3. **toLowerCase crash**: Fixed with null guards in `importAsset()`
4. **Missing metadata**: "type the project folder first" is expected validation

### Incomplete Systems
1. **No PBR workflow**: Basic materials only
2. **No advanced lighting**: Single directional light only
3. **No animation system**: Skeletal animation not supported
4. **No navigation mesh editor**: Recast present but not exposed
5. **No audio system**: Basic AudioEngine present but limited
6. **No terrain**: Not implemented
7. **No HDR/bloom/SSAO**: Post-processing minimal
8. **No physics events**: Collision detection only

### Architectural Limitations
1. **Tauri/IPC bottleneck**: All asset I/O goes through Rust commands
2. **No native Windows build**: Cargo + NSIS not configured in session
3. **No WebGPU**: Stuck on Three.js r172 WebGL2
4. **No asset pipeline**: Manual GLB import only
5. **No export pipeline**: No ZIP build, no packaging
6. **No quality presets**: Fixed rendering settings

## Dependency Map
```
src/main.ts → game modules → Three.js → WebGL2 → GPU
              ↓
ui/app.js → Tauri commands → Rust → filesystem
              ↓
src-tauri/src/project.rs → winter.project.json / summer.json
              ↓
vendor/ → Recast, MeshOptimize, etc. (vendor plugins)
```

## Working Systems (Preserve)
- Three.js viewport navigation
- Basic scene editing (add/delete entities)
- Physics body/sphere/box/capsule shapes
- Asset import (GLB)
- Scene loading/saving
- Hierarchy tree inspection
- Inspector form editing
- Play/stop mode with physics
- Vite dev loop for RYUKO project

## Non-Working / Missing
- Project opening RYUKO (FIXED in this session)
- PBR materials and workflow
- Advanced lighting (IBL, HDR)
- Animation systems
- Navigation mesh editing
- Full export pipeline
- ZIP packaging
- Quality presets
- WebGPU or modern Three.js features

## Recommendations
1. Complete the AI assistant implementation (started in this session)
2. Fix remaining Windows path edge cases
3. Improve the GLB import workflow
4. Add quality-preset configuration
5. Develop export pipeline (ZIP packaging)
6. Add regression tests for all identified bugs
7. Document the engine API for external use