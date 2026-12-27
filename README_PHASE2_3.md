# Phase 2 and 3 gaps (next three) — cumulative zip

This zip is cumulative against the original upload: it contains the Electron tasks 1–14, the Phase 1
fix, and this round's Phase 2/3 changes. Copy the folders over the repository, overwriting same-named files.

This round:
1. BVH-backed picking: src/game/runtime/picking.ts, src/physics/bvh.ts (triangleNormal)
2. Behaviour trees tested (existing code): test/phase2-gaps.test.js
3. GL program restored after ocean and clouds draws: src/render/gl-state.ts, src/render/ocean.ts, src/render/clouds.ts

Verified (Node, after building TypeScript 6.0.3 from outside the repo):
- test/phase2-gaps.test.js: 15/15
- test/phase1-foundation.test.js: 12/12; test/phase2-systems.test.js: 9/9; test/phase3-lod.test.js: 4/4
- test/winter.test.js: 14/14; test/generation.test.mjs: 4/4
- Electron suite: 150/150 (run earlier; unchanged by this round)

Not verified: browser tests (Phase 3 demo and ocean/lantern order), the full `npm test` (needs npm ci),
and the RTX 3050 benchmark. See PHASE2_3_GAPS_REPORT.md.
