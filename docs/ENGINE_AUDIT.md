# Windows desktop roadmap

Status as of 2026-12-24. Each item is one of MISSING, IN_PROGRESS, IMPLEMENTED, TESTED, RUNTIME_VERIFIED or BLOCKED.

## Framework decision: Tauri (provisional)

Evidence:
- Rust 1.97.0 and Cargo are installed. The Tauri CLI 2.13.1 is available from npm.
- Tauri uses the system WebView (WebView2 on Windows), so the engine's existing TypeScript/WebGL2 code runs unchanged in the frontend.
- Electron was not chosen. It bundles Chromium and is larger, and nothing in this repo requires Node APIs in the frontend.

Blockers on this host:
- webkit2gtk-4.1, gtk+-3.0 and libsoup-3.0 are missing, so no Linux Tauri build can run here.
- The Windows target, NSIS and cargo-xwin are missing, so a Windows build cannot be produced here.

Decision status: PROVISIONAL. Confirm after a Linux Tauri dev build succeeds. If it does not, evaluate Electron and document why.

## Milestones

| Item | Status |
|---|---|
| Milestone 0 audit | IMPLEMENTED (docs updated, baseline re-run) |
| Tauri shell scaffold | MISSING |
| Project manager | MISSING |
| Editor (hierarchy, inspector, viewport, asset browser) | MISSING |
| Scene save/load and project format | MISSING |
| Asset pipeline (GLB import into viewport) | MISSING |
| Animation integration | IN_PROGRESS (character example only) |
| Physics + character in editor Play mode | MISSING |
| Input, audio, navigation, particles, terrain, scripting | MISSING as runtime features |
| Optional AI assistant | MISSING |
| Debugger/profiler panel | MISSING |
| Game export | MISSING |
| Windows PowerShell build and smoke-test scripts | MISSING |
| Windows runtime verification | BLOCKED (no Windows machine) |
