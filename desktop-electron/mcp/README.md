# WINTER ENGINE MCP server

Lets coding agents work on WINTER projects through the same backend the editor uses.

## Start it

From the `desktop-electron` folder:

```
node mcp/server.cjs
```

It talks JSON-RPC over stdin and stdout, so agents start it themselves. You don't run it by hand.

## Restrict which folders agents may use (recommended)

Set `WINTER_MCP_ROOTS` to the project folders the agent may touch. Separate several folders with `;` on Windows or `:` on Linux and macOS.

## Connect an agent

Most agents read an `mcpServers` entry like this. Replace the paths with your own.

```json
{
  "mcpServers": {
    "winter-engine": {
      "command": "node",
      "args": ["C:/Users/sweth/Downloads/WINTER ENGINE/desktop-electron/mcp/server.cjs"],
      "env": { "WINTER_MCP_ROOTS": "C:/Users/sweth/Documents/WinterProjects" }
    }
  }
}
```

Where this goes depends on the agent:

- **Claude Desktop:** `claude_desktop_config.json`, under Settings > Developer.
- **Claude Code:** run `claude mcp add winter-engine -- node "C:/.../desktop-electron/mcp/server.cjs"`.
- **Cursor:** Settings > MCP, or `.cursor/mcp.json`.
- **Other agents (Codex, OpenCode, and others):** use the `mcpServers` entry in the agent's MCP config.

## Tools

| Tool | What it does |
|---|---|
| `winter_create_project` | Create a project in an empty folder |
| `winter_open_project` | Open a project and return its manifest |
| `winter_load_scene` | Load and validate a scene |
| `winter_save_scene` | Validate and save a scene; invalid scenes are refused |
| `winter_validate_scene` | Check a scene object without saving |
| `winter_missing_assets` | List assets the scene references but that are missing |
| `winter_list_assets` | List models, animations, audio and textures |
| `winter_import_asset` | Import a file with header checks |
| `winter_save_editor_doc` / `winter_list_editor_docs` / `winter_load_editor_doc` | Editor documents |

Tool errors come back with `isError: true` and the reason, so the agent can correct its input.

## Not included yet

Play/stop, building a standalone game, and the AI assistant tools are not exposed here. They aren't finished in the Electron build yet.

## Run it for remote agents (ChatGPT, OpenCode, Kilo Code, others)

Remote agents connect to a URL, so the server has to run over HTTP and be reachable from the internet. Every request must send a secret token.

**1. Start the server** (PowerShell, from `desktop-electron`):

```powershell
$env:WINTER_MCP_TOKEN = "replace-with-a-random-string-of-32-plus-characters"
$env:WINTER_MCP_ROOTS = "C:\Users\sweth\Documents\WinterProjects"
node mcp\http.cjs
```

It listens on `http://127.0.0.1:8765/mcp`. The server refuses to start without a token of at least 16 characters.

**2. Make it reachable over HTTPS.** Install cloudflared, then in a second window run:

```powershell
cloudflared tunnel --url http://127.0.0.1:8765
```

It prints an address like `https://something.trycloudflare.com`. Your MCP URL is that address plus `/mcp`. Quick tunnel addresses change each time you restart cloudflared, so update the agent config when that happens. For a fixed address, set up a named tunnel or host the server on a server you control.

**3. Point the agent at it**

- **OpenCode** (`opencode.json` in your project or your OpenCode config folder):

```json
{
  "mcp": {
    "winter-engine": {
      "type": "remote",
      "url": "https://something.trycloudflare.com/mcp",
      "headers": { "Authorization": "Bearer replace-with-your-token" },
      "enabled": true
    }
  }
}
```

- **Kilo Code** (MCP settings file, `mcp_settings.json`, or Settings > MCP Servers):

```json
{
  "mcpServers": {
    "winter-engine": {
      "type": "streamable-http",
      "url": "https://something.trycloudflare.com/mcp",
      "headers": { "Authorization": "Bearer replace-with-your-token" }
    }
  }
}
```

- **ChatGPT (web):** Settings > Apps > Advanced settings > turn on Developer mode, then add a new connector with the MCP URL. ChatGPT's connector form may only offer OAuth or no authentication, not a custom bearer header. If it has no field for the token, tell me, and I'll add OAuth support so ChatGPT can sign in. I have not been able to check ChatGPT's current form from here.

**Local agents don't need a tunnel.** OpenCode and Kilo Code can also run the stdio version on your PC with `"command": "node"` and `"args": ["…/desktop-electron/mcp/server.cjs"]`.

**Security.** The bearer token is the only lock on the HTTP server. Keep it secret, use `WINTER_MCP_ROOTS`, and stop the server (Ctrl+C) when you aren't using it. Anyone who has the URL and the token can change files in the allowed folders.
