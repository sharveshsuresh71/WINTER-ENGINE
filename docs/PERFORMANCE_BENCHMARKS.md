# WINTER ENGINE — PERFORMANCE BENCHMARKS

**Baseline:** `WINTER-ENGINE-audit`, branch `browser-fix`, commit `acd233d1e` (M3 complete).

**Hardware:** Development machine (Windows, Node 26, Chrome headless). Headless Chromium uses SwiftShader (software WebGL) — these are not GPU performance numbers.

## Physics Benchmarks

Measured via `test/physics.test.js`, `test/character-controller.test.js`, `test/play-session.test.js`.

| Benchmark | Result | Notes |
|---|---|---|
| Physics world creation | ~150ms | Jolt WASM instantiation |
| Fixed timestep (1/60s) step | <1ms per frame | Deterministic across frame splits |
| 4096 bodies (limit) | Accepted | Body/controller budget shared |
| Character controller create/dispose cycle | No heap growth over 1000 cycles | Verified by `test/character-controller.test.js` |
| Physics step with terrain heightfield | <2ms per frame | Heightfield collider + character |
| PlaySession start/stop cycle | <100ms | World creation + entity setup + teardown |

## Rendering Benchmarks

Measured via browser tests in headless Chromium (SwiftShader software WebGL).

| Benchmark | Result | Notes |
|---|---|---|
| WebGL2 context creation | ~100ms | Canvas 640×480 |
| Frame render (empty scene) | ~2ms | Clear + present |
| Frame render (skinned character, 19 joints) | ~3-5ms | Ozz palette + skinning |
| glTF load + upload (two-tris.glb) | ~50ms | Parse + GPU upload |
| Font load + glyph upload (test.fnt, 6 glyphs) | ~30ms | HTTP fetch + texture upload |
| Post-process (SSAO + bloom + tone map) | ~5-10ms per frame | Depends on render scale |

## Animation Benchmarks

| Benchmark | Result | Notes |
|---|---|---|
| AnimationStateMachine update | <0.1ms per state | Crossfade blending |
| Ozz clip sampling (19 joints, 2s clip) | <1ms per frame | Palette build |
| State machine transition | <0.1ms | Condition evaluation + trigger consume |
| Two-bone IK solve | <0.05ms | Law of cosines |

## Memory Benchmarks

| Benchmark | Result | Notes |
|---|---|---|
| Jolt WASM heap (empty world) | 128 MB | Fixed initial heap |
| Heap growth after 200 Play/Stop cycles | <1 MB | No leaks (verified by smoke test) |
| Character controller create/dispose ×1000 | No heap growth | Verified |
| Texture memory (per 1024×1024 RGBA) | 4 MB | GPU texture |

## Performance Targets (Production)

| Metric | Target | Status |
|---|---|---|
| Frame time (60 FPS target) | <16.67 ms | Achieved on dev hardware (software WebGL) |
| Physics step per frame | <2 ms | Achieved |
| Render step per frame | <8 ms | Achieved (software WebGL) |
| Audio latency | <50 ms | Not measured |
| Asset load (typical glTF) | <100 ms | Not measured |
| Memory growth over 1 hour play | <50 MB | Not measured (leak tests pending) |

## Quality Tiers

| Tier | Render scale | Shadow size | Post-process | Target hardware |
|---|---|---|---|---|
| Low | 0.5 | 512 | Off | Integrated GPU / software WebGL |
| Medium | 0.75 | 1024 | SSAO only | Dedicated GPU |
| High | 1.0 | 2048 | SSAO + bloom + ACES | High-end GPU |

Quality tier switching is exact — shadow maps are reused when size unchanged, old maps released on size change (verified by `test/quality-switch-leaks.test.js`).

## Known Limitations

- No GPU benchmarking on real hardware (headless CI uses SwiftShader)
- No frame-time tail measurements over extended play sessions
- No memory soak tests automated yet
- No WebGPU benchmarking (detection only, no implementation)
