# WINTER ENGINE — Phase 0 Baseline

## Repository identity
- Branch: `main`
- HEAD commit: `b3beefb` ("commit"), previous: `bad2564`, `78e2642`
- Remote refs: origin/main = origin/HEAD = b3beefb
- Other local branches: desktop-windows-ci, master (8e69f44), wip-local (85a8575)

## Source acquisition (important)
The upload arrived as two overlapping archives, not as one repository:
- `WINTER-part-01.zip`: 5,631 files. Contains package.json, tsconfig, audit reports, MANIFEST.json, and an incomplete `.git` (no HEAD, no index).
- `WINTER-part-02.zip`: 5,632 files. Contains the complete `.git` (HEAD, index, refs) and most of `vendor/`.
- Every file present in both archives is byte-identical. Each archive has about 1,385 files the other lacks.
- Result: the union of both archives is the full tree. It was merged into `/home/claude/winter`, and `git status` is clean against HEAD `b3beefb` before any repairs.

## Toolchain available in this sandbox
- Node v22.24.0, npm 10.9.9, git 2.43.0, g++ 13.3.0 (Ubuntu 24.04)
- Zig 0.17.1 (`pip install ziglang`), used as the bundled clang for the Ozz wasm build
- NOT available: cmake, clang++ (system), cargo/rustc. Native Rust and CMake builds could not be run here.
- Windows is not available. All Windows-specific claims remain NOT TESTED.

## Baseline results (before any repair)
| Check | Result |
|---|---|
| `npm run build` (tsc) | PASS, exit 0 |
| `node --test` (31 files in `npm test`) | PASS, 293 / 293, 0 skipped |
| `scripts/build-ozz.sh` (wasm + gltf2ozz) | FAIL — `soa_float.h` contains the Box header; see FAILURES.md F-01 |
| Native Recast/Detour/DetourCrowd/DetourTileCache compile | Not previously run; now PASS 26/26 (see INTEGRATION_MATRIX) |
| Recast upstream Catch2 tests | Now PASS 32/33, 1 skipped, 5000/5000 assertions |

## Empty files
- Before repair: 187 zero-byte files outside node_modules/.git.
- After Ozz restore: 85 remain. 43 are in `vendor/plugins/recast-navigation`, 30 in `vendor/plugins/phantom-camera`, 6 in `vendor/plugins/godot-ocean-waves`, 5 in `vendor/plugins/sunshine-clouds-2`, 1 in `docs/MILESTONE_2_AUDIT.md/`.

## Documentation vs implementation
- `LIBRARY_INTEGRATION_MATRIX.md` says "no code integrated yet". This is stale: Ozz is integrated through `assets/wasm/ozz.wasm`, and Recast has a TypeScript port.
- `src/plugins.js` describes Recast as "triangle navmesh baker ported ... not a voxel Recast build". This statement is accurate and is the source of truth for navigation status.
- Test count and the `npm test` list agree with the files on disk.
