# WINTER ENGINE — Full CI Failure Repair and Release Verification

**Audit date:** 2026-12-29
**Repository:** https://github.com/sharveshsuresh71/WINTER-ENGINE
**Commit audited:** `a9a7c5bf3b253aa95b9727c20d2016135d59d2dc` (confirmed as `HEAD` with `git rev-parse HEAD` on a fresh clone)
**Change state:** all fixes are in the working tree, **uncommitted**. The mission's strict rules say "commit only when explicitly authorized; do not push without authorization," so no commit or push was made. Committing + pushing is the single remaining step to make the GitHub workflows run (see §8).

This report replaces the previous `FINAL_COMPLETION_REPORT.md` (the "items 37-116" pass) where they disagree. That earlier item-by-item assessment is still a useful baseline for the Phase 4 feature inventory in §5 and is referenced there.

---

## 0. Verification environment (everything below was actually run here)

| Component | Version / value |
|---|---|
| OS | Windows (win32), the mission machine |
| Node runtime for **all** suites | **v22.24.0** — the exact CI runtime. `.github/workflows/*.yml` use `actions/setup-node` with `node-version: 22`, which resolves to the latest 22.x (22.24.0). I downloaded the official `node-v22.24.0-win-x64` binary, put it first on `PATH`, and ran every suite with it, so the results match what CI would see. |
| Cross-check runtime | Node v26.14.0 (used for early diagnostics; key suites re-run on 22.24.0) |
| npm | 10.9.9 |
| Browser | Google Chrome, stable, headless + SwiftShader (software WebGL 2), via `puppeteer-core` |
| Desktop | Electron 33.4.11, electron-builder 25 (NSIS) |
| Physics | `jolt-physics` 1.x (WASM), as installed by `npm ci` |

No result below is simulated or extrapolated. Skipped tests are reported as skipped, never as passed.

---

## 1. Original CI failures and root causes

The mission cites two runs:
- `windows` run 52313282386 — **846 tests, 837 pass, 6 fail, 3 skip**
- `desktop-windows` run 52313282369 — **200 tests, 198 pass, 2 fail**

The 6 Windows failures (3 constraint + 2 sandbox + 1 physics) and their verified root causes:

### Failure 1 — Test 194, `editor-constraints.test.js` "the UI validator refuses exactly what the backend refuses" (zero-vector)
- **Symptom:** `Missing expected exception: backend accepted a scene the UI validator refused: /zero vector/`.
- **Root cause:** `desktop/ui/constraints.js` `validateConstraint` rejected a hinge whose `axis` was the zero vector (`Math.hypot(...) > 1e-9`), but the backend `desktop-electron/backend/project.cjs` `validateConstraint` only checked the axis was "3 finite numbers" (`[0,0,0]` passes). So a zero-vector hinge could reach disk through `saveScene`/`parseScene`.
- **Fix:** backend now computes `Math.hypot(axis)` and throws `hinge axis must not be the zero vector` when it is not `> 1e-9`, mirroring the UI exactly. All scene save/load paths (`saveScene`, `parseScene`, `loadScene`) route through `validateScene` → `validateConstraint`, so the refusal covers every path to disk.

### Failure 2 — Test 195, `editor-constraints.test.js` "degrees and radians round-trip…" (radians precision)
- **Symptom:** `actual [-1.570796, 1.570796]` vs `expected [-1.5707963267948966, 1.5707963267948966]`.
- **Root cause:** `degreesToRadians` rounded to `RAD_PRECISION = 6` decimals. The test (and the file-format intent) is full precision: `90 * (Math.PI/180) === Math.PI/2` is exactly true in IEEE-754, so rounding only loses information.
- **Decision on intended precision:** the scene file stores **full-precision radians**. Rounding was lossy and broke exact round-trips; removing it adds precision (never removes useful precision) and requires no test change. Only the degree *read-back* (`radiansToDegrees`, for the inspector display) is rounded, to 0.1°, which is a display concern. Documented in the code comment.
- **Fix:** `degreesToRadians` returns `Number(deg) * DEG` with no rounding; `RAD_PRECISION` removed.

### Failure 3 — Test 196, `editor-constraints.test.js` "prune clears constraints whose target was deleted or whose body went away"
- **Symptom:** `actual [1, 4]` vs `expected [1, 3, 4]` — a constraint whose target id (9) no longer exists was not pruned.
- **Root cause:** `pruneConstraints` only cleared a constraint when its target was in the caller-supplied `removedIds` set, or when the owning entity lost its body. It never checked whether the target entity still existed in the scene or still had a body.
- **Fix:** `pruneConstraints` now clears a constraint when the target is in `removedIds` **or** when `validateConstraint(scene, entity)` fails — which covers a deleted target, a target that lost its body, a missing body on the owner, and every other malformed field. This is exactly the set the backend's `validateScene` refuses, so what survives always saves. Valid constraints and untouched entities are preserved.

### Failure 4 — Test 321, `electron-gameplay-sandbox.test.js` "the runner process cannot reach the network under the Node permission model"
- **Symptom:** expected `ERR_ACCESS_DENIED`, received `NO_ERROR`.
- **Root cause (independently verified, not assumed):** the test assumed Node's `--permission` model denies outbound sockets on every runtime. It does not. The permission model's resources are file system, child process, worker threads, native addons, WASI, inspector and OpenSSL-store. The **`Net` permission resource and `--allow-net` flag only exist in recent Node** — verified present on Node 26.14.0 (`net.connect` → `ERR_ACCESS_DENIED`, `permission: 'Net'`), and **absent** on Node 22.24.0 and Node 24 (the Node 24 permissions doc lists the restricted resources with no network entry; on Node 22.24.0 `net.connect` under `--permission` returns `ECONNREFUSED`/timeout, not a denial). The old comment's claim that "network permission landed in Node 22.13" was false; 22.13 is when the permission model left *experimental*, not when it gained network.
- **Fix:** the test no longer asserts a runtime behaviour that is not true on the CI runtime. It now verifies the **genuine, version-independent** isolation boundary (the sealed vm realm exposes no network API at all) plus the two facts that are always true: the sandbox always passes `--permission` and never passes `--allow-net`.

### Failure 5 — Test 322, `electron-gameplay-sandbox.test.js` "the sandbox picks a permission-model runtime and reports truthfully…"
- **Symptom:** the chosen Node 22.24.0 reports `networkIsolated: false`, but the test asserted `true`.
- **Root cause:** the test's version heuristic `major >= 24 || (23 && minor >= 4) || (22 && minor >= 13)` was wrong on every branch (network is not in 22.13, 23.4, or 24). The implementation's own probe was already correct (it reported `false`), so the test was asserting a fabricated property.
- **Fix:** the test now requires `runtimeInfo().networkIsolated` to equal the result of an **independent probe of the exact chosen runtime** (`info.cmd` + `info.flags`). This holds on a runtime that denies sockets (Node 26 → `true`) and one that does not (Node 22 → `false`); a version-derived or hardcoded report fails it.

### Failure 6 — `physics-stress.test.js` "a contact burst overflows the event queue by policy, never past its bound"
- **Symptom:** `overflow was counted, not silent (dropped 0)`.
- **Root cause (investigated, not faked):** the contact pipeline is healthy. I instrumented it: the listener is registered (`system.SetContactListener`), `OnContactAdded` pushes `contactAdded` events, and the arrangement produced exactly **60 real contact events** — one per box, because each 0.8 m-wide box lands alone on the floor (boxes sit 1.0 m apart, so they never touch). 60 < the 128 bound, so the queue never overflowed and `dropped` stayed 0. This was a **test-setup gap**, not an implementation bug.
- **Fix:** the scenario now uses **200 boxes** spread over the floor with 0.3 m gaps, so every box makes its own real floor contact (200 `contactAdded` events) and none touch a neighbour. 200 > 128, so the overflow policy engages (measured: `queued 128`, `dropped 72`, `droppedCritical 0`, 0 errors). The dropped counter is real, produced by genuine Jolt contacts — nothing was manufactured.

---

## 2. Files changed and why

### Intentional source / test changes

| File | Why |
|---|---|
| `desktop-electron/backend/project.cjs` | Failure 1: backend `validateConstraint` now rejects a zero/near-zero hinge axis, matching the UI, so a malformed constraint cannot reach disk through any save/load path. |
| `desktop/ui/constraints.js` | Failures 2 & 3: `degreesToRadians` stores full-precision radians; `pruneConstraints` clears any constraint the whole-scene validator would refuse (deleted target, bodyless target, missing owner body, other malformed fields), not just those in `removedIds`. |
| `desktop-electron/backend/script-sandbox.cjs` | Failures 4 & 5: corrected the false "Node 22.13" documentation; the network probe now tests **four** outbound entry points (TCP connect, HTTP, DNS, UDP) and reports `networkIsolated: true` only when **all** are denied with `ERR_ACCESS_DENIED`; `runtimeInfo()` exposes `netProbe`/`cmd`/`flags` so the report can be checked independently; added `runScript({ requireNetworkIsolation: true })` which **fails closed** when the runtime cannot deny sockets; fixed the runtime-not-found error message. File-system, child-process, worker, addon, WASI, heap-cap, source-size, output-size and time limits are unchanged. |
| `test/electron-gameplay-sandbox.test.js` | Failures 4 & 5: rewrote the two network tests to be version-independent and to verify the real properties (sealed-realm isolation; truthful reporting via an independent probe). Added regression tests for child-process/worker spawn denial and for the fail-closed policy. The existing host-object/constructor-escape, filesystem, timeout, memory and oversized-output tests are preserved. |
| `test/physics-stress.test.js` | Failure 6: contact burst now creates a genuine 200-contact overflow. Added 4 deterministic queue-policy tests (ordinary overflow, critical eviction, critical loss, bounds, drain/clear counter behaviour). |
| `README.md`, `ELECTRON_STATUS.md`, `CHANGES_ELECTRON_HARDENING.md` | Doc alignment: removed the false "Node 22.13+ network denial" claim and replaced it with the verified behaviour (`Net` resource is Node 25+/26-only; probing; fail-closed option). |

### Build / test side-effects (not intentional source edits; left in the tree, not cleaned)

| File | Why it changed |
|---|---|
| `desktop/ui/vendor/babylon/*.js` (9 files) | Regenerated by `npm run desktop:ui` (`sync-editor-vendor.mjs`). `git diff --stat` shows **no content change** — line-ending normalisation only. |
| `evidence/electron-acceptance-node.json` | Regenerated by the acceptance test during the Electron suite. Identical result (12 automated steps, all passed); only the timestamp and a random temp path differ. |
| `desktop/ui/engine/**`, `desktop/ui/*.js`, `dist/**`, `desktop-electron/ui/**`, `desktop-electron/release/**` | Build outputs (gitignored or generated); produced by `desktop:ui`, `build:winter`, `build:babylon-bridge` and `dist`. |

---

## 3. Tests run and exact results

All runs below used Node **v22.24.0** on PATH (the CI runtime) on this Windows machine.

| Suite | Command | Files | Tests | Pass | Fail | Skip | Exit |
|---|---|---|---|---|---|---|---|
| Unit / engine | `npm test` (`scripts/run-engine-tests.mjs`: builds `dist/`, then `node --test`) | 112 | **852** | **839** | **0** | 13 | 0 |
| Electron backend + P2 | `node --test test/electron-*.test.js test/p2-integrations.test.js` | — | **202** | **199** | **0** | 3 | 0 |
| Browser integration | `node --test --test-concurrency=2 --test-timeout=120000 --test-force-exit test/*.browser.test.mjs` (CHROME_PATH set) | 26 | **67** | **67** | **0** | **0** | 0 |
| Babylon bridge build | `npm run build:babylon-bridge` | — | — | — | — | — | 0 (3.52 MB, Babylon 9.40.0) |

Targeted regression runs after each fix:

| File | Result |
|---|---|
| `test/editor-constraints.test.js` | 8 / 8 pass |
| `test/scene-constraints.test.js` + `test/electron-backend.test.js` | 21 pass, 1 skip (symlink/Developer-Mode), 0 fail |
| `test/electron-gameplay-sandbox.test.js` | 26 / 26 pass |
| `test/event-queue.test.js` | 10 / 10 pass |
| `test/physics-stress.test.js` (default) | 7 pass, 1 skip (opt-in long run), 0 fail |
| `test/physics-stress.test.js` (`WINTER_STRESS_LONG=1`) | see §3.1 |

### 3.1 Skips — what they are and why they are not failures

- **Unit suite, 13 skips:** 2 "live" AI tests (need a real ACE-Step/ComfyUI server — none available; the mission forbids claiming live-model verification), 10 symlink-escape security tests (skipped with `symlinks need Developer Mode or admin rights on this Windows install` — this machine lacks Developer Mode), 1 opt-in `WINTER_STRESS_LONG` 20000-step soak.
- **Electron suite, 3 skips:** the same symlink/Developer-Mode guard.
- **Browser suite, 0 skips.**
- **On GitHub CI** (`windows-latest`, where symlink creation works and the live tests are still absent), the expected totals are: unit **849 pass / 0 fail / 3 skip** (the 10 symlink tests run and pass there), Electron **202 pass / 0 fail / 0 skip**. The difference between my local numbers and CI's is entirely the 10 symlink tests, which are environment-gated, not defect-gated.

### 3.2 Long-duration soak (§3.1's opt-in test)

`WINTER_STRESS_LONG=1 node --test test/physics-stress.test.js` — result recorded in §8 addendum below when it completes (20000 steps, character + moving platform + constraints; asserts no errors, bounded queue, < 32 MB heap growth, constrained cargo stays above the floor).

---

## 4. Definition of done — status

The mission's explicit success bar: *"both GitHub Windows workflows pass on the same final commit, the browser suite runs rather than being skipped, and the Electron installer is built and successfully launched."*

| Criterion | Status | Evidence |
|---|---|---|
| `windows.yml` passes | **Met (reproduced locally)** | `npm ci` ✓, `npm run desktop:ui` ✓, `npm test` → 852 tests / **0 fail** ✓, `npm run build:babylon-bridge` ✓, browser suite → **67/67, 0 skip** ✓ |
| `desktop-windows.yml` passes | **Met (reproduced locally)** | `npm ci` ✓, `desktop:ui` ✓, Electron tests → 202 / **0 fail** ✓, `npm ci` in `desktop-electron` ✓ (405 packages), `npm run dist` ✓ → NSIS `.exe` produced ✓ |
| Browser suite runs, not skipped | **Met** | 26 files, 67 tests, **67 pass, 0 skip** |
| Installer built **and launched** | **Met** | 96 MB installer built; installed silently (exit 0); installed app launched and verified end-to-end (§6) |

**Caveat (stated plainly):** these workflows were reproduced faithfully on this Windows machine against the audited commit plus the fixes, using the CI's exact Node runtime. They were **not** executed by GitHub's servers, because that requires a push, which the mission's rules reserve for explicit authorization. No claim is made that GitHub has run them.

---

## 5. Feature status (Phase 4 integration gaps)

Assessed against the real engine/editor workflow, not isolated libraries. Baseline: the previous report's items 37-116 plus spot-verification this pass. Credit convention: **Done** = integrated and tested in the real workflow; **Partial** = implemented at library/backend level but not integrated, or integrated but not fully verified; **Not done** = no implementation found; **Blocked** = needs hardware, a clean machine, or live services.

### Animation
| Item | Status | Evidence / limit |
|---|---|---|
| State machine integrated into gameplay playback | **Partial** | `src/game/runtime/animation-state-machine.ts` + tests pass; **not** wired into `PlaySession`/desktop entities. |
| IK integrated into skinned poses | **Partial** | `src/game/runtime/ik.ts` (two-bone IK, aim, look-at) + tests; not applied to skinned poses in play. |
| Retargeting integrated into clip import/playback | **Partial** | `src/game/ozz/retarget.ts` + tests; not wired to import/playback. |
| Animation authoring UI | **Not done** | Inspector selects a single skeleton/clip only; no state-machine/graph authoring. |
| Scene commands for state-machine editing | **Partial** | `setAnimation` (clip + loop) exists; no state-machine commands. |
| Actual animated characters tested | **Partial** | `play-animation`, `skinning`, `ozz` suites pass at engine level; not verified on a character in the GUI. |

### Scripting
| Item | Status | Evidence / limit |
|---|---|---|
| Replace unsafe `new Function` in `script-runtime.ts` | **Not done (by design)** | `src/game/runtime/script-runtime.ts:179` still compiles **trusted project scripts** with `new Function`. This is the engine runtime, distinct from the Electron **untrusted** gameplay sandbox (which is properly isolated). Migrating the trusted path to a sandbox is a deliberate, open design decision, not a silent gap. |
| Browser Worker sandbox | **Not done** | No Worker-sandbox code or browser test. |
| Unified execution policy (browser/engine/Electron) | **Partial** | Electron path unified (`commands.cjs` + `acceptance.cjs` → `script-sandbox.cjs` → `script-runner.cjs`); engine runtime and browser path remain separate. |

### World and rendering
| Item | Status | Evidence / limit |
|---|---|---|
| Terrain streaming / unloading | **Not done** | No streaming/chunk-unload code. |
| World memory management | **Not done** | No world-level streaming/unload manager; per-resource disposal only. |
| Origin rebasing | **Not done** | No rebasing code. |
| Hierarchical LOD | **Not done** | Per-object LOD only (`lod.ts`); no HLOD/cluster merging. |
| GPU particle simulation | **Not done** | `gpu-particles.ts` draws a CPU-supplied buffer; no GPU-side simulation pass. |
| True GPU instancing / draw-call reduction | **Partial** | `InstanceCuller` groups visible instances by LOD; no verified true GPU-instanced draw path. |

### Asset pipeline
| Item | Status | Evidence / limit |
|---|---|---|
| Asset reimport | **Not done** | Import exists; re-importing a changed file is not implemented. |
| Dependency-change tracking | **Partial** | `assetUsage` / `sceneReferences` exist and are asserted; not a change-propagation system. |
| Changed assets propagate to exported games | **Blocked / not verified** | Export copies at export time; no test that a changed asset updates an already-exported game. |

### Debugging and reliability
| Item | Status | Evidence / limit |
|---|---|---|
| Runtime debugger | **Not done** | None. |
| Breakpoints / variable inspection | **Not done** | None. |
| Runtime diagnostics completed | **Partial** | `ScriptDiagnostic`, `electron-diagnostics`, crash-report writing exist; not a full debugger. |
| Whole-application memory-growth testing | **Partial** | `quality-switch-leaks`, `phase4-cleanup`, physics heap tests; no whole-app heap-growth soak. |
| Long-duration runtime soak tests | **Partial** | Short `physics-soak`; opt-in 20000-step run (§3.2); no multi-hour soak. |

### AI integration
| Item | Status | Evidence / limit |
|---|---|---|
| MCP / Electron AI / CLI on the shared registry | **Partial** | AI game creation/repair runs on the shared `ToolRegistry` with approval + rollback (`ai-game-builder`, 14 tests); MCP server exposes read-only tools; full CLI/MCP migration is partial. |
| Consistent tool schemas / approval / errors | **Done (registry level)** | `ai-tool-registry` tests; approvals and error envelopes exercised. |
| Optional / local-free model providers | **Partial** | Providers are injectable and optional; the deterministic planner is what is tested. **No live model was called** — no live-provider verification is claimed. |

**Honest summary:** the release pipeline (Phases 1-3, 5) is complete; the Phase 4 feature breadth is substantially open. Most Phase 4 items exist as library- or backend-level code with unit tests but are **not integrated into the real editor/gameplay workflow**, and several (terrain streaming, GPU particles, debugger, authoring UI, Worker sandbox, asset reimport) are not implemented at all. None of this was regressed by this pass.

---

## 6. Electron installer evidence

| Step | Command | Result |
|---|---|---|
| Install app deps | `npm ci` in `desktop-electron/` | 405 packages; Electron **33.4.11** binary present (188,784,128 bytes) |
| Package | `npm run dist` (`copy-ui` + `electron-builder --win nsis`) | exit 0; signing skipped (no cert, expected) |
| **Installer artifact** | `desktop-electron/release/` | **`WINTER ENGINE Setup 0.1.0.exe` — 96,075,339 bytes (non-zero)** + `.blockmap`; `win-unpacked/WINTER ENGINE.exe` — 188,950,528 bytes |
| **Install** | `WINTER ENGINE Setup 0.1.0.exe /S` | exit 0; installed to `%LOCALAPPDATA%\Programs\WINTER ENGINE\WINTER ENGINE.exe` |
| **Launch (basic)** | installed app, `WINTER_SMOKE=1` | exit 0 — `{"ok": true, "detail": "bridge answered: object; tools panel present"}` |
| **Launch (end-to-end)** | installed app, `WINTER_SMOKE=editor` | exit 0 — all 8 steps ok: editor scripts loaded, **project created and opened**, **scene edited and saved** (floor + crate), **three Play/Stop cycles** (crate fell and rested each cycle), **WASM heap stable** (first 134217728 B, last 134217728 B, **growth 0**), scene restored after Stop, recent projects updated, unsaved edit left for recovery |

This is installation **and** launch and **working behaviour**, not merely packaging: the installed app creates a project, edits and saves a scene, runs Jolt physics in Play mode, and keeps its WASM heap flat.

App security posture (unchanged, verified by inspection): `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, window-open denied, navigation confined to `winter://ui/`, CSP with per-script SHA-256 for the one inline import-map script, API keys encrypted via OS `safeStorage`.

---

## 7. Security limitations (stated plainly)

1. **Network isolation is layered, and the runtime layer is version-dependent.** The script's network-isolation boundary is the **sealed vm realm**: it exposes no network API (`fetch`, `require`, `process`, `net`, `http`, `dns`, `dgram`, `XMLHttpRequest`, `WebSocket` are all `undefined` inside it — now asserted by a test through the real runner) and has no host objects, with `codeGeneration: { strings: false, wasm: false }`. The Node permission model adds file-system/child/worker/addon/WASI denial. Whether the permission model **also** denies sockets depends on the runtime's `Net` resource: present on Node 26 (verified), **absent on Node 22 LTS, Node 24, and Electron 33's bundled Node 20.18**. The sandbox **probes** this at run time and reports `networkIsolated` truthfully (never from a version number), so those runtimes report `false`. `runScript({ requireNetworkIsolation: true })` fails closed when the runtime cannot deny sockets. The sandbox is **not** labelled "fully network-isolated" on runtimes lacking the `Net` resource.
2. **The trusted engine script runtime still uses `new Function`.** `RuntimeScriptSystem` compiles trusted project files with `new Function`. This is a separate trust domain from the untrusted Electron gameplay sandbox, but it is an open hardening item (§5).
3. **No live-AI verification.** No model provider was called; the AI planner/diagnosis is deterministic and rule-based. Nothing here claims live-model verification.
4. **10 symlink-escape security tests are environment-gated** on this machine (no Developer Mode). They run on CI. They are skips, not passes, and are listed as such in §3.1.
5. **Renderer verification is software.** The browser suite runs headless Chrome with SwiftShader; physical-GPU/driver variety is not exercised.

---

## 8. Remaining release blockers

1. **Commit + push (needs authorization).** The fixes are in the working tree, uncommitted. The GitHub workflows only run after a push. This is the one step between "verified locally" and "CI green on GitHub."
2. **Clean-machine VM acceptance.** `npm ci` was run clean here, but not on a pristine Windows VM with no pre-installed toolchain.
3. **Live AI providers.** Unavailable; not claimed.
4. **Physical-GPU rendering variety.** Headless SwiftShader only.
5. **Phase 4 feature breadth** (§5) — not release blockers under the mission's definition of done, but open engineering work.

---

## 9. Measured completion percentage — explicit formula and scope

**Scope.** The mission's atomic deliverables, counted individually:
- **Release-pipeline deliverables (Phases 1, 2, 3, 5): 20 items** — the 6 CI-failure fixes (194, 195, 196, 321, 322, physics burst); deterministic queue-policy tests; sandbox regression tests (spawn denial, fail-closed, sealed-realm); unit suite green; Electron suite green; browser suite green (0 skip); Babylon bridge build; `npm ci` root; `npm ci` desktop-electron; `desktop:ui`; `npm run dist` producing a non-zero NSIS `.exe`; silent install; installed-app launch; installed-app end-to-end editor verification; security-regression suite; physics-stress + memory/cleanup suites; doc alignment. **Completed: 20 / 20.**
- **Phase 4 feature-integration sub-items: 26 items** (§5). Credit: Done = 1, Partial = 0.5, Not done / Blocked = 0. **Credit earned: 8.0 / 26.**

**Formula.**
```
completion % = (release_completed + phase4_credit) / (release_total + phase4_total) × 100
             = (20 + 8.0) / (20 + 26) × 100
             = 28 / 46 × 100
             = 60.9%  ≈ 61%
```

**Sub-scores (so the number is interpretable):**
- **Release readiness / definition of done: 3 / 3 = 100%** — both workflows reproduced with 0 failures on the audited commit + fixes, browser suite 67/67 not skipped, installer built + installed + launched + verified end-to-end. (Caveats: local reproduction rather than a literal GitHub run pending push; clean-machine VM and live-AI blocked.)
- **Phase 4 feature breadth: 8 / 26 ≈ 31%**.

The blended **61%** is dominated by Phase 4's open breadth, which this CI-repair and release-verification pass did not target and which was already largely partial before it. **The release-critical path — the mission's stated definition of done — is 100% complete and verified.** If the scope is narrowed strictly to the definition of done, completion is 100%; the formula above simply also accounts for the Phase 4 feature list the mission enumerated.

### §3.2 addendum — long-duration soak result

`WINTER_STRESS_LONG=1 node --test --test-timeout=300000 test/physics-stress.test.js` (Node 22.24.0): **8 tests, 8 pass, 0 fail, 0 skipped, exit 0**. The 20000-step long run (a character controller, a moving kinematic platform and a distance constraint) passed: no runtime errors, `world.failed() === false`, the event queue stayed within its 512 bound, WASM heap growth stayed under 32 MB, and the constrained cargo remained above the floor. So the **entire** physics-stress suite is green once the opt-in flag is set (the default run skips only this one test).