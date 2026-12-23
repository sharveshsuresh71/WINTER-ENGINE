# Winter Engine v7 runtime systems update

This update adds reusable runtime foundations while retaining Winter's existing WebGL2 and Jolt architecture.

## Animation and skinning

- `src/game/runtime/animation.ts` samples translation/rotation/scale tracks (`LINEAR` and `STEP`), wraps clip time, blends poses, cross-fades clips, builds hierarchical matrices, and builds joint palettes from inverse-bind matrices.
- `src/game/runtime/skinning.ts` provides a CPU reference implementation for four weighted influences per vertex.
- `MeshData` optionally accepts `joints` (`Uint16Array`) and `weights` (`Float32Array`). The WebGL2 renderer accepts four influences and a palette of up to 48 joint matrices through `Material.boneMatrices`.
- Important: `parseGltf` and `uploadModel` do not yet load glTF `skins`, `JOINTS_0`, `WEIGHTS_0`, or animation channels automatically. This is not yet a complete animated glTF asset pipeline.

## Character motor

`CharacterMotor` in `src/game/runtime/character-motor.ts` is a query-adapter kinematic capsule motor with slope filtering, a step-up attempt, and ground snapping. Its `MotorQuery` adapter must ignore the controlled character. It is unit-tested with deterministic fake collision queries but is not yet connected to `src/physics/world3d.js` / Jolt.

## Shadows

`DirectionalShadowMap` creates a depth texture and framebuffer and renders depth-only mesh draws. Attach it with `Renderer.setShadowMap(shadow, lightViewProjection)`; call `shadow.render(draws, lightViewProjection)` before the colour pass. The renderer samples the depth map with a 3x3 PCF comparison. Supply a correct light view-projection matrix and matching draws. This implementation has TypeScript validation but no successful browser/GPU test in the current sandbox because Chromium could not initialize EGL/ANGLE.

## Particles, audio, LOD and editor foundation

- `ParticleEmitter`: deterministic, bounded CPU particle simulation with gravity and lifetime. It does not yet draw GPU-instanced particles.
- `AudioEngine`: Web Audio decoding, caching, playback voices, master volume, stop and resume. Browser gesture/device playback still needs a real-browser test.
- `selectLod` and `LodHysteresis`: LOD level selection and threshold hysteresis. Automatic model asset switching is not yet connected to renderer scene entities.
- `CommandHistory`, `ValueCommand`, and `SelectionModel`: undo/redo and selection foundation. These are not a full visual editor UI.
- `src/game/recast-navigation`: existing triangle-derived graph and A* path query remain available; a full voxel Recast build and crowd navigation are not included.

## Validation

- `tsc -p tsconfig.json`: passed.
- `node --test test/runtime-systems.test.js`: 10 passed.
- Broader test subset: 42 passed; Jolt game tests were blocked because `jolt-physics` was not installed in the extracted sandbox.
- Browser/GPU shadow validation was attempted but blocked by EGL/ANGLE initialization failure in the sandbox.
- Windows build and hardware validation have not been performed.
