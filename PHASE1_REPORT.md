# Phase 1 — Foundation report (corrected)

## Changes
1. **Symlink escape in file writes fixed in both apply modules.** `safeTarget` checked only path
   strings, so a symlink inside a project could redirect writes outside it. It now resolves the
   deepest existing ancestor with `realpath` and rejects escapes. Names starting with `..`
   (e.g. `..notes`) are allowed; empty and absolute paths are rejected.
   - `src/cli/apply.ts` (CLI, MCP, AI tools) already had this fix.
   - `src/apply.js` (used by `src/generation/index.js`) did NOT. It is now hardened too. This was the
     gap the first version of this report missed: the generation path still had the escape.
2. **Dead-code removal: NOT done. The earlier claim was wrong.** `src/apply.js` is live (the
   generation path imports it), and `src/mcp.js` is used by `test/generation.test.mjs`. Both are kept.
   The two `apply` modules now share the same containment rules and a test checks they agree.
3. **Doc corrections.** Shadow maps are wired into the renderer (`src/render/shadow.ts`,
   `DirectionalShadowMap`, used by `quality-apply.ts`), so "missing" was wrong.
4. **Tests.** `test/phase1-foundation.test.js` (12 tests). It is picked up by `npm test` because
   the runner runs every `*.test.js`. It now also runs against `src/apply.js` directly, and checks
   that both implementations agree on the same cases.

## Verification (this round)
- Compiler: TypeScript 6.0.3, installed outside the repo because the repo has no `node_modules`.
  `tsc -p scripts/winter.tsconfig.build.json` emits `dist/`. It reports one environment error
  (TS2688: `@types/node` not found from the repo's `typeRoots`); no code errors.
- `test/phase1-foundation.test.js`: 12 of 12 pass.
- `test/generation.test.mjs`: 4 of 4 pass.
- `test/winter.test.js`: 14 of 14 pass.
- Old `src/apply.js` from the upload was checked directly: a symlink escape was allowed and
  `..notes` was rejected. Both bugs are confirmed fixed.
- NOT run: the full `npm test` (needs `npm ci`, which was not possible here), and the browser and
  render tests (need headless Chromium).

## Still open
- Resource lifecycle audit (GPU dispose paths across renderer, model, ocean): NEEDS_VERIFICATION.
  Not claimed fixed.
- Architecture conflicts: the Three.js-based libraries are not yet integrated, so no conflict was
  resolved in code. Decisions are in LIBRARY_INTEGRATION_MATRIX.md.
- Package compatibility: `npm install` regenerated package-lock.json. Review that diff before
  committing.
- humanoit: license file not identified.
