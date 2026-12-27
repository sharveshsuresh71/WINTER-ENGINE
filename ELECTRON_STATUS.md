# Electron app: status of the remaining items

Each line says what was run and where. "Verified" means run here, in this environment, with the
result saved under evidence/. Nothing is marked verified that was not run.

| Item | Status | What was run |
| --- | --- | --- |
| Electron application launch | VERIFIED on Linux (Xvfb). Windows NOT verified. | `scripts/smoke-launch.sh`: the real editor window loads, the command bridge answers, and the Tools panel is present. Result: `evidence/electron-launch.json`. |
| Windows installer | NOT verified here. CI job exists. | `.github/workflows/desktop-windows.yml` (not run in this environment). |
| Exported game browser test | VERIFIED in Electron's Chromium (Linux, Xvfb). Puppeteer test still pending CI. | `scripts/smoke-game.sh`: builds a real game from the engine build, exports and verifies it, serves it, and checks in Chromium that two physics bodies exist, the player lands on the floor, shadows and post-processing are active, and there are no console errors. Result: `evidence/electron-game-smoke.json`. |
| Editor UI for new features | BUILT, launch-checked. Individual controls not clicked through. | `desktop/ui/features.js` (Tools panel), plus three events in `desktop/ui/app.js`. Covers backup and restore, archives, environment, asset placement, terrain, gameplay saves, scripts, diagnostics, crash-recovery banner and snapshots. |
| Shadows, bloom and tone mapping | RENDERED in the exported player. Visual check not done (no image comparison). | The export writes validated settings into game.json. The player runs the shadow pass and the post-process pipeline. The smoke run confirms both are active in Chromium. "reinhard" renders as ACES, the only tone map the engine has. |
| Secure scripting sandbox | IMPROVED: each script runs in a separate process with Node's permission model. Network not restricted. | `test/electron-gameplay-sandbox.test.js`: 20 of 20. File access, child processes and workers are denied; memory and time limits stop a script; the realm trick is refused. |
| Mesh/texture compression | NOT STARTED in the asset pipeline. | The engine has vertex quantization (`src/game/meshoptimizer`), but nothing calls it on import or export. Texture compression needs an encoder that is not in this environment. |

## Bugs found by running for real (fixed)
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
- The sandbox does not stop network access from a script; an OS-level container would be needed for that.
- Windows is not covered by any run here.

## Dependency note
`npm install` in `desktop-electron/` was run here to get Electron. It reformatted `package.json`, moved the
Electron range to ^33.4.11, and rewrote `package-lock.json` (about 4,500 lines). Those files were restored
to the originals in this change. Review and commit the dependency update separately.
