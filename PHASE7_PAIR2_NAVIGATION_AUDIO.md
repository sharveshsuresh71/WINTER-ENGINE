# WINTER ENGINE — Pair 2 Integration Update

## Included

### Navigation
- Added `src/game/recast-navigation/scene-bake.ts` to collect Babylon-compatible mesh position/index buffers, apply world transforms, filter disabled/invisible meshes, and produce the triangle buffers consumed by the existing Recast WASM runtime.
- Added `bakeNavigationFromScene()` to build a Detour navmesh from editor/runtime scene geometry.
- Added `src/game/recast-navigation/navigation-agent.ts`: Detour path requests, waypoint following, acceleration-limited steering, stop radius, and local obstacle-repulsion steering.
- Exported the new navigation APIs through the recast-navigation barrel and runtime barrel.
- Existing `RecastRuntime` still owns native Recast/Detour build, query, export/load, and disposal. The WASM binary is not replaced.

### Spatial audio
- Extended the existing runtime audio engine without changing its `play`, `playAt`, `setListener`, `setVolume`, `load`, and `dispose` entry points.
- `playAt()` now supports an occlusion amount (0–1) that controls a low-pass filter and a per-voice `reverbSend` (0–1).
- Added `setReverb(0..1)` using a small dependency-free feedback-delay room effect.
- Existing HRTF panning, inverse-distance attenuation, listener orientation, buffer decoding, voice cleanup, and offline rendering support remain in place.

## Usage

```ts
const { navMesh, geometry } = bakeNavigationFromScene(recastRuntime, scene.meshes, {
  cellSize: 0.2,
  cellHeight: 0.1,
  agentHeight: 1.8,
  agentRadius: 0.35,
  agentMaxClimb: 0.35,
  maxSlopeDegrees: 45,
});
const agent = new NavigationAgent(navMesh, [0, 0, 0], { speed: 3.5 });
agent.setDestination([12, 0, 8]);
// Call from the game's simulation/update loop:
const worldPosition = agent.update(deltaSeconds, nearbyObstacles);
```

```ts
await audio.load('forest-wind', windBytes);
audio.setListener(cameraPosition, cameraForward, cameraUp);
audio.setReverb(0.22);
audio.playAt('forest-wind', [8, 0, -4], {
  volume: 0.8,
  maxDistance: 45,
  occlusion: 0.65, // supply from a scene raycast/visibility query
  reverbSend: 0.4,
});
```

## Verification performed

- Targeted strict TypeScript compilation passed for the changed runtime and navigation modules using the available TypeScript compiler.
- `test/navigation-agent.test.mjs`: 3/3 passed (waypoint following and arrival, invalid/unreachable handling, scene transform/index collection).
- Browser audio test file passed `node --check` syntax validation.

## Important remaining integration limits

- The navigation agent uses local obstacle-repulsion steering, not DetourCrowd's full reciprocal-velocity-obstacle simulation. Dynamic obstacle carving/tile-cache rebuild is not added here.
- The audio occlusion value is supplied by the game/editor scene query; this patch does not automatically raycast scene geometry for every audio voice. The reverb is a lightweight feedback-delay room effect, not a high-quality convolution/HRTF room simulation.
- The full editor navmesh-bake panel, navigation debug visualization, authoring serialization, packaged Windows runtime, and physical-device audio tests still require end-to-end acceptance testing.
- The Chromium OfflineAudioContext integration suite was not run in this environment because the full project dependency install/browser harness is not present. Do not treat this patch as physical-device audio validation.
