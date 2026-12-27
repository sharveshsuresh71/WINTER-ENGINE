# Remaining Electron items: this round

Cumulative against the original upload. Copy the folders over the repository, overwriting same-named files.
Read ELECTRON_STATUS.md first: it says what was run and what was not.

Run here (Linux, Xvfb, Electron 33 from npm):
- Launch: scripts/smoke-launch.sh -> window loads, bridge answers, Tools panel present (evidence/electron-launch.json)
- Exported game in Chromium: scripts/smoke-game.sh -> physics bodies, player lands, shadows and post-process on, no console errors (evidence/electron-game-smoke.json)
- Electron backend tests: node --test test/electron-*.test.js -> 154 of 154
- Phase 1, Phase 2/3 suites: all pass (see PHASE2_3_GAPS_REPORT.md)

Not run here: Windows launch and installer (CI), the Puppeteer export test (CI), mesh and texture compression (not started).
The dependency update for desktop-electron is NOT included; it was reverted to the original files.
