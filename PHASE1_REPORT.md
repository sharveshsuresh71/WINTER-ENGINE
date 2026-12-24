# Phase 1 — Foundation report

## Changes
1. **Security: symlink escape in file writes fixed.** `safeTarget` (src/cli/apply.ts) only checked path strings, so a symlink inside a project could redirect writes outside it. It now resolves the deepest existing ancestor with `realpath` and rejects escapes. Also fixed: names starting with `..` (e.g. `..notes`) were wrongly rejected; empty paths are rejected.
2. **Dead duplicate code removed.** `src/apply.js` and `src/mcp.js` were an unbuilt, unreferenced copy of the apply/mcp modules (the old, unhardened version). The compiled source is `src/cli/`.
3. **Doc corrections.** Shadow maps are wired into the renderer (DirectionalShadowMap, 3x3 PCF), so "missing" was wrong. License table now shows verified licenses.
4. **Tests.** New `test/phase1-foundation.test.js` (5 tests) registered in `npm test`.

## Verification
- `npm run build`: pass.
- `npm test`: 186 pass, 0 fail, 0 skipped (181 baseline + 5 new).
- Browser/render tests: not run (need headless Chromium). Not claimed.

## Not done in Phase 1 (carried forward)
- Resource lifecycle audit (GPU dispose paths across renderer, model, ocean): NEEDS_VERIFICATION. Not claimed fixed.
- Architecture conflicts: the Three.js-based libraries are not yet integrated, so no conflict was resolved in code. Decisions are in LIBRARY_INTEGRATION_MATRIX.md.
- Package compatibility: `npm install` regenerated package-lock.json. Review that diff before committing.
- humanoit: license file not identified.
