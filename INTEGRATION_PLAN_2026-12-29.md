# Integration plan — missing systems and partial features

**Date:** 2026-12-29 · **Base commit:** `5502461` (branch `browser-fix`, clean tree at start)
**Method:** every row below was verified by reading the code and grepping for callers, not taken from
the status reports. Status vocabulary: **MISSING** = no implementation; **PARTIAL** = implemented at
library level but not wired into the real editor/gameplay/export workflow; **DONE** = wired and tested.

Baseline before any change: `npm test` → 852 tests, 839 pass, **0 fail**, 13 skip (Node 22.24.0, the
CI runtime). Browser suite → 67/67, 0 skip (116.6 s).

**Current:** `npm test` → **907 tests, 894 pass, 0 fail, 13 skip**; browser suite **67/67, 0 fail, 0 skip**.

> Reconciling the two test totals the audit flagged: CI reports 905 total / **902 pass** / **3 skip**,
> this machine reports 905 total / **892 pass** / **13 skip**. The difference is the 10 symlink-escape
> security tests, which are skipped locally (no Developer Mode) and run and pass on CI: 892 + 10 = 902,
> 13 − 10 = 3. Same suite, same commit — environment-gated skips, not a counting error.

---

## Commit `2c1701c` follow-up — inspector now writes through the validated command path

**Proven defect.** `desktop/ui/app.js` let the user pick a skeleton without a clip and wrote
`{ skeleton, clip: "" }`, and clearing a dropdown wrote `skeleton: null`. `project.cjs`
`validateAnimation` requires **both** to be non-empty `assets/*.ozz` strings, so the editor could
produce a project that **could not be saved**. Reproduced through the real backend:
`project.saveScene` throws `ProjectError: empty or NUL path` from `safeRelative` ← `validateAnimation`
← `validateScene`. Regression tests added for both shapes.

**Fix.**
- `app.js` now imports `scene-commands.js` and routes inspector edits through it via a new
  `commitEdit(label, result)` helper. A refused command leaves the scene untouched, restores the
  inspector and logs why — instead of mutating the live entity first and discovering the problem never.
- The animation dropdowns now require **both** a skeleton and a clip; a half-picked animation is
  refused with a message and the controls snap back. Clearing both removes the component rather than
  writing `null` into a validated field.
- Clearing the mesh removes the field, and removes the animation with it (the backend requires a mesh
  on an animated entity) instead of leaving a dangling reference.
- `setMesh` was tightened to require an `assets/` prefix, which the backend does **not** require —
  relaxed to mirror `safeRelative` exactly, so the command layer cannot refuse a mesh the backend accepts.

**Still direct (but producing backend-valid values):** the asset-drop handler, constraint authoring
(validated by `constraints.js`), body/character fields (guarded by `positive()`/`nonNegative()`),
entity name (validated 1–128), audio and enemy components (not validated by the backend). Converting
these is worth doing for consistency, but they are not currently able to produce an unsavable scene.

**Verification gap, stated plainly:** `app.js` is a browser module with no unit-test coverage, so the
inspector routing is verified by syntax check, the browser suite (67/67) and the command-layer tests —
not by a test that drives the real inspector in a browser. That is the next test worth writing.

---

## Status

### Fixed and verified

| Item | What changed |
|---|---|
| **Root cause of the write path (D1, D2, D3)** | `scene-commands.js` and `src/ai/scene-tools.ts` wrote a `components` map that **nothing in the engine or the backend reads**. The project scene stores components as **top-level entity fields** (`mesh`, `texture`, `material`, `body`, `character`, `terrain`, `animation`), validated by `project.cjs`. Both write paths now target that schema, mirror its validation rules, and refuse unknown fields instead of writing them. `SceneEntity` in `registry.ts` gained the real fields. |
| **D2** `setAnimation` | Now takes `{skeleton, clip}`, both `assets/*.ozz`, and requires a mesh on the entity — exactly what `project.cjs validateAnimation` enforces. Added `setMaterial`, `setTerrain`, `setCharacter` tools. |
| **D3** AI animation namespace | `entity_set_animation` writes `e.animation`; component names are accepted in any case (`"Material"` → `material`). |
| **D13** AI edits invisible | `aiHandleToolCall` now dispatches `winter:reload` after a successful write, so AI edits reach the viewport and inspector. |
| **D6** export can't update | `refreshExport` diffs `export-manifest.json` and copies only changed files, then re-verifies. |
| **D7** re-import refused | Content-hash change detection (`asset_scan`), safe re-import (validate → temp file → rename), and propagation to every referencing scene (`asset_reimport`, `export_refresh`). |
| **D4** `recast.wasm` | (pending — see wave 1 note) |
| **Planner produced scenes the backend refused** | `planGame` emitted bodies with no `halfExtents`/`radius`, which `project.cjs` rejects at save. It now emits complete bodies, and the player controller uses `entity_set_character`. The `Light` component step was removed: lighting is a scene-level setting (`environment.light`), not an entity field, so that step could only ever produce an entity the engine ignores. |
| **Two orphan files were unverified and unreachable** | `src/game/world/chunk-stream.ts` (terrain chunk streaming) and `src/game/runtime/script-sandbox-protocol.ts` (Worker sandbox message protocol) were left by interrupted agents: they compiled, had **no tests**, and were imported by nothing. Both are now covered — `test/world-chunk-stream.test.js` (14 tests) and `test/script-sandbox-protocol.test.js` (20 tests) — and both are exported from barrels (`src/game/world/index.ts`, created; `src/game/runtime/index.ts`, extended) so they are reachable rather than dead code. |

### Mutation-tested

The chunk-stream tests were verified to fail when the implementation is broken: collapsing the
hysteresis band (`u2 = r2`) fails 3 tests. Removing the budget-eviction loop changes **nothing**,
which is itself a finding — the load loop already caps the resident set at `maxResident`
(`if (!w.under && this.keys.size >= this.maxResident) break`), so the eviction loop is defensive
rather than load-bearing. The budget tests assert the observable contract (the resident count never
exceeds the budget), which holds either way.

New tests: `test/asset-reimport.test.js` (8), `test/editor-scene-commands.test.js` (18, including
pushing real command output through the real backend save/load), plus updated AI tests.

### Not yet done

Terrain streaming, world memory manager, origin rebasing, HLOD, GPU particle simulation, browser
Worker sandbox, runtime debugger, breakpoints, variable inspection, animation authoring UI,
state-machine scene commands, full voxel Recast **workflow**, crowd navigation, AI live viewport
control (beyond the reload fix), full AI client unification (D14/D15/D18), and every wave-2 item
below. Two partial files were left by interrupted agents and are unverified:
`src/game/world/chunk-stream.ts` (terrain chunk streaming — complete and compiling, **no tests**)
and `src/game/runtime/script-sandbox-protocol.ts` (Worker sandbox protocol).

---

## Confirmed defects found while inventorying (not gaps — bugs)

| # | Defect | Evidence |
|---|---|---|
| D1 | `scene-commands.js` is **not** the editor's write path. It is imported only by `test/editor-scene-commands.test.js`. The editor imports `CommandHistory` from `engine/game/runtime/editor.js` and the inspector mutates `e.animation` directly, bypassing all validation and undo. | `desktop/ui/app.js:17`, `app.js:1365-1377`; `desktop/ui/scene-commands.js` |
| D2 | `setAnimation` writes `{clip, loop}` with **no `skeleton`**, but the backend requires both — so the command cannot produce a component the backend accepts. | `scene-commands.js:88` vs `desktop-electron/backend/project.cjs:165-170` |
| D3 | AI tool `entity_set_animation` writes to `components.Animation`; the editor and runtime read top-level `e.animation`. The AI's animation edits land in a namespace nothing reads. | `src/ai/scene-tools.ts:122-135` vs `app.js:1365`, `project.cjs:160` |
| D4 | `recast.wasm` is never copied into the editor bundle — only `ozz.wasm` is — so the editor cannot load the native navigation runtime at all. `scripts/build-recast.sh` claims otherwise. | `scripts/build-desktop-ui.mjs:36-44` |
| D5 | Terrain entities get **no collider** in Play: `play-session.ts:124` filters `e.body \|\| e.character`, and a terrain has a `terrain` component. Characters fall through terrain. Same bug in the exported player. | `src/game/runtime/play-session.ts:124`; `desktop-electron/player/player.js:106-118` |
| D6 | `export-game.cjs` throws *"the export folder is not empty"*, so an existing export can never be updated in place — changed assets cannot reach an already-exported game. | `desktop-electron/backend/export-game.cjs:256` |
| D7 | Asset re-import is explicitly refused: `importAsset` throws *"an asset named X already exists"*. | `desktop-electron/backend/project.cjs:443-445` |
| D8 | `entity.material` is never read by any renderer, so `scene_set_material` has **zero visual effect**. | `environment.cjs:63-85`; no reader in `app.js` or `player.js` |
| D9 | `src/game/runtime/character-motor.ts` has **zero importers, including tests** — dead code still described as authoritative by three docs. | grep `CharacterMotor` → docs + one test comment |
| D10 | `src/game/netfox/index.ts` is 8 lines with **no importers and no tests** anywhere. | grep `netfox` → defining file only |
| D11 | `UiCanvasRuntime` has **no consumers** (definition + one report telling future work to wire it). | `src/ui/runtime.ts:5` |
| D12 | `tonemap: "reinhard"` silently renders as ACES in the exported player. | `desktop-electron/player/player.js:212` |
| D13 | After a successful AI tool call the editor never refreshes: `aiHandleToolCall` invokes `ai_execute_tool` and appends to history but never dispatches `winter:reload`. That event is fired only from `features.js:25` and `assets-browser.js:172` — so AI edits do not appear in the viewport. | `desktop/ui/app.js:1722` |
| D14 | **Five separate AI tool tables, none of which import `src/ai/registry.ts`**: `src/mcp.js`, `src/cli/mcp.ts:16-136`, `desktop-electron/mcp/server.cjs:38`, `desktop-electron/backend/ai.cjs:136` (24 tools, the editor's actual path), `src/cli/ai/tools.ts` + `src/cli/local-ai.js:55`. Each has its own approval/scope checks. | `AI_COMPLETION_STATUS.md:26` — "NOT IMPLEMENTED. Three schemas exist." |
| D15 | The registry's durable audit journal is never used: `src/ai/journal.ts:28 Journal` is constructed **only** by `test/ai-journal.test.js:8`. No client passes an `AuditSink`. | `src/ai/registry.ts:528-529` |
| D16 | Eight backend commands are implemented and tested but have **no UI caller at all**: `diagnostics_recent`, `diagnostics_timing`, `terrain_edit`, `terrain_build`, `scene_set_material`, `project_rename`, `asset_details`, `gameplay_save_write`. | scan of `desktop/ui/*.js` → zero hits |
| D17 | `compile()` in `script-runtime.ts:176` does no line mapping — source is string-concatenated, so stack lines do not map back to user source. This is the prerequisite for breakpoints and variable inspection. | `src/game/runtime/script-runtime.ts:176` |
| D18 | `src/ai/scene-tools.ts:41 runtimeInspect` is read-only and needs a `LiveRuntime`, but nothing ever sets one (`setLiveRuntime` has no production caller), so `runtime_inspect` always answers "no live game". | `src/ai/registry.ts:63,301,322` |
| D19 | `desktop/ui/app.js:17` imports from `./engine/game/runtime/editor.js`, which is a **gitignored build artefact**. The editor cannot run until `npm run desktop:ui` has been executed. | `scripts/build-desktop-ui.mjs:24` |

**Note on D14/D15:** `AI_COMPLETION_STATUS.md` already concedes this — "One registry … **No client
uses it**". The registry, approvals, rollback and audit machinery exist and are tested; the gap is
that no production client routes through it.

---

## Editor viewport vs exported player (a whole class of "partial" features)

The editor viewport calls only `beginFrame` / `drawMesh` / `endFrame` (`app.js:337,352,361`).

| Capability | Exported player | Editor viewport |
|---|---|---|
| Shadows | yes (`player.js:300-313`) | **no** |
| Post-process (bloom/SSAO/tonemap) | yes (`player.js:210-217`) | **no** |
| Terrain render | yes (`player.js:236-240`) | **no** — skipped (`app.js:341-344`) |
| Quality preset | yes (`player.js:185-203`) | **no** |
| GPU capability report | partial ad-hoc probe | **none** |
| Instancing / LOD | no | **no** |
| Particles | no | **no** |
| Skinning (`boneMatrices`) | **no** (`player.js:327-331`) | yes (`app.js:348-357`) |
| Ozz animation runtime | **never started** | yes (`app.js:456-486`) |

So the two surfaces are each missing what the other has. Closing this gap resolves a large share of
the "partially integrated" rendering/animation rows at once.

---

## Wave 1 — genuinely missing systems (in progress, 5 parallel agents)

| System | Owner files | Status |
|---|---|---|
| GPU particle simulation | `src/render/gpu-particles.ts` | running |
| Asset reimport + full change propagation | `backend/{project,asset-workflow,export-game,commands}.cjs` | running |
| Voxel Recast **workflow** + advanced crowd nav | `src/game/recast-navigation/**`, `scripts/build-desktop-ui.mjs` | running |
| Browser Worker sandbox | `src/game/runtime/script-runtime.ts` + new | running |
| Terrain streaming + world memory manager + origin rebasing + HLOD + terrain collider | `src/game/world/**`, `src/game/terrain3d/**`, `runtime/{lod,play-session}.ts` | running |

Verified genuinely greenfield (zero code, confirmed by grep): terrain streaming, world memory
manager, origin rebasing, HLOD, GPU particle simulation, browser Worker sandbox.

**Already exists and only needs workflow** (do not rebuild): voxel Recast bake
(`native.ts:124 buildNavMesh`, `scene-bake.ts:52 bakeNavigationFromScene`) — missing callers, editor
command, persistence, export inclusion and visualisation.

---

## Wave 2 — planned, sequenced by file ownership

`desktop/ui/app.js` is the bottleneck: ten different items need it. They must run **sequentially**.

| # | Workstream | Files | Notes |
|---|---|---|---|
| W2-1 | **Single write path + AI unification** (fixes D1, D2, D3) | `scene-commands.js`, `src/ai/scene-tools.ts`, `app.js` | Route the editor's inspector edits through `scene-commands.js` so user and AI edits share one validated, undoable path. This is the core of "one fully integrated write path". |
| W2-2 | **Editor viewport parity** (fixes D5 export side, D8) | `app.js`, `player.js`, `index.html` | Shadows, post, terrain render + collider, `entity.material`, quality preset, capability report. |
| W2-3 | **Animation: state machine → Play, authoring UI, scene commands** | `app.js`, `index.html`, `editors.js`, `scene-commands.js`, `project.cjs` | Machine outputs `Pose[]`; feed parameters from `session.grounded`/move axes already computed at `app.js:654-662`. Editor currently runs one free-running clip. |
| W2-4 | **Runtime debugger: breakpoints, stepping, variable inspection** | new `src/game/runtime/debugger.ts`, `app.js`, backend | Surfaced through `ScriptDiagnostic`; add a log panel consuming `diagnostics_recent` (which has no UI consumer today). |
| W2-5 | **AI live viewport control bridge** | `app.js`, backend `commands.cjs` | Direct AI-driven editor operations through the command bridge. |

### Independent of `app.js` — can run in parallel with the above

| Workstream | Files |
|---|---|
| Meshoptimizer wiring (0 importers, 0 tests today) | `src/render/gltf.ts` or import path |
| KTX2 decode + `KHR_texture_basisu` (import works, renderer cannot display) | `src/render/**` |
| glTF-Transform import step | `scripts/**`, import path |
| Netfox transport + tests (D10 — 8 lines, untested) | `src/game/netfox/**` |
| IK post-pass onto live skinned poses | `src/game/runtime/ik.ts` + consumer |
| Retargeting at import/playback | `src/game/ozz/retarget.ts` + `scripts/build-character-assets.mjs` |
| LOD authoring field + editor switching | `project.cjs`, `index.html`, `app.js` (needs sequencing) |
| Audio real-device browser test | `test/**` only |
| Whole-app memory soak test | `test/**` only |
| Dead code: adopt or delete `character-motor.ts` (D9), fix stale docs | `src/game/runtime/character-motor.ts` |

---

## Verification rules for every workstream

1. Node 22.24.0 first on `PATH` (the CI runtime).
2. Every build/test goes through `node scripts/with-lock.mjs …` — concurrent `tsc` into one `dist/`
   tears the output and produces failures that are not in the code.
3. No `npm run desktop:ui` from an agent (regenerated centrally at the end).
4. No edits to `.github/`, no commits.
5. New unit tests are auto-discovered by `scripts/run-engine-tests.mjs`.
6. Browser tests must finish **under 60 s** — CI passes `--test-timeout=120000`, which overrides each
   test's own declared timeout, and the whole job has a 15-minute budget.
7. Every workstream must prove at least one new test **fails** without its implementation.
8. Final gate: `npm test` green against the baseline (852 / 839 pass / 0 fail / 13 skip).
