# Status (run 14): no partial items

> **Historical snapshot.** Some "NOT DONE" lines below (animation state machine and blending, UI document
> round-trip, parts of the sandbox and AI registry wiring) were addressed in later runs. See
> [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md) for the current evidence-based status of items 37-116.

Totals from this session's full run (`node scripts/run-engine-tests.mjs`): 772 tests, 770 pass, 0 fail, 2 skipped (by the tests themselves). Exit 0.
Build: `npm run build:winter`, 0 TypeScript errors.

## DONE (implemented and tested)
- Local model tool calls run through the shared registry, with the client set by the host. A remote client is refused,
  an unapproved write is refused, unknown tools are refused, step count is capped, and an unreachable server is reported.
  Tests: test/ai-local-agent.test.js (6). Mock servers only, see below.
- Physics debug view: debugBodies() lists every body's pose, velocity and active state, read-only.
  Tests: test/physics-debug.test.js (2), real Jolt.
- Constraint saving with scenes: hinge and distance constraints are validated at save time (target exists, target has a body,
  no self-link, finite numbers, valid limits), survive save and load, and are applied when Play starts. A constraint whose
  target has no body is an error. Tests: test/scene-constraints.test.js (6), test/physics-constraint-play.test.js (3).

## NOT DONE
- Local model providers against live servers (Ollama, LM Studio, llama.cpp): BLOCKED. Tests use mock servers and say so.
- Hierarchy and selection sync in the editor UI: NOT DONE.
- Wiring the command module into desktop/ui/app.js (live state.scene edits, shared undo): NOT DONE.
- Constraint authoring UI in the editor (item 69): NOT DONE. Constraints can be present in the scene file and are played.
- Moving the MCP server, Electron AI backend and CLI agent onto the registry: NOT DONE (needs disk-backed store).
- UI document serialization round-trip (item 59): NOT DONE.
- Animation state machine and blending logic: NOT DONE.
- Navigation baking and dynamic obstacles: NOT DONE.
- Physics error collection (runtime): NOT DONE.
- Web Worker script sandbox for the browser: NOT DONE (needs a browser to test).
