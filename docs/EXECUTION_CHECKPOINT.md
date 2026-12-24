# Integration matrix (Phase 0)

Rows are subsystems. Columns show whether each subsystem is connected to another, verified by an import from runtime code, not a test. "Test-only" means the connection exists only in `test/`.

Legend: Y = runtime connection exists; T = test-only connection; N = none found.

| From \ To | Physics | Character controller | Renderer | Animation (Ozz) | Terrain | Navigation | Audio | Effects | Editor | CLI |
|---|---|---|---|---|---|---|---|---|---|---|
| Third-person example | Y | Y (public API, via engine) | Y | N | Y | N | N | N | N | N |
| Engine (`createEngine`) | Y (owns physics) | Y (owns controllers) | Y (scheduled) | N | N | N | N | N | N | N |
| Character example | N | N | Y | Y (`game/ozz/index`) | N | N | N | N | N | N |
| Model viewer, large-mesh, draco-viewer | N | N | Y | N | N | N | N | N | N | N |
| Render demo | N | N | Y | N | N | N | N | N | N | N |
| Physics (`world3d`) | — | Y | N | N | Y (heightfield) | N | N | N | N | N |
| Character controller | — | — | N | N (Phase 5 not started) | N | N | N | N | N | N |
| Animation runtime (`game/runtime/animation`) | N | N | N | T | N | N | N | N | N | N |
| Skinning (`game/runtime/skinning`) | N | N | T | T | N | N | N | N | N | N |
| Navigation (`game/recast-navigation`) | N | N | N | N | N | T | N | N | N | Y (plugin list reference only) |
| Audio (`game/runtime/audio`) | N | N | N | N | N | N | — | N | N | N |
| Effects / particles | N | N | N | N | N | N | N | — | N | N |
| Editor (`game/runtime/editor`) | N | N | N | N | N | N | N | N | — | N |
| ECS / scene / loop (`core/*`) | N | N | N | N | N | N | N | N | N | N |
| CLI | N | N | N | N | N | N | N | N | N | — |

## Findings

1. The third-person example connects physics, the character controller, terrain and the renderer through `createEngine`, using the public controller API. Before Phase 1 it used the legacy wrappers and its own loop.
2. Animation is not connected to the character controller in any runtime. Phase 5 of Milestone 3 is the first planned connection.
3. The character example uses Ozz but not physics. The third-person example uses physics but not Ozz. No example combines them.
4. Audio, particles, effects, navigation and the editor have no runtime callers. They are unit-tested only.
5. The core ECS, scene and loop exist and are tested, but no example uses them as the application lifecycle. Examples manage their own `requestAnimationFrame` loop.
6. The CLI is connected to plugins and providers only through configuration. It does not launch or run a game.

## What this means for the master prompt

The prompt asks for one integrated engine. The matrix shows several complete subsystems that do not yet meet in a runtime. The highest-value integration is the one that already exists in two examples: physics + character controller + animation + renderer, in one playable scene. That is the target of Phase 1 and Phase 5 of Milestone 3, and it is the first step of the master roadmap.

## Milestone 0 update (2026-12-24)

No new runtime connections were added in this milestone. The matrix above remains the source of truth for runtime callers. Desktop shell and editor rows are still MISSING; see `docs/WINDOWS_DESKTOP_ROADMAP.md`.
