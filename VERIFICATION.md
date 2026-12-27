# WINTER Phase 3 + Phase 4 — v9 verification (Phase 4 NOT complete: 0.931 m unresolved; Rust blocked)

## Environment
- Clean `npm ci` (406 packages). `npm run build:winter` exit 0.

## Results
- Node suite: 380 tests, 380 pass, 0 fail, 0 skipped.
- Browser suite (Chromium, software WebGL): 25/25 pass with the animated-ancestor change.

## Done
- Body limit (Phase 3): 9 boundary tests.
- Bind-pose palette: identity for all 53 UAL joints (real asset).
- Hierarchy: multi-root same chain; mixed-depth rejected; joint-to-joint parents; matrix joints rejected; parent-after-child rejected by the palette builder; no-animation skin.
- Animated ancestors (NEW): an animated node above the skeleton root is accepted. Skeleton.rootChain holds the ancestors (top to nearest). Tracks on them carry ancestor: true, and sampleClip/poseMatrices/buildSkinPalette compose them into every joint's world. Verified on a synthetic glTF: palette follows the ancestor over time, and static ancestors produce no tracks.
- Resource cleanup: 4 tests.

## Not done
- 0.931 m displacement: not reproduced. Net hips displacement is 0.000 m in all locomotion clips. Definition unknown.
- Rust: blocked by environment. cargo 1.85 needs rustc >= 1.92 for the Tauri dependency tree; rustup host unreachable. Not checked.
- Phase 5: not started.
