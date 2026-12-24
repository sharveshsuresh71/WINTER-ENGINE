# WINTER ENGINE — AAA Quality Roadmap

## Priority 1: Critical Bug Fixes (Complete)
- [x] Fix project opening for RYUKO (summer.json fallback) — DONE
- [x] Fix toLowerCase crash in importAsset — DONE
- [x] Add regression tests for Windows paths and missing metadata — DONE
- [ ] Fix all existing project-opening Windows path errors
- [ ] Fix os error 2/3 on non-standard project folders

## Priority 2: Rendering Upgrade (Phase 2)
- [ ] PBR materials (metallic-roughness)
- [ ] Cascaded shadow maps
- [ ] HDR environment maps
- [ ] Bloom and tone mapping
- [ ] SSAO
- [ ] Color grading
- [ ] Configure graphics-quality presets: Low/Medium/High/Ultra/Custom
- [ ] Maintain backward compatibility with existing shaders

## Priority 3: World and Environment (Phase 3)
- [ ] Procedural terrain generation
- [ ] Terrain LOD
- [ ] Vegetation/grass instancing
- [ ] Water basic implementation
- [ ] Fog and atmospheric scattering
- [ ] Day/night cycle framework
- [ ] Wind simulation basic

## Priority 4: Character and Gameplay (Phase 4)
- [ ] Skeletal animation state machines
- [ ] Animation blending
- [ ] IK system basic
- [ ] Character controller improved
- [ ] Third-person camera
- [ ] First-person camera
- [ ] Navigation mesh usage (Recast present)
- [ ] Basic combat foundation
- [ ] Save/load system
- [ ] Checkpoints
- [ ] Input mapping

## Priority 5: Built-in AI Assistant (Phase 5)
- [ ] Provider configuration UI (already started)
- [ ] Test connection functionality
- [ ] Real tool registry with actual engine operations
- [ ] PROJECT: inspect_project, search_project_files, read_project_file
- [ ] SCENE: inspect_scene, create_scene, modify_transform
- [ ] RENDERING: configure_material, configure_lighting
- [ ] ASSETS: import_asset, inspect_asset
- [ ] DEBUGGING: diagnose_error, run_build, inspect_performance
- [ ] EXPORT: validate_project, prepare_release
- [ ] Permission system: 6 levels from read-only to build approval
- [ ] Conversation history persistence
- [ ] Cancellation support
- [ ] Usage reporting structure

## Priority 6: Asset Pipeline (Phase 6)
- [ ] GLB/glTF import improvements
- [ ] Texture compression support
- [ ] Material conversion pipeline
- [ ] Asset browser with thumbnails
- [ ] Dependency tracking
- [ ] Missing asset detection
- [ ] Duplicate detection
- [ ] License metadata workflow

## Priority 7: Export Pipeline (Phase 7) — CRITICAL
- [ ] Export Project as ZIP dialog
- [ ] Portable source project ZIP mode
- [ ] Production release ZIP mode
- [ ] ZIP integrity validation
- [ ] SHA-256 checksum generation
- [ ] Manifest generation
- [ ] Missing dependency detection
- [ ] Missing asset detection
- [ ] Export progress indicator
- [ ] Export cancellation
- [ ] Destination selection
- [ ] Safe filename handling
- [ ] EXPORT_REPORT.md generation
- [ ] Automated tests: extract ZIP → install deps → verify build
- [ ] Exclude absolute paths from exported ZIP
- [ ] Two modes: Portable source vs Production release

## Priority 8: External Three.js Import (Phase 8)
- [ ] RYUKO project opening (FIXED)
- [ ] package.json recognition
- [ ] summer.json recognition
- [ ] src/main.ts support
- [ ] levels/main.level.json support
- [ ] assets/ support
- [ ] vendor/ support
- [ ] public/ support
- [ ] Run with existing Vite scripts
- [ ] Type checking
- [ ] Build project
- [ ] Game preview

## Priority 9: Performance and Hardware Scaling (Phase 9)
- [ ] Frame-time monitoring
- [ ] CPU/GPU metrics where supported
- [ ] Draw-call statistics
- [ ] Memory monitoring
- [ ] Asset loading profiler
- [ ] Shader compilation diagnostics
- [ ] Automated regression tests
- [ ] Quality presets: Low/Medium/High/Ultra
- [ ] Hardware-aware defaults

## Priority 10: Testing and Release (Phase 10)
- [ ] Unit tests
- [ ] Integration tests
- [ ] Renderer tests
- [ ] Physics tests
- [ ] Project-import tests
- [ ] AI tool tests
- [ ] Provider connection tests
- [ ] ZIP export tests
- [ ] Windows build tests
- [ ] Desktop runtime smoke tests
- [ ] FINAL_ENGINE_STATUS.md
- [ ] AI_ASSISTANT_STATUS.md
- [ ] RENDERER_QUALITY_REPORT.md
- [ ] EXPORT_VERIFICATION_REPORT.md
- [ ] PERFORMANCE_REPORT.md
- [ ] KNOWN_LIMITATIONS.md

## GitHub Release Preparation
- [ ] WINTER ENGINE Windows installer
- [ ] Portable Windows build
- [ ] Source project ZIP
- [ ] Example game project ZIP
- [ ] Release notes
- [ ] Checksums
- [ ] Installation instructions

## Execution Strategy
1. Start with Priority 1 (complete — in progress)
2. Tackle Priority 2 (rendering) with scalable presets
3. Complete Priority 5 (AI assistant — in progress)
4. Implement Priority 7 (export ZIP — critical)
5. Complete Priority 8 (Three.js import — RYUKO mostly working)
6. Add regression tests at each stage
7. Build and verify each phase before moving on
8. Never mark incomplete as complete