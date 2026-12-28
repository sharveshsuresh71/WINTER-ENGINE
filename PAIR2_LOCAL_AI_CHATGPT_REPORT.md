# WINTER ENGINE Phase 2 — Pair 2 report

## Delivered

### 1. Local AI model discovery and project-aware inspection
- Added discovery for Ollama, LM Studio and llama.cpp through OpenAI-compatible `/v1/models` endpoints.
- Added Ollama `/api/tags` fallback when the OpenAI-compatible model listing is unavailable.
- Added configurable model server URLs and connection timeouts.
- Added `winter models [provider]` to list installed models.
- Added `winter ask "<question>" --provider ollama --model <installed-model>`.
- The local agent can execute a bounded sequence of read-only WINTER MCP inspection tools and returns structured tool results to the model. Requests have a two-minute timeout; the OpenCode starter model default is Qwen Coder 7B as a practical starting point for a 6 GB GPU, with smaller quantizations available if VRAM is tight.
- Project-root arguments are forced to the selected project for all path-scoped tools; model-provided path overrides are ignored.
- Write, import and destructive tools are not exposed to the local agent in this pair.

### 2. ChatGPT remote MCP integration
- Connected `chatgpt-web` setup to WINTER's existing authenticated HTTP MCP server.
- `winter setup chatgpt-web --project .` generates a PowerShell launcher and connection guide.
- The launcher creates a fresh 256-bit random bearer token, binds the server to loopback, and restricts it to the selected project root.
- The HTTP transport now exposes only read-only inspection tools. Write tools are blocked until the approval/rollback milestone is implemented.
- The generated guide explains that ChatGPT requires a remote HTTPS MCP endpoint or supported secure tunnel; it cannot connect directly to local stdio.

## Commands

```powershell
npm run build:winter
node dist/cli/winter.js models ollama
node dist/cli/winter.js models lm-studio
node dist/cli/winter.js models llama.cpp
node dist/cli/winter.js ask "Inspect this project's scene and missing assets" --provider ollama --model <installed-model> --project .
node dist/cli/winter.js setup chatgpt-web --project .
```

## Verification
- `node --test test/local-ai.test.mjs test/chatgpt-mcp-http.test.mjs`: 10/10 passed.
- Local agent integration test invoked the actual WINTER MCP backend and verified that a model-supplied outside-project path could not override the selected project root.
- ChatGPT HTTP test verified bearer-token enforcement, tool discovery, and remote write-tool blocking.
- ChatGPT setup generation: 4/4 structural checks passed.
- TypeScript syntax transpilation passed for `configs.ts`, `providers.ts`, and `winter.ts`.

## Not verified / remaining limitations
- Full `npm run build:winter` could not run in this environment: project `node_modules` are absent, and the globally available TypeScript compiler is older than the project's configured TypeScript 6.0 deprecation setting; it also lacks `@types/node`.
- No live Ollama, LM Studio or llama.cpp server was available, so real model downloads, inference and per-model tool-calling compatibility remain to be tested on the user's machine.
- No live ChatGPT account connection or secure tunnel was available to validate account-specific setup. ChatGPT custom MCP access depends on account/workspace availability and policy.
- ChatGPT HTTP and local-agent tools are read-only. AI code generation, scene mutation, approval UI, rollback, operation logs and write-enabled tool execution remain future pairs.
