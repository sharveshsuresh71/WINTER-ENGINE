# Decisions applied

| Decision | Applied | Status |
|---|---|---|
| Project identity WINTER-ENGINE | package.json name is now `winter-engine` (npm requires lowercase); lockfile root name updated to match. | DONE |
| Repository URL | package.json repository = https://github.com/sharveshsuresh71/WINTER-ENGINE | DONE |
| Dependency lockfile: preserve | Restored the upload's lockfile. Only the root name field changed (metadata, not a dependency). 655 entries, 0 dependency entries changed. | DONE |
| Tauri: keep, stop developing | desktop/README.md now carries a "frozen" notice. No code deleted. | DONE |
| Electron official | Already the target. No migration done. | NOTED |
| Remote ChatGPT read-only | Already enforced by desktop-electron/mcp/http.cjs. Not changed. | NOTED |
| Scene model: Electron state.scene canonical | Decision recorded. Editor bridge not yet wired into desktop/ui/app.js. | PARTIAL |
| AI registry sole authority | Decision recorded. Old tool lists (MCP, Electron backend, CLI) not yet migrated. | PARTIAL |
| Script sandbox: Electron isolated child process | Existing child-process sandbox (desktop-electron/backend/script-sandbox.cjs) is in the test suite and passes. Network access is not restricted. | PARTIAL |
| Script sandbox: Web Worker for browser | NOT IMPLEMENTED. Needs a real browser to test. | NOT DONE |

## Correction to an earlier report
I previously said a clean `npm ci` would fail with the original lockfile. That was wrong. `npm ci --dry-run` reports drift between the lockfile and the tree npm would build, but it does not error. The original lockfile was kept.

## Verification
- `npm run build:winter`: 0 TypeScript errors.
- `node scripts/run-engine-tests.mjs`: 755 tests, 753 pass, 0 fail, 2 skipped, exit 0.
