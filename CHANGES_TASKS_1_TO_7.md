# Tasks 1 to 7 (Electron app). Apply on top of the original upload.

Cumulative: contains every file changed since the original upload. Copy the folders over the
repository, overwriting same-named files.

Tasks 1–5: see CHANGES_TASKS_1_TO_5 from the previous round (same behaviour, carried forward here).

## Task 6: project archive
- desktop-electron/backend/archive.cjs (new): exportProjectArchive (a backup-format ZIP) and
  openProjectArchive. Opens a WINTER backup with checksums, or any plain ZIP that holds exactly one
  project at its root or inside one wrapper folder. Refuses no project, two projects, unsafe
  paths, a non-empty destination, and a project with missing assets. Extracts to a staging folder
  and renames into place only after the project validates.
- desktop-electron/backend/backup.cjs: skips .winter-recovery; exports sha256 for reuse.
- commands: project_archive_export, project_archive_open.

## Task 7: crash recovery
- desktop-electron/backend/recovery.cjs (new): snapshots of unsaved scenes in
  <project>/.winter-recovery/ (written atomically, validated); a session lock with the editor's
  process id. A lock whose process is gone means the last session ended uncleanly. checkRecovery
  returns a snapshot only if it is valid, differs from the saved scene (compared as data, so
  formatting is not a change), and was not altered on disk. Saves clear the snapshot.
- commands: session_begin, session_end, recovery_write, recovery_check, recovery_discard.
  scene_save now clears the snapshot for that scene.

## Test results (node --test test/electron-*.test.js)
- 112 of 112 pass.

## Not verified here / limits
- No browser run; the editor does not yet call session_begin or the recovery prompt. The
  backend is ready; the UI prompt needs wiring in app.js and a visual check.
- Process liveness uses the lock's process id. A reused process id could make a crash look like a
  clean exit; this is rare and is noted, not solved.
- Archives must use stored (uncompressed) entries. Archives made by tools that compress their
  files are refused with a clear message.
