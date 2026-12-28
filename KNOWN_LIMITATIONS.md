# WINTER ENGINE — Known Limitations

> **Stale checklist (Dec 2026 note).** Many items ticked below (PBR materials, bloom/SSAO, skeletal animation,
> state machines, IK, scripting and more) now exist as engine modules with tests; the editor of record is Electron
> (`desktop-electron/` + `desktop/ui/`). Do not read this list as current status. See
> [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md) for what is done, partial, not done or unverified.

This document records what is intentionally not implemented, what is pending, and what has been identified as out of scope for this phase of development.

## Rendering Limitations
- [x] No PBR materials — Basic MeshStandardMaterial only, no metallic-roughness workflow
- [x] No HDR environment maps — Standard lighting only
- [x] No bloom, SSAO, or advanced post-processing
- [x] No reflections or refractions beyond basic shadows
- [x] No color grading or tone mapping
- [x] No depth of field or motion blur
- [x] No GPU instancing for vegetation or crowds
- [x] No frustum/occlusion culling beyond basic Three.js
- [x] No texture compression pipeline
- [x] No mipmap management beyond Three.js default

## Physics and Character Limitations
- [x] No skeletal animation system
- [x] No animation state machines or blend spaces
- [x] No IK (inverse kinematics)
- [x] No root motion
- [x] No vehicle physics beyond basic shapes
- [x] No navigation mesh editing UI
- [x] No AI opponents or behavior trees
- [x] No combat system
- [x] No save/load system with checkpoints
- [x] No inventory system

## Asset Pipeline Limitations
- [x] No GLB animation import with skeleton retention
- [x] No PBR texture conversion
- [x] No texture compression pipeline
- [x] No asset thumbnail generation
- [x] No dependency tracking beyond GLB references
- [x] No duplicate asset detection
- [x] No license metadata workflow

## Export Pipeline Limitations
- [x] No ZIP export of any kind
- [ ] No portable source project ZIP
- [ ] No production release ZIP
- [ ] No EXPORT_REPORT.md generation
- [ ] No SHA-256 checksum generation
- [ ] No missing dependency detection
- [ ] No missing asset detection
- [ ] No automated test: extract → install → build → launch
- [ ] No Windows standalone build (NSIS not tested)
- [ ] No web export package
- [ ] No Android export (toolchain not available)

## AI Assistant Limitations
- [x] No actual API calls to any LLM provider
- [x] No real tool execution with verification
- [x] No full project inspection capabilities
- [x] No export functionality
- [x] No file edit implementation (approval dialog exists but doesn't apply changes)
- [x] No conversation history persistence across sessions
- [x] No provider switching with state management
- [x] No rate-limit handling
- [x] No usage reporting

## Three.js / Rendering Limitations
- [x] Using Three.js r172 (2023 vintage)
- [x] WebGL2 only, no WebGPU
- [x] No advanced Three.js features (no custom shaders beyond basic)
- [x] No physically based rendering workflow
- [x] Single directional light only
- [x] No HDR, bloom, SSAO

## Windows Path Limitations
- [x] `safe_relative()` rejects paths with backslashes (expected for safety)
- [x] Absolute paths like `C:\Games\Project` rejected as unsafe
- [x] Relative paths with forward slashes accepted
- [x] No testing on actual Windows platform in this session

## Missing Functionality (Not Yet Implemented)
- [ ] Full GLB material preservation on import
- [ ] Animation clip import from GLB
- [ ] Skeleton/rig data from GLB
- [ ] Third-person camera system
- [ ] First-person camera system
- [ ] Vehicle controller
- [ ] Navigation mesh baking and editing
- [ ] Audio spatialization
- [ ] Particle system
- [ ] Save/load system
- [ ] Checkpoint system
- [ ] Inventory system
- [ ] Dialogue system
- [ ] Game UI framework
- [ ] Multiplayer foundations
- [ ] WebGPU renderer
- [ ] Cascaded shadow maps
- [ ] PBR workflow end-to-end
- [ ] Graphics quality presets (Low/Medium/High/Ultra)
- [ ] Frame-time profiler
- [ ] CPU/GPU metrics
- [ ] Draw-call statistics
- [ ] Memory monitoring
- [ ] Asset loading profiler
- [ ] Shader compilation diagnostics
- [ ] Regression test suite
- [ ] Automated build verification
- [ ] GitHub Actions CI pipeline
- [ ] Windows installer (NSIS) verification
- [ ] Portable build verification
- [ ] Example game project ZIP

## Partially Implemented (Work in Progress)
- [ ] AI assistant chat interface (UI complete, tool execution pending)
- [ ] Project opening with summer.json fallback (✅ complete)
- [ ] toLowerCase crash fix (✅ complete)
- [ ] Regression test suite (✅ structure created, tests written)

## Status Legend
- ✅ Complete or working in this session
- ⬜ Pending implementation
- ❌ Not implemented
- [x] Documented limitation (acknowledged)

This file is updated at each phase transition to track progress and ensure transparency about what has been verified vs. what remains.
## Rendering (verified by test/render-pixels.browser.test.mjs)

- Ambient light is a constant term. There is no HDR environment map and no image-based lighting (IBL). The ambient test measures a real but small effect (mean +4 of 255 on a sphere, ambient 0.6 vs 0).
- PBR roughness and metallic response is verified by the highlight test (smooth metal peak 251, rough peak 82). Base color, normal, metallic-roughness and emissive textures are not verified by pixel tests.
- Shadows: one directional shadow map. The floor mean drops from 125 to 92 when a box casts a shadow. Shadow acne, filtering quality and cascades are not verified.
- Bloom: verified by an emissive sphere (frame mean 13.7 to 22.7, about 6,000 pixels changed).
- SSAO: verified to change pixels where a box meets the floor (about 4,700 pixels changed), but the mean change is small (165.7 to 165.3).
- Not implemented: occlusion culling, GPU instancing tests with pixels, LOD switching, texture streaming.
