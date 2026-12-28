# WINTER ENGINE Phase 2 — Pair 1: Claude Desktop + OpenCode

## What changed

- Both clients now launch the same `desktop-electron/mcp/server.cjs` MCP backend.
- Claude Desktop config generation emits the supported `mcpServers` stdio shape.
- OpenCode config generation uses the current V2 `mcp.servers` shape, including `command`, `cwd`, `environment`, `disabled`, and `timeout`.
- Both generated configs set `WINTER_MCP_ROOTS` to the selected WINTER project folder, restricting MCP project operations to that folder.
- The repository's `opencode.json` no longer points at an unrelated filesystem MCP server or a user-specific absolute path.
- Config tests now check that both clients use the shared Electron MCP backend and that the project root is passed to the server.

## Existing backend capabilities exposed to both clients

The shared MCP server currently exposes project create/open, scene load/save/validation, missing-asset checks, asset listing/import, and editor-document list/load/save tools. These are project-file backend operations; they do not yet constitute live control of an already-running editor viewport or game runtime.

## Setup

From the WINTER ENGINE repository root:

```powershell
node bin/winter.js setup claude-desktop --project (Get-Location).Path
node bin/winter.js setup opencode --project (Get-Location).Path
```

The generated files are written under `winter-out`. Merge the Claude `mcpServers` entry into `%APPDATA%\Claude\claude_desktop_config.json`. For OpenCode, place the generated `opencode.json` in the project root and launch OpenCode there.

## Security boundary and limitations

`WINTER_MCP_ROOTS` restricts the project paths accepted by the MCP server. This pair does not add per-operation approval prompts, transactional rollback, multi-client locking, live viewport inspection, or runtime launch/debug tools. The existing write-capable MCP tools should only be enabled for a project folder the user intends the AI client to edit. Approval/rollback remains a later milestone.

## Verification status

- MCP protocol tests already present in `test/electron-mcp.test.js` exercise initialize, tool discovery, create/open/save/load, invalid-scene rejection, asset import header checks, and root isolation.
- New config assertions were added to `test/winter.test.js`.
- This environment has no `node_modules`, so the TypeScript build and full test suite could not be executed here. Static JSON and source checks are run separately during packaging.
- Claude Desktop and OpenCode have not been launched in this environment; real client connection confirmation remains a user-side test.
