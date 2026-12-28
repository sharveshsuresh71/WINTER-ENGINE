# WINTER ENGINE — integration patch notes

## Changes made in this patch

### Input adapter → editor Play and exported game
- The Tauri editor Play loop now reads action-based `InputState` movement and jump input.
- Gamepad polling is performed once per Play frame.
- The exported player uses the same `InputState` + `attachBrowserInput` adapter instead of its private keyboard-only input class.
- Existing focus-loss release behavior and form-field filtering are retained.

### GPU quality controller → exported game renderer
- The exported player queries `WEBGL_debug_renderer_info` when available and reads `MAX_TEXTURE_SIZE`.
- `resolvePreset` selects an automatic preset, with optional `game.quality` override.
- `applyQuality` applies render scale, post-processing and shadow-map allocation to the live renderer.
- Project shadow opt-out is respected. The selected tier and detection reason are exposed on `document.body.dataset` for diagnostics.

### Shadow maps → exported renderer lighting pipeline
- The exported player continues to render shadow casters before the colour pass and binds the resulting map to the renderer.
- Shadow-map size/allocation now comes from the live GPU quality preset rather than a separate hard-coded quality map.

## Still not completed by this patch

These require additional implementation and must not be described as end-to-end complete:

1. **UI authoring and UI export/runtime:** `src/ui/ui.ts` and `src/ui/ui-renderer.ts` remain standalone. No editor UI canvas authoring panel, scene serialization contract, or exported runtime UI mount is added here.
2. **Animation + physics character workflow in exported games:** the editor's Ozz animation workflow exists, but this patch does not port its asset loading, animation component authoring, per-frame palette update, and skinned draw integration into the standalone exported player.
3. **Physical-GPU validation:** no physical GPU is available in this execution environment. The quality path is wired, but hardware-specific validation (including an NVIDIA RTX 3050) must be run on the target Windows machine and recorded with the actual renderer string, preset, frame timings, and shadow result.
4. **Full build/e2e verification:** dependencies and generated build output were excluded from this source archive. Run the commands below on the development machine after `npm ci`.

## Verification performed here
- `node --check desktop-electron/player/player.js`
- `node --check desktop/ui/app.js`

## Required Windows verification
From the repository root:

```powershell
npm ci
npm run build:winter
npm run test
node scripts/build-desktop-ui.mjs
```

Then run the desktop editor and exported game on the target GPU. Confirm:
- W/A/S/D, arrows, Space, and a connected gamepad work in editor Play and exported game.
- `document.body.dataset.quality`, `qualityReason`, and `gpu` report the detected runtime state in the exported player.
- Shadow casters visibly affect the colour pass at each enabled quality tier.
- No WebGL errors or context-loss regressions occur while switching project quality settings.

A feature should only be marked complete after its authoring path, serialized/exported data, runtime behavior, automated test, and target-hardware evidence all agree.
