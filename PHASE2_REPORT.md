# Phase 2 — Highest-value native systems

## What was built (all original TypeScript, no new dependencies)
| Module | File | Status | Tests |
|---|---|---|---|
| Perlin noise + fBm (seeded) | src/game/world/noise.ts | TESTED | deterministic, bounded, continuous |
| Poisson-disk sampling (Bridson, seeded) | src/game/world/poisson.ts | TESTED | min radius respected, in bounds, reproducible |
| Steering: seek, flee, arrive, pursue, evade, obstacle avoidance | src/game/ai/steering.ts | TESTED | direction, slow-down, lead, avoidance |
| Triangle BVH, closest-hit raycast | src/physics/bvh.ts | TESTED | matches brute force on 200 random rays |
| GPU classification and quality presets (Low/Medium/High/Ultra) | src/render/quality.ts | TESTED (rules only) | vendor/model rules, override |

## Honest limits
- **FastNoiseLite and yuka were NOT ported.** These are original implementations of the standard algorithms. The FastNoiseLite library's other noise types (simplex, cellular, domain warp) are not included.
- **The Phase 2 steering module is not yuka.** Yuka's behaviour tree, state machine and full vehicle model are not covered. Behaviour trees and enemy AI are still NOT_IMPLEMENTED.
- **GPU detection is a rule table, not a benchmark.** It reads the renderer string and max texture size only. It has not been run on the RTX 3050 target, so "stable performance on RTX 3050" is NOT verified. The 3050 is classified as medium by rule, not measured.
- **Quality presets are configuration values.** Nothing in the renderer reads them yet. Wiring them into renderer settings is a Phase 3 task.
- **BVH is not wired into picking or collision.** It is a standalone, tested query structure. Editor picking still uses the existing path.
- **Browser/render tests not run** (need headless Chromium).

## Verification
- `npm run build`: pass.
- `npm test`: 195 pass, 0 fail, 0 skipped (186 after Phase 1, plus 9 new).

## Licenses
No third-party code copied. The algorithms are published techniques (Perlin 1985, Bridson 2007, Reynolds 1999, Möller–Trumbore 1997). The upload archives remain in the project history only as references; if any later phase copies code from them, attribution must be added then.
