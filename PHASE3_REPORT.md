# Phase 3 report

## Done and tested
- **Quality presets drive the live demo** (`src/render/demo.ts`). `startDemo(canvas, { tier })` applies a preset, and `setQuality(tier)` changes it while running.
  - Render scale: WebGL2 backing store (low 0.75, others 1.0).
  - Shadows: a directional shadow pass runs every frame before the colour pass. Low has no shadow map. Medium, high and ultra use 1024, 2048 and 4096 maps.
  - Bloom, SSAO, ACES tone mapping: the existing pipeline in `src/render/post.ts`, enabled per preset through `applyQuality`. Verified in Chromium with `postProcessInfo()`.
- **LOD switching**: 24 sphere props, each with three meshes (32, 12 and 5 segments). `lodIndex()` in `src/game/runtime/lod.ts` picks the mesh from the preset's thresholds, which are 0.5x and 1x the preset's `lodDistance`. The chosen mesh is also used by the shadow pass.
- **Vegetation**: instanced grass patch. Blade count follows the preset (2000 low to 30000 ultra).
- **Particles**: snowfall with a budget from the preset (1000 low to 25000 ultra). Simulated on the CPU and drawn as one instanced call.
- **Text**: a DOM HUD over the canvas shows the tier, render scale, shadow state, LOD counts, grass and snow counts.

## Tests
- `test/phase3-lod.test.js` (Node): LOD thresholds, LOD switching, and GPU classification (RTX 3050 resolves to medium).
- `test/phase3-demo.browser.test.mjs` (Chromium): all four tiers in the live demo. Checks shadows, render scale, grass and particle counts, LOD distribution, culling, the HUD text, and the post-process settings. Writes `test-output/phase3-demo-ultra.png`.
- `test/phase3-quality.browser.test.mjs` still passes.
- Node suites: 32 pass in the files run, `npm run build` clean.

- **Water**: the showcase scene uses the existing `Ocean` surface (1 km, 160 resolution, horizon fade) around a small island. Floating buoy props sit on the water.
- **Text**: the HUD is rasterised to a 2D canvas, uploaded as a texture, and blended as a quad over the finished frame. It is drawn inside the WebGL canvas, not as DOM.
- **Bloom and SSAO visibility**: an emissive lantern (8, 5, 2) on the island gives bloom a bright source. Verified in a screenshot: the halo is visible at ultra.

## Known limits
- The lantern is drawn before the ocean because the ocean switches the GL program and `drawMesh` assumes the renderer's program stays bound.
- The showcase scene is opt-in (`showcase: true` or `?showcase` on the render-demo page). The default scene is unchanged.
