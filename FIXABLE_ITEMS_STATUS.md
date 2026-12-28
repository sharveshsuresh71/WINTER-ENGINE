# Fixable-here items: status (run 11)

Test totals are from `node scripts/run-engine-tests.mjs` in this session: 755 tests, 753 pass, 0 fail, 2 skipped, exit 0.
Build: `npm run build:winter`, 0 TypeScript errors.

## AI registry and clients
| Item | Status | Evidence |
|---|---|---|
| Approval bound to one operation and scene version | COMPLETE (registry) | approval request carries version and opHash; tests in ai-registry.test.js |
| Durable transaction journal, crash detection | COMPLETE (module) | src/ai/journal.ts; ai-journal.test.js (4) incl. torn-line case |
| Persistent audit log | COMPLETE (module) | journal.audit / auditLog; same tests |
| Local model adapters (Ollama, LM Studio, llama.cpp) | PARTIAL | HTTP shape tested against MOCK servers only (ai-local-models.test.js). Not connected to a real model. Tool calls are returned, not executed. |
| Claude Desktop and OpenCode config generators and diagnostics | COMPLETE (generation and diagnosis) | src/ai/client-config.ts; ai-client-config.test.js (6). Not tested with the real apps. |
| Move MCP server tools onto registry | NOT DONE | MCP tools work on project folders; registry works on an in-memory store. Needs a disk-backed store first. |
| Move Electron ai.cjs and CLI agent onto registry | NOT DONE | Same reason. |
| Remote MCP read-only with write-refusal tests | ALREADY PRESENT, not changed | desktop-electron/mcp/http.cjs; electron-mcp-http.test.js (fixed in run 7). |

## Editor and scene
| Item | Status | Evidence |
|---|---|---|
| Command module for create, delete, transform, component, material, physics, animation | COMPLETE (module) | desktop/ui/scene-commands.js; editor-scene-commands.test.js (8). |
| Bridge into desktop/ui/app.js (live state.scene edits, viewport refresh) | NOT DONE | app.js has its own history and DOM code. Wiring it in needs a browser test. |
| Hierarchy and selection sync | PARTIAL | Selection validation and subtree delete in the module. No UI sync. |
| Undo and redo shared with AI writes | COMPLETE (module) | CommandHistory records source; tested. Not yet the app's undo. |
| Runtime start, stop, pause, restart, inspection, approval for destructive actions | COMPLETE (logic) | src/game/runtime/run-control.ts; runtime-run-control.test.js (6). Not wired to the play session. |

## Engine
| Item | Status | Evidence |
|---|---|---|
| Constraint saving with scenes | NOT DONE | Needs stable body IDs first. |
| Physics debugging data, runtime error collection | NOT DONE | |
| Animation state machine and blending logic | NOT DONE | Not started this run. |
| Navigation baking and dynamic obstacles (Node tests) | NOT DONE | Not started this run. |
| Asset missing and corrupted reporting (76, 77) | COMPLETE (check module) | src/core/asset-check.ts; asset-check.test.js (5). Not wired into export or the editor. |
| UI document serialization round trip (59) | NOT DONE | |
| Secure script sandbox | NOT DONE | Design decision still needed. |

## Remaining
The MCP, Electron and CLI migrations, the app.js bridge, and the engine items above.
