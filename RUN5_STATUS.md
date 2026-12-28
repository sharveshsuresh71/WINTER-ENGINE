# WINTER Engine: cumulative changes and status (run 5)

Apply by copying the folders over the repo, overwriting same-named files. This zip is cumulative
across all rounds: it includes everything changed so far.

## Verified in the sandbox (Node, no GPU)
Regression set: 154 of 154 pass (engine, ECS, scene, physics, character, render math, GPU detection,
quality, CLI, UI core). `npm run build:winter`: 0 TypeScript errors (was 7).

### Done this run
- Build: fixed all 7 TypeScript errors (src/ui/authoring.ts undo/redo type, unused helper in
  navigation-agent.ts, missing baseURL option typing in src/cli/local-ai.js).
- Item 18 (quality switching): the shadow map is now created before the old one is released, so a
  failed switch keeps a valid map. The switch history is bounded (last 100), with a total count kept.
  Tests: test/quality-switch-leaks.test.js (4).

### Done in earlier rounds (see prior zips)
- Item 2: entity-reference remapping, custom component registration, atomic scene load.
- Item 10: physics soak test (3000 steps of body churn).
- Item 11: shadow light matrix bug (straight-down light produced no shadows).
- Item 15: WebGPU adapter identity and software-fallback detection.

## Not done (needs hardware, a browser, Windows, or editor UI)
See the list in the chat reply. Short form: items 12, 13, 14, 16, 17, 19-25 (GPU and render
validation), 26-33 (animation on real models and gameplay), 34-40 (large-world and terrain on
real data), 41-47 (navigation in the editor and in exports), 48-54 (audio on devices and packaged
Windows builds), 55-65 (font rasterization, UI editor integration, exported-player UI), 66-78
(editor integration and asset pipeline work that needs the editor UI).
