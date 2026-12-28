# Items 11 onward: round 3 (shadow light matrix)

Fix: src/render/demo.ts lightViewProjection. A straight-down light with up = +Y produced a
degenerate view matrix (both scale terms 0), so a top-down sun cast no shadows. The up vector now
switches to +Z when the light is nearly vertical.

Test: test/render-shadow-matrix.test.js (3 tests: angled, straight down, almost straight down).
Pure math, no GPU. Passes after the fix.

Not verified: the shadow pass on real GPUs (item 12), PBR across hardware (item 13), quality
benchmarks (items 16-17). These need a browser and physical GPUs.
