# WINTER Engine: cumulative changes and status (run 6, items 79-167)

Apply by copying folders over the repo, overwriting same-named files. Cumulative across all rounds.

## Verified in the sandbox (Node, no GPU)
Regression: 166 of 166 pass. `npm run build:winter`: 0 TypeScript errors.

### Done in run 6
- 81 Error reporting: script diagnostics now keep the first lines of the stack trace.
- 84/85 Profiling: memoryUsage() (Node or browser heap), slowFrames(), formatOverlay() for an in-game text overlay.
- 91 Script recovery: retry(id) clears a failed script and runs its start hook without rebuilding the runtime.
- 164 Lockfile check: npm ci --dry-run shows package-lock.json is OUT OF SYNC with package.json
  (107 added, 27 removed, 18 changed). A clean npm ci will fail until the lock is regenerated.
  Not changed here: regenerating it changes dependency versions and needs a decision.
- Tests: test/script-recovery-diagnostics.test.js (3), test/profiler-overlay.test.js (3).

## Not done
See the chat reply for the full list and reasons.
