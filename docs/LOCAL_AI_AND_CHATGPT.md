# WINTER ENGINE — Local AI and ChatGPT connection

## Local model discovery

WINTER can discover installed models from OpenAI-compatible local model servers:

- Ollama: `http://127.0.0.1:11434/v1`
- LM Studio: `http://127.0.0.1:1234/v1`
- llama.cpp server: `http://127.0.0.1:8080/v1`

Run from the WINTER repository:

```powershell
npm run build:winter
node dist/cli/winter.js models ollama
node dist/cli/winter.js models lm-studio
node dist/cli/winter.js models llama.cpp
```

Override a URL with `--url http://127.0.0.1:PORT/v1`.

## Project-aware local inspection agent

After starting the selected local model server and loading a model:

```powershell
node dist/cli/winter.js ask "Inspect the active scene and report missing assets" --provider ollama --model qwen2.5-coder:7b --project .
```

The local agent sends the project root as context and can call only read-only MCP inspection tools. Scene writes, asset imports and destructive operations are intentionally excluded until the approval and rollback milestone is implemented. The model must support OpenAI-compatible function/tool calling for this agent loop; model discovery alone does not prove tool-call support. Requests have a two-minute default timeout. The OpenCode starter model is set to Qwen Coder 7B as a more practical starting point for a 6 GB GPU; smaller quantizations may still be needed depending on available VRAM.

OpenCode can also use its configured MCP server for tool calls. Local model hosting and MCP tool execution are separate: the model generates requests, while WINTER's MCP server validates and executes permitted operations.

## ChatGPT remote MCP connection

Generate the project-specific launcher and setup guide:

```powershell
node dist/cli/winter.js setup chatgpt-web --project .
```

This creates `winter-out/chatgpt-connect.ps1` and `winter-out/CHATGPT_CONNECT.md`. The launcher starts the existing authenticated HTTP MCP server on loopback (`127.0.0.1:8765`) and scopes it to the selected project root. It generates a random bearer token; keep the launcher private.

Run the PowerShell launcher and connect ChatGPT using its custom MCP server setup. ChatGPT requires a remote HTTPS MCP endpoint or a supported secure tunnel; it cannot directly connect to a local stdio server. Use ChatGPT's Secure MCP Tunnel if available, or an authenticated HTTPS tunnel forwarding to `http://127.0.0.1:8765`. Do not expose the local port directly to the public internet. Configure Bearer authentication with the generated token.

The HTTP MCP server is authenticated and exposes only read-only inspection tools to ChatGPT. Scene writes, asset imports and editor-document writes are blocked remotely until the approval and rollback milestone is implemented. This is intentionally safer than exposing all desktop MCP operations.
