# Electron AI tools: audit and fixes

Scope: desktop-electron/backend/ai.cjs (tool registry and execution) and the shared editor
desktop/ui/app.js (AI tool handling; copied into the Electron app by scripts/copy-ui.cjs).

## Status against the problem table

| Problem | Before | Now |
|---|---|---|
| Tool registry definitions added | 7 tools listed, several with no real handler | 23 tools, each declared once; the editor's list is checked against TOOLS by a test |
| Backend functions for four tools | create_entity, add_terrain, inspect_scene, check_missing_assets | All implemented, plus 16 more (see below) |
| Registry test checks all five new tools | No such test | test "registry: every listed tool is handled" calls every tool; test "approval" checks every approval-required tool |
| Successful AI result handling for new return shapes | Bug: Electron returned flat objects; the editor read result.result and threw | ai_execute_tool returns { ok, tool, result, error, permission }, the same shape as the Rust build |
| AI-created scene changes synchronized with open editor | Not done | Editor reloads (winter:reload) after a file-changing tool succeeds |
| Undo/redo for AI changes | Not done | undo_ai_change reverts the last AI change; refused if the file changed since (no redo) |
| AI tool chaining and recovery | Unknown tool stalled the conversation silently; results cut at 200 characters | Unknown tool is reported to the model; results up to 8000 characters, with a "truncated" marker |
| Build and test execution tools | Not done | run_tests / run_build run the project's npm script (approval required, 120 s limit) |
| Entity deletion and transform editing | Not done | delete_entity (refused while children exist), set_transform (finite values checked) |
| Component editing | Not done | set_component for mesh, texture, body, character, audio, animation, terrain |
| Project validation | Not done | validate_scene, validate_project |
| Diagnostics tool | Not done | get_diagnostics (manifest, default scene, missing assets, undo depth, failed calls) |

## Defects fixed along the way

- Writes were not atomic and not validated. Scene edits now go through project.saveScene, which
  validates the whole scene and writes via a temp file, so an invalid edit leaves the file unchanged.
- The approval check was repeated per tool. It is now one check in runTool.
- Fake success: run_build / run_tests did not exist. They now run npm and report the real exit code.

## Limits (not verified here)

- run_tests / run_build block the Electron main process for up to 120 s (spawnSync).
  Moving them to an async runner is the next step.
- Reload after an AI edit asks to discard unsaved editor changes first, as the Tools panel does.
  If the user declines, the editor stays stale until reopened.
- Undo covers AI changes only. It does not appear in the editor's own undo history.
- No redo.
- Not verified in the packaged Electron app, only in Node tests.
- test/ai-tool-registry.test.js tests a copy of the permission table, not the real code, and
  phase345 / phase5 / ai-tool-registry need a `dist/` build (npm run build:winter). Those suites
  were not run here.
