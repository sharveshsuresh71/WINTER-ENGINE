# Winter Engine 0.3.0: Native 3D Rendering Integration (corrected)

Winter Engine is its own engine. It is inspired by Godot in places, but it does not use Godot and has no Godot dependency.

## Verified status (checked against the source in this repo)

- Tests: 26 pass, 0 fail, 0 skipped (`npm test`).
- Raycast: fixed. The old call used a 2-argument `CastRay` that `jolt-physics` 1.1.2 only declares on `TransformedShape`, which crashed with "null function or function signature mismatch." It now uses the 7-argument `NarrowPhaseQuery.CastRay` with a closest-hit collector. Test enabled and passing.
- Version: 0.3.0, read from `package.json` by the CLI and MCP server.
- Terrain and grass modules: **not present.** `src/render/` and `src/game/` are empty, and no file in `src/`, `test/` or `bin/` mentions terrain or grass. Earlier notes describing them as existing were wrong. They must be written, not connected.
- Renderer: basic WebGL 2 renderer present in `src/render/` (TypeScript). Verified by a browser test that draws a lit scene, checks pixels, culling and the texture cache. Shadows, LOD and post-processing are not built.
- Bundled plugins: four source trees are copied into `plugins/` for each new project (see below). The runtime does not load them.

## Bundled plugins

`winter new` copies these into `plugins/` and records them in `winter.json`. They are source only. Winter's runtime cannot run any of them yet, and each needs a port or binding.

| Plugin | Source language | What it needs in Winter |
|---|---|---|
| Ocean Waves (FFT ocean) | GDScript + GLSL compute | A WebGL 2 port of the FFT pipeline and water shader |
| Phantom Camera | GDScript | A port of the camera-blend and follow logic to Winter's camera system |
| SunshineClouds2 | GDScript + GLSL compute | A port of the volumetric cloud pass. License: MIT per the Godot Asset Library listing, but the archive has no LICENSE file; confirm with the author before redistributing |
| Recast Navigation | C++ | A WASM build and a JS binding, then navmesh queries in Winter |

Use `--no-plugins` to skip copying them.

## Order of work

### 1. WebGL 2 renderer: done (basic)
- Done: context setup, vertex and index buffers, shader compile and link with error logs, depth test, perspective camera, texture load and cache, one directional light, frustum culling.
- Verified: `npm run test:render` draws the demo in headless Chromium and checks the pixels.
- Not done: shadows, multiple lights, materials beyond colour and one texture, instancing.

### 2. Terrain (new code, not yet written)
- Heightfield generation and a tile mesh with normals.
- LOD by camera distance, with crack prevention between neighbouring tiles.
- Height sampling that matches the rendered geometry (tested).

### 3. Grass (new code, not yet written)
- Instanced rendering, one draw call per batch.
- Clumping and density variation.
- Wind in the vertex shader.
- Distance fade. Grass placed on the terrain surface.

### 4. Third-person demo
- Controllable character, follow camera with mouse look.
- Procedural terrain at several elevations.
- Instanced grass with visible wind.
- Jolt collision and gravity.

### 5. Verification

| Check | Evidence required |
|---|---|
| Renderer | Screenshot of a lit 3D scene in a browser |
| Terrain | Visible terrain; LOD switch seen; no cracks at tile edges |
| Grass | Visible instances; wind animation visible |
| Camera | Controls tested with input events |
| Physics | Character stands on terrain (test) |
| Performance | FPS and draw-call counts recorded |
| Tests | Full suite passing, including regression tests |
| Windows | Build and run verified on Windows (not yet done) |

## Open items

- Windows build: not verified in this sandbox. A GitHub Actions job (`.github/workflows/windows.yml`) runs the full suite on Windows; check its result.
- SunshineClouds2 license: MIT per the Godot Asset Library listing; the archive has no LICENSE file. Get written confirmation from the author.
- Plugin ports: none started.

## Recommendation

Build the renderer first, then write terrain and grass against it. Do not add more non-rendered features before the renderer draws a scene.
