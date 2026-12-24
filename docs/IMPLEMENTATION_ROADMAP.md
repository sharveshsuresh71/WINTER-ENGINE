# Implementation roadmap

Order follows the engine-repair prompt. Each milestone is done only when it has tests, a runtime check where it applies, and a feature-status entry.

| # | Milestone | State | Next concrete step |
|---|---|---|---|
| 1 | Asset pipeline and skinned glTF | IN_PROGRESS | Load a real rigged GLB from an external source (for example a Khronos sample) and add it as a fixture; add morph targets |
| 2 | Ozz and GPU skinning | MISSING | Compute joint matrices (joint world * inverse bind) each frame and set `uBones`/`uUseSkin`; connect `src/game/ozz` to a demo character |
| 3 | Physics and character controller | MISSING | Remove `jolt-world.ts` after moving its test; evaluate Jolt CharacterVirtual for slopes and steps |
| 4 | Navigation and NPCs | MISSING | Agent radius/height, path following, one NPC demo |
| 5 | Renderer and resource lifecycle | MISSING | Shared-texture reference counting; LOD selection from meshoptimizer output |
| 6 | Effects and audio | BLOCKED (Effekseer); MISSING (audio demo) | Build Effekseer for the browser, or keep CPU particles and say so; wire audio into a demo |
| 7 | TypeScript scripting | MISSING | Script loader with lifecycle, sandboxed execution, typed API |
| 8 | Visual editor | MISSING | Hierarchy, viewport, inspector on the real `World` |
| 9 | In-engine AI assistant | MISSING | Provider manager and approval flow; MCP stays optional |
| 10 | Security hardening | IN_PROGRESS | Symlink-aware path checks; resource-leak tests |
| 11 | Integrated demo | MISSING | Depends on milestones 1–8 |
| 12 | Release verification | IN_PROGRESS | Rerun all suites per release; Windows CI verification |
