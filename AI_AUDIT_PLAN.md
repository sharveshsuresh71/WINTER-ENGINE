# WINTER-ENGINE AI architecture: audit and dependency-aware plan

## 1. Audit findings (verified against source)

| Area | Finding | Evidence |
|---|---|---|
| Shared registry | src/ai/registry.ts exists, but nothing outside its own test imports it. | grep: only test/ai-registry.test.js |
| Tool definitions | Three separate AI tool implementations exist. | src/cli/ai/tools.ts (file read/write only); desktop-electron/mcp/server.cjs (15 tools, zod-validated); desktop-electron/backend/ai.cjs (about 20 tools, Anthropic-style input_schema) |
| Editor scene | The editor keeps its own scene object (state.scene, a plain {entities} object) and its own undo closures. | desktop/ui/app.js lines ~129-130, 582, 727 |
| Scene model mismatch | The registry's SceneDoc (formatVersion, nextId, entities with components) is not the editor's model. Not yet compared field by field. | desktop/ui/app.js, src/ai/registry.ts |
| Two desktop shells | desktop/ (Tauri, src-tauri) and desktop-electron/ (Electron). The request says not to migrate to Tauri and not to break Electron. | directory listing |
| Editor bridge | None. No command channel from the AI layer to the editor exists. | no matching code |
| Runtime control | Runtime start/stop exists in the editor (Play/Stop) and in backend/play-session code, but no AI-facing control or inspection API exists. | desktop/ui/app.js Play/Stop |
| Security | Path checks exist (safeTarget, assertAllowed). Remote HTTP is read-only via READ_ONLY_TOOLS. Script sandbox was not changed (uses new Function in src/game/runtime/script-runtime.ts). | desktop-electron/mcp/http.cjs, src/cli/apply.ts, script-runtime.ts |
| Tests | AI tests: src/cli, desktop-electron/test files, test/ai-registry.test.js. Full suite last run: 716 pass, 0 fail, 2 skipped. | scripts/run-engine-tests.mjs |

## 2. Corrections to AI_REGISTRY_STATUS.md

The previous status marked items 116–124 as DONE. That was wrong. src/ai/scene-tools.ts produces scene-data plans. Nothing applies them to the editor or viewport. They are PARTIAL at best: implemented in the registry, not integrated.

Items 128–131 (conflicts, transactions, rollback, unified history) are implemented in the registry and tested in isolation. They are not used by any real client, so they are PARTIAL.

## 3. Dependency-aware plan

Order matters. Each step depends on the ones above it.

1. Decide the canonical scene model (DECISION NEEDED). Options: (a) make the editor's state.scene conform to the registry SceneDoc, or (b) write an adapter between the two. Option (a) is cleaner, but touches the editor's rendering and save code.
2. Decide the editor of record (DECISION NEEDED). desktop/ (Tauri) or desktop-electron/. The request forbids migrating to Tauri, so the bridge target is most likely desktop-electron.
3. Persistence and journal: a durable transaction journal file in the project folder, with write-ahead entries and recovery on startup. Depends on 1.
4. Editor command bridge: an IPC channel carrying validated commands to the editor and confirmed results back. Depends on 1 and 2.
5. Migrate MCP server (desktop-electron/mcp/server.cjs) onto the registry, keeping its tool names and tests. Depends on 3 and 4 for write tools. Read tools can migrate first.
6. Migrate desktop-electron/backend/ai.cjs onto the registry. Depends on 5.
7. Migrate the CLI agent (src/cli/ai/agent.ts, tools.ts). Depends on 3.
8. Runtime control and inspection tools (start, stop, pause, inspect). Depends on 4.
9. Local model providers (Ollama, LM Studio, llama.cpp): discovery and tool-call parsing, routed through the registry. Depends on 5 or 7.
10. Claude Desktop and OpenCode: MCP config generation and diagnostics. Depends on 5.
11. Natural-language game creation, build and repair workflows, performance analysis. Depends on 4, 8 and 9.
12. Script sandbox replacement (item 88). Independent, but needs a design decision (worker or realm).

## 4. Decisions needed before implementation

- Which desktop shell is the editor of record?
- Is the editor's scene model (state.scene) the canonical one, or is the registry SceneDoc?
- Should the script runtime be sandboxed with a Web Worker, or by moving scripts out of process?
- What should remote ChatGPT be allowed to change, if anything? Current answer is nothing.

## 5. Not verifiable here

Real connectivity to ChatGPT, Claude Desktop, OpenCode, Ollama, LM Studio and llama.cpp needs those services installed and accounts. These can only be tested with mocks, which must be labelled as mocks.
