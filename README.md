# Winter Engine

<p align="center"><img src="docs/assets/winter-logo.png" alt="WINTER logo: a polar bear with a flower crown" width="320"></p>

An AI-driven game engine CLI. Winter Engine is an original project. It connects the AI tools you already use to a single project folder.

| Provider | How it connects |
|---|---|
| Claude Desktop | MCP server over stdio (`winter setup claude-desktop`) |
| OpenCode + local models | OpenCode config with an OpenAI-compatible local model (Ollama, LM Studio, llama.cpp) and the MCP server (`winter setup opencode --local ollama`) |
| ChatGPT (web) | Prompt pack you paste into the chat, then `winter apply reply.md` |

## Quick start

```bash
node bin/winter.js providers
node bin/winter.js setup claude-desktop --project ~/my-game
node bin/winter.js setup opencode --project ~/my-game --local lm-studio
node bin/winter.js prompt "add a double jump to the player"
node bin/winter.js apply chatgpt-reply.md --project ~/my-game
npm test
```

## Notes and limits

- ChatGPT's web app has no public engine API. Winter does not log in to or automate ChatGPT. It writes the prompt and applies the reply you paste back.
- `apply` only writes inside the project folder. Absolute paths and `..` escapes are rejected.
- The MCP tools are read-only (`winter_project_info`, `winter_read_file`).
- Zero runtime dependencies. Requires Node 18 or newer for the CLI. The engine, test suite and Electron editor
  (`desktop-electron/` + `desktop/ui/`) target a current Node (this tree was built and tested on Node 26). The
  gameplay script sandbox (`desktop-electron/backend/script-sandbox.cjs`) runs scripts in a sealed vm realm (no network
  API, no host objects) inside a Node-permission-model child process. OS-level network denial needs the runtime's `Net`
  permission resource, which only recent Node has (verified on Node 26; absent in Node 22 LTS, Node 24 and Electron 33's
  Node 20.18), so those runtimes report `runtimeInfo().networkIsolated: false` — probed at run time, never from a version
  number. `runScript({ requireNetworkIsolation: true })` fails closed when the runtime cannot deny sockets.
- Status of roadmap items 37-116 (done / partial / not done / not verified) and test evidence:
  [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md).


## Upgrade pass: bundled runtimes

- **ozz-animation** (default skeletal animation): `scripts/build-ozz.sh` builds `assets/wasm/ozz.wasm` and `tools/bin/gltf2ozz`. Convert a glTF rig with `tools/bin/gltf2ozz --file=character.gltf`, then load the `.ozz` files with `OzzRuntime` from `src/game/ozz`.
- **Effekseer** (default effects): `chooseEffectBackend` in `src/game/effects` uses Effekseer when the official web runtime is supplied, otherwise CPU particles with a reported reason.
- **DSM** TypeScript modules: `src/game/dsm` (scatter, dialogic, skills, MapAnything client).

Requirements for the build script: Node 18+ and Python 3 with `pip install ziglang`. Set `OZZ_SRC` to point at a different ozz-animation checkout.
