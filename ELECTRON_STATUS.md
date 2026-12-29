# Electron app: status of the remaining items

Each line says what was run and where. "Verified" means run here, in this environment, with the
result saved under evidence/. Nothing is marked verified that was not run.

| Item | Status | What was run |
| --- | --- | --- |
| Electron application launch | VERIFIED on Linux (Xvfb). Windows NOT verified. | `scripts/smoke-launch.sh`: the real editor window loads, the command bridge answers, and the Tools panel is present. Result: `evidence/electron-launch.json`. |
| Windows installer | NOT verified here. CI job exists. | `.github/workflows/desktop-windows.yml` (not run in this environment). |
| Exported game browser test | VERIFIED in Electron's Chromium (Linux, Xvfb). Puppeteer test VERIFIED on Linux with the bundled Chromium: `test/game-export.browser.test.mjs`, 5 of 5. Windows CI not run here. | `scripts/smoke-game.sh`: builds a real game from the engine build, exports and verifies it, serves it, and checks in Chromium that two physics bodies exist, the player lands on the floor, shadows and post-processing are active, and there are no console errors. Result: `evidence/electron-game-smoke.json`. |
| Editor UI for new features | BUILT, launch-checked. Individual controls not clicked through. | `desktop/ui/features.js` (Tools panel), plus three events in `desktop/ui/app.js`. Covers backup and restore, archives, environment, asset placement, terrain, gameplay saves, scripts, diagnostics, crash-recovery banner and snapshots. |
| Shadows, bloom and tone mapping | RENDERED in the exported player. Visual check not done (no image comparison). | The export writes validated settings into game.json. The player runs the shadow pass and the post-process pipeline. The smoke run confirms both are active in Chromium. "reinhard" renders as ACES, the only tone map the engine has. |
| Secure scripting sandbox | IMPROVED: each script runs in a separate process with Node's permission model. Network not restricted. | `test/electron-gameplay-sandbox.test.js`: 20 of 20. File access, child processes and workers are denied; memory and time limits stop a script; the realm trick is refused. |
| Static mesh compression (Draco) | BUILT and round-trip verified. `tools/asset-compress`: 5 of 5. Skinned meshes are kept uncompressed on purpose. | The compressor writes KHR_draco_mesh_compression. The engine's own loader and decoder read the result back, and the surface area, bounds and vertex positions match the source. Skinned characters (such as `ual.glb`) are skipped, because the Draco path does not carry joints or weights. |
| Texture compression | NOT STARTED. The engine loader has no texture-extension path to read compressed textures. | Nothing in `src/render/gltf.ts` reads KHR_texture_basisu, EXT_texture_webp or any compressed texture format, so an encoder would produce files the engine cannot load. |

## Hardening round (see CHANGES_ELECTRON_HARDENING.md)
| Item | Status |
| --- | --- |
| Export verification test (Windows failure) | VERIFIED on Linux, 13 of 13. Windows result pending. |
| Crash detection with PID reuse | FIXED with a heartbeat. VERIFIED by tests with real processes (SIGKILL). |
| Restore and archive failure recovery | VERIFIED on Linux, 4 tests. |
| Gameplay saves on disk | VERIFIED on Linux, 8 tests. Runtime integration NOT DONE (needs a storage decision). |
| Terrain in the exported player | NOT DONE. Exported games with terrain lack their ground. |
| Script sandbox network | NOT DONE. Needs OS-level isolation. |
| Exported game as a native executable | NOT DONE. The export is a browser folder. |
| Packaged Windows workflows, asset browser UI | NOT VERIFIED. Needs Windows and UI tooling. |

## Bugs found by running for real (fixed)
- A crashed editor could be missed when its process id was reused (fixed with a heartbeat).
- The export wrote the Jolt entry twice and built the manifest from a second disk read (fixed).
- The export's import scanner matched the word "import" inside string literals in a library (gl-matrix).
- Jolt's JavaScript loads Node modules on a branch the browser never takes; the exporter now rewrites them.
- A hidden Electron window stops requestAnimationFrame; the smoke run now shows the window and disables throttling.

## Commands
- `npm install` in `desktop-electron/`, then `bash scripts/smoke-launch.sh` (needs `xvfb-run`).
- `npx tsc -p scripts/winter.tsconfig.build.json` builds `dist/` (see PHASE reports).
- `JOLT_DIST=<path to jolt-physics dist> bash scripts/smoke-game.sh` (needs `dist/` and the Electron install).
- `node --test test/electron-*.test.js` for the Electron backend tests.

## Limits to keep in mind
- Shadows, bloom and tone mapping are checked for being on, not for how they look.
- Script sandbox network limit (updated Dec 2026, see FINAL_COMPLETION_REPORT.md): the sandbox runs gameplay scripts in
  a sealed vm realm (no network API, no host objects, code generation from strings off) inside a child process under
  Node's permission model with no network grant. Whether the permission model ALSO denies sockets depends on the
  runtime: the `Net` permission resource only exists in recent Node (verified on Node 26, where sockets fail with
  ERR_ACCESS_DENIED); Node 22 LTS, Node 24 and Electron 33's bundled Node 20.18 have no network resource. The sandbox
  probes the chosen runtime at run time and reports `runtimeInfo().networkIsolated` truthfully (never from a version
  number), so those runtimes report false. `runScript({ requireNetworkIsolation: true })` fails closed when the runtime
  cannot deny sockets.
- Windows is not covered by any run here.

## Dependency note
`npm install` in `desktop-electron/` was run here to get Electron. It reformatted `package.json`, moved the
Electron range to ^33.4.11, and rewrote `package-lock.json` (about 4,500 lines). Those files were restored
to the originals in this change. Review and commit the dependency update separately.
