# WINTER ENGINE — Pair 3 Integration Update

Scope: (05) visual UI authoring/export runtime foundation and (06) LOD, instancing and culling foundation.

## Changes

- `src/ui/authoring.ts`: versioned UI document validation, JSON import/export, editor-facing add/update/remove operations, undo/redo and duplicate-ID checks.
- `src/ui/runtime.ts`: canvas runtime adapter that binds the existing UI tree/layout/interaction/draw-list/renderer pipeline to pointer and keyboard input. The same adapter can be instantiated by Editor Play and an exported player when they provide the canvas, renderer, font measurer and draw context.
- `src/game/runtime/render-batching.ts`: frustum culling per instance, stable per-instance LOD hysteresis, and grouping visible instances by selected LOD for upload to existing `createInstancedMesh`/`setInstances`/`Renderer.drawInstanced` APIs.
- `src/game/runtime/index.ts`: exports the batching runtime.
- Added targeted tests for authoring validation and culling/LOD grouping.

## Integration boundary

This patch supplies reusable authoring and runtime integration APIs. It does not claim a finished drag-and-drop UI editor panel, asset browser integration, automatic export manifest packaging, GPU benchmark, or complete end-to-end Windows acceptance. Those require wiring the new APIs into the desktop editor shell and export pipeline and running the project build in its supported dependency environment.

## Verification

Attempted `tsc -p scripts/winter.tsconfig.build.json`. The local source archive does not include installed Node type definitions and the globally installed TypeScript version rejects this repository's `ignoreDeprecations: "6.0"` setting. Therefore a full TypeScript build and the added runtime tests could not be executed in this environment. No physical-GPU or Windows export validation is claimed.

## Suggested integration calls

- Editor UI authoring: construct `UiAuthoringDocument` from a `UiDocument`, bind inspector controls to `update`, hierarchy actions to `add`/`remove`, and preview the `snapshot().root` through `UiCanvasRuntime`.
- Exported player: serialize `UiDocument` JSON into the game asset manifest and instantiate `UiCanvasRuntime` against the player canvas.
- LOD/instancing: call `InstanceCuller.collect` each frame, group each `byLod` bucket by mesh/material, fill each corresponding `InstancedMesh` with visible transform matrices via `setInstances`, then issue `Renderer.drawInstanced`.
