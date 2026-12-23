# Winter Engine — reference-led upgrade direction

Winter remains its own engine. These references are used for architecture and feature goals, not as runtime dependencies or as permission to copy proprietary code.

## Reference roles

- **Unreal Engine:** production 3D content pipeline, physically based materials, skeletal mesh/skeleton/animation asset separation, animation graphs, physics assets, lighting and post-process workflows.
- **Summer Engine:** agent-first project operations, scene/script/asset editing, MCP-driven play-test and inspect loops, and export/publishing ergonomics. The public `SummerEngine/summer` repository is the agent CLI/MCP/skills integration; the engine app itself is distributed separately.
- **Talos Engine:** deterministic fixed-step simulation and replay, observable engine state for agents, repeatable automated play-tests, and scalable rendering/effects design. Treat current feature claims as reference goals, not assumptions that Winter already has parity.

## Upgrade order

1. **Rendering/material foundation (current code slice):** tangent frames; glTF metallic/roughness factors and maps; normal and emissive maps; consistent texture colour spaces; material viewer integration.
2. **Skeletal pipeline:** glTF skins, joint hierarchy, inverse bind matrices, vertex weights, animation samplers/channels, animation clips, blending, events, and CPU/GPU skinning tests.
3. **Character movement:** grounded contact query, slope limit, step-up/step-down, stair regression scenes, and explicit movement test fixtures around the existing Jolt integration.
4. **Lighting and scale:** shadow maps, post-processing, environment/tonemapping, frustum/occlusion/LOD policy, and performance counters.
5. **Game systems:** audio mixer and spatial audio; data-driven particles; navigation; UI; safe script runtime.
6. **Agent/editor loop:** scene inspection, structured diffs, play/replay, deterministic input capture, error reporting, asset import validation, and Windows build/export checks.

## Engineering guardrails

- Keep the existing renderer and Jolt integration; do not embed Unreal, Summer, or Talos as a hidden runtime.
- Add one subsystem at a time with unit tests and an executable demo before advancing.
- Preserve glTF 2.0 conventions, including linear-vs-sRGB texture semantics and packed metallic/roughness channels.
- Report browser/GPU/Windows verification separately from TypeScript compilation and CPU-side tests.
