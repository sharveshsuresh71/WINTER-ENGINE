# Tasks 1 to 11 (Electron app). Apply on top of the original upload.

Cumulative: every file changed since the original upload. Copy the folders over the repository,
overwriting same-named files. Earlier notes are carried forward.

## Task 10: gameplay state (backend)
- desktop-electron/backend/gameplay-state.cjs (new): checkpoints and respawn point; inventory
  (add, remove, refuse going negative); quests (start, advance, complete, refuse invalid steps);
  boolean flags; save slots in <project>/saves/, written atomically, validated on load, damaged or
  wrong-version files reported; slot names cannot leave the folder.
- commands: gameplay_save_write, gameplay_save_read, gameplay_save_list.
- Not done: the player does not yet respawn on a fall or write checkpoints during play.

## Task 11: scripting security (backend)
- desktop-electron/backend/script-sandbox.cjs (new): scripts run in a Node vm context with a copy
  of the gameplay state and a bounded log function. Hard time limit (default 200 ms, max 2 s);
  source limited to 20,000 characters; constructs that give a way out (require, process, Function,
  eval, constructor, __proto__, fetch, timers, child_process, Buffer and others) are refused before
  anything runs. The returned state is validated before it is kept. Scripts cannot write files.
- commands: script_run.
- LIMIT, stated plainly: Node's vm module is not a full security boundary against a hostile
  author. The checks and timeout stop ordinary abuse and infinite loops, but a determined script
  could look for another way out. Untrusted scripts need a separate process with OS-level limits;
  that is not built.

## Test results (node --test test/electron-*.test.js)
- 138 of 138 pass.

## Not verified here
- No browser run. The gameplay and script commands are tested through the command table in Node;
  no editor UI for them exists yet.
