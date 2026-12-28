# WINTER Engine: shared AI registry (items 114-133, 141-149)

> **Update (Dec 2026).** Items 146-149 below ("NOT done") are now covered by `src/ai/game-builder.ts` with
> tests in `test/ai-game-builder.test.js` (natural-language planning, asset selection, build-repair loop with
> approval and rollback, runtime diagnosis, performance analysis and debugging brief). The old CLI/MCP servers
> are still not migrated onto the registry. See [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md).

Apply by copying folders over the repo. Cumulative with the fixed-run7 zip.

## Design decisions made here
- One registry (src/ai/registry.ts) for every AI client. Clients have scopes: remote ChatGPT gets read only;
  local clients get read and write.
- Every write needs approval unless the client is marked autoApprove (never for remote).
- Optimistic concurrency: a write is planned on the version the client read. If the scene changed during
  approval, the write is refused with code "conflict".
- Rollback: if saving fails, the scene is restored and the error is "persist_failed".
- One history for undo across clients, plus an audit log.
- Scene tools (src/ai/scene-tools.ts): create entity, transform, component, physics, animation, asset placement,
  scene read, entity inspect, runtime inspect (read-only, needs a live runtime).

## Verified
- test/ai-registry.test.js: 13 of 13 pass.
- Full suite (scripts/run-engine-tests.mjs): 716 pass, 0 fail, 2 skipped (718 total).
- Build: 0 TypeScript errors.

## Mapping to items
- 114 one registry: DONE for new tools. The old CLI agent (src/cli/ai/tools.ts) and MCP server
  (desktop-electron/mcp) still have their own tool lists and are NOT yet switched to this registry.
- 115 one permission system: DONE in the registry. Not yet enforced by the old CLI/MCP code paths.
- 116-124 live editor/state tools: DONE as scene-data plans (entity, transform, component, material via
  setComponent, physics, animation, asset placement).
- 125-126 runtime control/inspection: inspection DONE (read-only, needs a LiveRuntime). Control NOT done.
- 127, 117, 118-120 viewport sync: NOT done. Needs the editor viewport to apply the plans.
- 128 conflicts: DONE (optimistic version check). 129 transactions: DONE (commit/rollback).
- 130 rollback and recovery: DONE for saves. Crash recovery across restarts NOT done.
- 131 unified history: DONE (undo across clients, audit log).
- 132 local MCP writes use the approval system: NOT done. Needs the MCP server switched to the registry.
- 133 ChatGPT MCP approved writes: NOT done. Remote stays read-only (matches http.cjs).
- 141 controlled writes for local models: the scope model supports it. Not wired to Ollama.
- 143 CLI agent on the unified architecture: NOT done.
- 146-149: NOT done (generation, build/test loops, performance and debugging assistants).
- 134-140: NOT done. Needs live accounts and local model servers.
