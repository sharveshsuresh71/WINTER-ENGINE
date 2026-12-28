# WINTER — v12 verification

> **Historical snapshot.** This file describes an earlier v12 tree (Tauri-era editor, 390 unit tests). It is not a
> current status. For roadmap items 37-116 and the latest Windows test evidence see
> [FINAL_COMPLETION_REPORT.md](FINAL_COMPLETION_REPORT.md).

## Environment
- Clean `npm ci` (406 packages). Build exit 0. Rust `cargo check` (desktop/src-tauri) passed earlier on Rust 1.92 (compile only).

## Results
- Node suite: 390/390 pass (before the export addition, which adds only a browser test and a script).
- Browser suite: 31/31 pass (before the export test was added).
- Game export tests: 5/5 pass (test/game-export.browser.test.mjs).

## P0 — Complete game export: DONE for the example pipeline (scripts/export-game.mjs)
- Definition used: a standalone static folder that runs from any static web server with no build step.
- Output: index.html with paths rewritten to be relative, dist/ (the compiled engine), every directory the page references (assets, import-mapped packages such as jolt-physics), and GAME_MANIFEST.json with SHA-256 and size for every file.
- Verified: export succeeds; every file matches its manifest checksum; no paths climb out of the folder; the exported UAL game runs in Chromium (engine loads, character reaches the run state, no page errors); the exporter rejects unknown examples with exit code 2.
- Limits: exports one example page at a time. It does not bundle or minify, does not package a desktop installer, and does not yet pick the asset set automatically from a scene.

## P0 — AI-to-engine integration: NOT STARTED
- No specification exists in the repo for what "engine tools" the AI must drive or what "reliably create a complete game" means. This needs a definition before implementation.

## Earlier P0 items: audio hardening DONE (v11); bounded physics event queue DONE (v11).

## Still open
- P1: asset import pipeline; animation retargeting and gameplay animation state machine; gameplay scripting lifecycle and sandbox; terrain editor integration; NPC/navigation, effects and advanced physics; Windows launch and workflow verification.
- P2: debugging, profiling and visual-quality pipeline.
- Phase 4: 0.931 m displacement definition unknown.
