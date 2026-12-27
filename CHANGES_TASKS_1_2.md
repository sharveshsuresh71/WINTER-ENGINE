# Tasks 1 and 2: export verification and player physics (Electron)

Changed files (all others are unchanged):
- desktop-electron/backend/export-game.cjs    export now copies the engine files the player imports
                                              (following the import graph), the Jolt build, and writes
                                              export-manifest.json with a SHA-256 per file; verifyExport()
                                              runs after every export and removes a folder that fails it.
- desktop-electron/player/player.js           runs the engine's PlaySession (physics bodies and the player
                                              character, fixed steps) and shows ground state.
- scripts/build-desktop-ui.mjs                copies node_modules/jolt-physics/dist into ui/engine/vendor/jolt.
- test/electron-export-game.test.js           fake engine updated for the new required files.
- test/electron-export-verify.test.js         new: verifier and failure-case tests.

Verified here (node 22, node --test):
- electron-export-game and electron-export-verify: 17 of 17 pass.
- all test/electron-*.test.js: 78 of 78 pass.

NOT verified here (no browser, no built engine, no node_modules in this environment):
- The exported game has not been loaded in Chromium. test/game-export.browser.test.mjs needs
  Chrome and a built engine; it was not run.
- The Jolt entry file name (jolt-physics.js inside node_modules/jolt-physics/dist) is assumed.
  The build script fails with a clear message if it is different.
- Physics behaviour (bodies land, character is grounded) has not been observed in a browser.
- Character movement and camera follow are task 3, not included.
