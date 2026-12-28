# AI architecture: completion status

> **Update (Dec 2026).** This is a historical audit from before the registry was wired to anything. Since then:
> local model tool calls run through the shared registry (`src/ai/local-agent.ts`, `test/ai-local-agent.test.js`,
> mock servers); natural-language game creation, diagnosis, performance analysis and the approval+rollback repair
> loop exist in `src/ai/game-builder.ts` (`test/ai-game-builder.test.js`); the gameplay script sandbox exists in
> `desktop-electron/backend/script-sandbox.cjs` + `script-runner.cjs` with host-object escape and network-denial
> tests. Still NOT DONE: migrating MCP / old Electron AI / CLI onto the registry, a live editor bridge, runtime
> control, a browser Worker sandbox, and replacing `new Function` in `src/game/runtime/script-runtime.ts`.
> See [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md) for items 37-116.

Classification: COMPLETE (implemented and tested), PARTIAL (implemented, not integrated or not fully accepted),
NOT IMPLEMENTED, BLOCKED (external access or infrastructure required).

This turn produced an audit and corrected status. No AI subsystem was migrated.

## Files changed this turn
- AI_AUDIT_PLAN.md (new): audit findings and the dependency-aware plan.
- AI_COMPLETION_STATUS.md (new): this file.
- No source or test files were changed.

## Architecture status
| Task | Status | Notes |
|---|---|---|
| 1. Shared registry (src/ai/registry.ts) | PARTIAL | Implemented and tested in isolation (13 tests). No client uses it. |
| 2. One tool schema | NOT IMPLEMENTED | Three schemas exist (zod in MCP, Anthropic input_schema in backend/ai.cjs, plain functions in CLI). |
| 3. One permission model | PARTIAL | Model exists in the registry. Old paths (MCP, CLI) still do their own checks. |
| 4. One approval workflow | PARTIAL | Registry approval exists. Old CLI approval (src/cli/ai/tools.ts) is separate. |
| 5. One operation history | PARTIAL | Registry history exists. Editor keeps its own undo history (desktop/ui/app.js). |
| 6. One audit log | PARTIAL | Registry log exists in memory only; not persisted. |
| 7. One scene versioning | PARTIAL | SceneStore versions in memory. Not connected to disk or editor. |
| 8. Conflict detection | PARTIAL | Optimistic version check, tested with two clients in-process. |
| 9. Consistent error handling | PARTIAL | Registry error codes exist. Old clients return different shapes. |
| 10. Persistent operation history | NOT IMPLEMENTED | |
| 11. Crash recovery via durable journal | NOT IMPLEMENTED | |
| 12. Live editor command bridge (117) | NOT IMPLEMENTED | No IPC bridge to the editor. |
| 13. Live scene hierarchy and viewport sync (127) | NOT IMPLEMENTED | |
| 14. Live entity/transform/component/material/physics/animation/asset edits (116, 118–124) | PARTIAL | Plans exist in src/ai/scene-tools.ts. Nothing applies them to the editor or viewport. |
| 15. Runtime inspection (126) | PARTIAL | Read-only tool exists; needs a live runtime attached, which nothing provides. |
| 16. Runtime control: start, stop, pause, restart (125) | NOT IMPLEMENTED | |
| 17. Migrate MCP server onto registry (132) | NOT IMPLEMENTED | |
| 18. Remote ChatGPT approved writes (133) | NOT IMPLEMENTED | Remote stays read-only, as today. |
| 19. CLI agent onto registry (143) | NOT IMPLEMENTED | |
| 20. Claude Desktop and OpenCode compatibility (136, 137) | BLOCKED | Needs the clients installed. Config generation not written. |
| 21. Ollama, LM Studio, llama.cpp (138–140) | BLOCKED | Needs local model servers. Provider code not written. |
| 22. Natural-language game creation (146) | NOT IMPLEMENTED | |
| 23. Build, test and repair workflow (144, 145) | NOT IMPLEMENTED | |
| 24. Performance and debugging AI (147–149) | NOT IMPLEMENTED | |
| 25. Script sandbox (88, 89) | NOT IMPLEMENTED | Current runner uses new Function. Needs a design decision. |

## Test commands executed
- node scripts/run-engine-tests.mjs (last full run before this turn): 718 tests, 716 pass, 0 fail, 2 skipped.
- node --test test/ai-registry.test.js: 13 of 13 pass.
- npm run build:winter: 0 TypeScript errors.

These results describe the source as it was before this turn; no source changed in this turn.

## Security test results
Not run this turn. Existing checks (path containment in src/cli/apply.ts, remote read-only list in desktop-electron/mcp/http.cjs) were
inspected but not re-tested here.

## Known failures
None in the full suite. The earlier "DONE" labels for items 116–131 were overstated and are corrected above.

## External connectivity not verified
ChatGPT remote, Claude Desktop, OpenCode, Ollama, LM Studio, llama.cpp. None were tested against a live service.

## Remaining work
See AI_AUDIT_PLAN.md section 3 for the ordered steps, and section 4 for the four decisions needed before implementation.
