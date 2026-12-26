# Milestone 1 report — baseline verification and Phase 3 character physics

Environment: Linux x86_64, 1 CPU, 3 GB RAM, Node 22.24.0, headless Chromium (chrome-headless-shell 1243).
Not available: Windows, Rust/cargo, desktop app, installer. Marked BLOCKED, not PASS.

## Results (current code)
| Check | Result |
|---|---|
| `npm run build:winter` | PASS, 0 errors |
| Full monorepo `tsc -p tsconfig.build.json` | BLOCKED (out of memory on 3 GB) |
| `npm test` (Node) | 359 tests: 357 pass, 0 fail, 2 skipped (live AI servers) |
| Browser tests (17 files) | 24 tests: 24 pass, 0 fail, 0 skipped |
| Phase 3 Node tests (new file) | 17 tests: 17 pass |
| Desktop / Rust / Windows installer | BLOCKED |

Baseline before changes: Node 344 (342 pass, 2 skipped); browser 22 (22 pass).

## Ownership
- Authoritative controller: Jolt `CharacterVirtual` in `src/physics/world3d.ts`, used by `src/game/runtime/play-session.ts`.
- `src/game/runtime/character-motor.ts`: legacy pure-TypeScript capsule motor. Used only by `src/game/gameplay/character-controller.ts` and tests `runtime-systems.test.js`, `phase4-gameplay.test.js`. NOT deleted (tests depend on it). Status: legacy, not authoritative.
- `src/physics/world3d.js`: stale compiled copy, lacks these changes. Not imported by the build; left in place, flagged for cleanup.

## Phase 3 implemented
- Moving-platform carry: grounded characters move with the surface beneath them. Carry is applied for one step and removed afterwards; `getVelocity()` excludes platform speed.
- No carry while rising; a jump detaches on the first step.
- Events `characterLanded` / `characterLeftGround`, once per transition, no spurious event on first step.

## Tests
- `test/phase3-character-platform.test.js` (8, Node, real Jolt): teleport, invalid teleport, carry (1 and 2 characters), detachment, 200 create/destroy cycles with no leaked controllers, invalid inputs, ground events.
- `test/phase3-platform.browser.test.mjs` + `test/fixtures/phase3-platform/` (1, Chromium): carry within 0.025 m, mid-air drift 0 m, lands on floor after detaching, teleport, zero controllers after dispose, no page errors.

## Added in this pass
- Character-vs-body contact events (start of contact), tested in Node and Chromium.
- Opt-in dynamic-body pushing (`pushDynamicBodies`, default off so the existing "not pushed" contract still holds), tested both ways.
- New running-speed test, and a 300-cycle leak test (WASM heap within 1.5x of warm baseline, bodies and controllers back to baseline).

## Remaining limitations
- Undrained events accumulate in the world queue; the game must drain every frame (documented, tested).
- Character debug data is built (debugCharacter/debugCharacters return capsule segments). No renderer draws it yet.
- `character-motor.ts` removal blocked until its tests are rewritten against the Jolt controller.
- Phases 4 and 5 not started.
- Full monorepo TypeScript build and all Windows/desktop validation not verified.
