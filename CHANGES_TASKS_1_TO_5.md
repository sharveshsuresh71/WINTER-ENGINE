# Tasks 1 to 5 (Electron app). Apply on top of the original upload.

This zip is cumulative: it contains every file changed since the original upload, including
the tasks 1 and 2 files. Copy the folders over the repository (overwriting same-named files).

## Task 1: export verification
- desktop-electron/backend/export-game.cjs: export copies the engine files the player imports
  (import graph), the Jolt build, writes export-manifest.json (SHA-256 per file), and runs
  verifyExport() before returning. A folder that fails verification is removed.

## Task 2: player physics
- desktop-electron/player/player.js: runs the engine PlaySession (bodies and the character),
  fixed steps, ground state on screen.
- scripts/build-desktop-ui.mjs: copies node_modules/jolt-physics/dist into the engine folder.

## Task 3: character control
- desktop-electron/player/controls.js (new): WASD and arrow keys, Space jump (once per press),
  camera-relative direction, follow camera with frame-rate-independent easing.

## Task 4: gameplay runtime
- desktop-electron/player/runtime.js (new): GameRuntime connects controls and camera heading to
  PlaySession, splits frames into steps of at most 0.05 s, keeps a jump until a step runs,
  counts landings, and disposes its event listener.
- desktop-electron/backend/export-game.cjs and player.js now include controls.js and runtime.js.

## Task 5: backup and restore
- desktop-electron/backend/zip.cjs (new): stored ZIP writer and strict reader (CRC-32, no
  compressed or ZIP64 entries, no duplicate names).
- desktop-electron/backend/backup.cjs (new): createBackup (project files plus backup.json with
  SHA-256s; .env, keys, node_modules, .git, dist and backups are left out; never overwrites) and
  restoreBackup (checks checksums, rejects unsafe paths and extra files, extracts to a staging
  folder, verifies the project and its assets, then renames into place).
- desktop-electron/backend/commands.cjs: new commands project_backup and project_restore.

## Test results (node 22, node --test test/electron-*.test.js)
- 98 of 98 pass.

## Not verified here
- No browser run: the exported game has not been loaded in Chromium, so keyboard control,
  camera follow and physics are unconfirmed on screen. Needs Chrome and a built engine.
- The Jolt entry file name (jolt-physics.js in the package dist folder) is an assumption.
- Backup and restore are tested in Node against real files; the UI buttons that call them are
  not wired in the editor (only the command table).
