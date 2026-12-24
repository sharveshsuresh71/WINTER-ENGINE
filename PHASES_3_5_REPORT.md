# Phases 3–5 report (partial, verified)

## Verified
- **Phase 3 (part): render scale from quality presets reaches the WebGL2 renderer.** `Renderer.setRenderScale()` changes the real canvas backing store. Browser test (headless Chromium) checks half scale and restore. Shadows, bloom and SSAO from the presets are NOT wired yet.
- **Phase 5 (part): planner loop.** `runAgent` asks the provider for one JSON tool call per turn, validates it, runs it, and feeds the result back. Tested with a scripted provider: approved change written, denied change leaves the file untouched, non-JSON replies recovered, step limit enforced.
- **Phase 5 (part): engine operations on the real scene format.** create_entity, set_transform, set_material with strict schemas. Results load through the existing `loadWorldFromScene`. Input scene is not mutated.
- **Test results:** `npm test` 212 pass, 0 fail, 0 skipped. `npm run test:render` 10 pass, 0 fail, 0 skipped.

## Not built
- **Phase 3:** post-processing (bloom, tone mapping), shadow-quality and LOD wiring from presets, vegetation, water improvements, particles, text.
- **Phase 4:** character controller, animation integration, enemy AI, combat, audio. Nothing started.
- **Phase 5:** Windows Credential Manager key storage (cannot be tested on this machine; environment variable only); live provider calls (no key here; only a mock server); streaming; the assistant UI and provider test button (Phase 6).
- **Engine operations are limited to three ops** and only write scene JSON. They are not wired into the running editor.
- **Component shapes** (Transform, Material) are defined in engine-ops.ts. The engine had no schema for them before, so they may need to match the editor later.
