# Changes: Electron export, recovery and gameplay hardening

Status key: VERIFIED means a test in this repo runs it on Linux. NOT VERIFIED means it has not run
on Windows or through the editor UI. NOT DONE means the work is still open.

## Priority: test/electron-export-verify.test.js (was failing on Windows)

Status: VERIFIED on Linux, 13 of 13. Windows result not yet confirmed.

Investigated: the path handling, the CRLF checkout (simulated by converting the sources to CRLF,
which passes), and the writes. The cause could not be reproduced here. Found and fixed:

- The exporter wrote some files, then read them back from disk to build the manifest. The Jolt
  entry was written twice. Now each file is written once, from its bytes in memory, and the manifest
  is built from those same bytes (desktop-electron/backend/export-game.cjs, makeWriter).
- A checksum mismatch now says which hash differs and how big the file is, so the next Windows run
  shows the cause instead of a bare failure.
- New test: manifest paths use only forward slashes.

If the Windows test still fails, the message now includes both hashes and the byte count. Send it.

## 1. Export pipeline and the export claim

Status: Windows export NOT VERIFIED. The export is a browser-playable folder, not a native
executable. That is what the code produces, and the docs now say so. A standalone Windows game
needs a packaging step that does not exist yet.

## 2. Backup, restore, archive and recovery

Status: failure recovery VERIFIED on Linux. UI interaction NOT VERIFIED.

- Crash detection had a real gap. A crashed editor's process id can be reused by another program
  (most often on Windows), which made the lock look live, so the crash was missed. Fixed with a
  heartbeat: the editor refreshes the lock every 10 seconds, and a stale heartbeat counts as a crash
  even when the process id is alive (desktop-electron/backend/recovery.cjs, touchSession; the UI
  timer is in desktop/ui/features.js; command session_touch in commands.cjs).
- test/electron-crash-reopen.test.js: 6 tests, including a real child process killed with SIGKILL
  that leaves unsaved work, which the next open offers back and restores.
- test/electron-restore-failures.test.js: 4 tests. A restore or archive open that fails leaves no
  target and no staging folder behind; a corrupt backup is refused before any folder is created.

## 3. Gameplay state

Status: save slots VERIFIED on Linux, 8 tests (test/electron-saves.test.js). Runtime integration
NOT DONE. The exported player does not read saves, checkpoints or inventory. A browser build has no
file system, so saves need a storage decision (browser storage or a file the player downloads) before
this can be built. That decision is yours.

## 4. Terrain

Status: NOT DONE for runtime. Terrain is validated in scenes, and the editor has tests, but the
exported player does not build or draw terrain. An exported game with terrain is missing its ground.
This needs the terrain builder included in the browser build and a renderer path for it.

## 5. Asset workflow

Status: listing and placement VERIFIED by existing tests. The asset browser UI is NOT VERIFIED.

## 6. Script sandbox

> **Update (Dec 2026).** The paragraph below is partly out of date. Scripts now run in a sealed vm realm (no host
> objects or functions, no network API, code generation from strings off) inside a child process under Node's permission
> model with no network grant. Whether the permission model also denies sockets depends on the runtime: the `Net`
> permission resource only exists in recent Node (verified on Node 26, where sockets fail with `ERR_ACCESS_DENIED`);
> Node 22 LTS, Node 24 and Electron 33's bundled Node 20.18 have no network resource, so when only those are available
> `runtimeInfo().networkIsolated` reports false (probed at run time, never inferred from the version number). The
> paragraph's original claim that Node 22's permission model has no network switch is correct. See
> `FINAL_COMPLETION_REPORT.md` and `test/electron-gameplay-sandbox.test.js`.

Status: separate process, time and memory limits VERIFIED (20 tests). Network access NOT restricted,
and this cannot be fixed inside Node. Node 22's permission model covers files, child processes,
workers and addons, but has no network switch, and an in-process block can be bypassed by the script.
A real fix needs OS-level isolation (for example, a Windows Firewall rule or a Linux network
namespace for the sandbox process). Left open.

## 7. Project and packaged Windows workflows

Status: NOT VERIFIED. Needs a Windows machine with the packaged app.

## Files changed in this round

- desktop-electron/backend/export-game.cjs (single-write export, clearer checksum messages)
- desktop-electron/backend/recovery.cjs (heartbeat, touchSession, stale-session detection)
- desktop-electron/backend/commands.cjs (session_touch command)
- desktop/ui/features.js (heartbeat timer, cleared on page hide)
- test/electron-export-verify.test.js (3 tests added)
- test/electron-crash-reopen.test.js (new, 6 tests)
- test/electron-restore-failures.test.js (new, 4 tests)
- test/electron-saves.test.js (new, 8 tests)
- ELECTRON_STATUS.md, CHANGES_ELECTRON_HARDENING.md (this file)
