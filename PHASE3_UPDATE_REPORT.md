# Phase 3 update and engine-ops connection

## Verified (browser, headless Chromium, plus Node)
- **Quality preset applied to the live renderer** (`src/render/quality-apply.ts`):
  - render scale set on the WebGL2 backing store (low 0.75, high 1.0)
  - shadow map allocated at the preset size (low: none, high: 2048) and reused when the size matches; released when shadows are turned off
  - LOD distance and particle budget returned to the caller (values from the preset)
- **Engine operations run inside the browser engine runtime**: ops applied to a scene, then loaded into the ECS with the existing loader. Verified in Chromium.
- Full suites: 212 Node tests pass; 10 browser tests pass. 0 fail, 0 skipped.

## Connection to the editor: what it means here
- Engine operations are connected to the **engine runtime in the browser**, not to the Tauri desktop editor UI. The editor's panels and their undo history are not yet calling these operations.
- To finish the editor connection, the editor must send scene edits through `applyOps` and reload the world from the result. That work is Phase 6.

## Still NOT built (Phase 3)
- **Bloom and tone mapping**: the preset flags are returned as "requested" only. No post-process pass exists yet.
- **SSAO**: requested flag only.
- **LOD switching**: the distance value is provided but no mesh switches LOD yet.
- **Shadow pass in the demo**: the shadow map is allocated, but the render loop doesn't yet draw into it each frame.
- **Vegetation, water improvements, particles, text**: not started.
