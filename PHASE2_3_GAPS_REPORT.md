# Phase 2 and 3 gaps: next three, and corrections to older reports

## Closed in this round (each has a test)
1. **BVH wired into picking.** `src/game/runtime/picking.ts`: `screenRay` turns a screen position into a
   world ray; `pickSurface` returns the closest surface hit with distance, point, normal and triangle.
   `TriangleBVH.triangleNormal` added. Tests: `test/phase2-gaps.test.js` (ray direction, hit, miss,
   max distance, nearest of two surfaces, normal). The editor's viewport does not call this yet.
2. **Behaviour trees tested.** `src/game/limboai/index.ts` (Sequence, Selector, Inverter, Repeat, Wait,
   BehaviorTree, StateMachine) had no tests. Now covered in `test/phase2-gaps.test.js`. The Phase 2 report
   said behaviour trees were NOT_IMPLEMENTED; that was out of date. They exist and are now tested.
   Enemy AI in the engine uses the state machine in `src/game/gameplay/enemy-ai.ts`, not this tree.
3. **GL program state restored after draws.** The Phase 3 report listed as a known limit that the ocean left
   its program bound, so the lantern had to be drawn before it. `src/render/gl-state.ts` (`bindProgram`)
   restores the previous program; the ocean and clouds draws use it. Tested against a recording fake GL.
   **Not checked in a browser:** the lantern-after-ocean order itself has not been re-run in Chromium.

## Corrections to older reports
- `PHASE3_UPDATE_REPORT.md` said bloom, SSAO, shadow pass, and LOD switching were NOT built. The code
  does them now: `quality-apply.ts` sends bloom and SSAO to `post.ts`; `demo.ts` renders the shadow pass
  every frame; `lod.ts` switches meshes. That update is superseded by `PHASE3_REPORT.md`.
- `PHASE2_REPORT.md` said quality presets were not read by the renderer; Phase 3 wires them in.

## Still open
- GPU tier by rule only. The RTX 3050 has not been benchmarked; "stable performance on RTX 3050" is not verified.
- Picking is not connected to the Electron editor viewport.
- The Phase 3 browser tests (`test/phase3-demo.browser.test.mjs`, ocean and program order) were not run;
  they need headless Chromium.
- Yuka and FastNoiseLite were not ported; the in-house versions cover the algorithms named in Phase 2.
