# Integration matrix (Phase 0–2 status)

| Subsystem | Dependency | Source present | Built | Connected to engine | Tested | Status |
|---|---|---|---|---|---|---|
| Ozz animation runtime | ozz-animation 0.17.0 | yes (restored) | yes: assets/wasm/ozz.wasm reproduces HEAD blob | yes: src/game/ozz/ozz.ts loads wasm | ozz, skinning, play-animation, gltf, character tests (39/39) | PARTIAL — Phase 1 acceptance items (blending, state transitions, real animated character, GLB skeletal parity) not yet verified |
| gltf2ozz converter | ozz-animation (host) | yes | yes (Linux x86_64 only) | used by tools/ pipeline | exec `--help` only | PARTIAL — conversion of project assets not re-verified |
| Recast/Detour native | recastnavigation ~1.6.0 | yes (native copy) | compiles, 26/26 sources (zig, no cmake) | NO — engine uses TS port | Catch2: 32 pass, 1 skip, 5000/5000 assertions | NOT INTEGRATED |
| Recast TS port | in-repo | src/game/recast-navigation | n/a (TS) | yes (enemy-3d, plugins) | in test/game.test.js | PARTIAL — triangle graph, not voxel navmesh |
| Recast plugin copy | — | DAMAGED | no | no | no | FAILING (F-02) |
| Draco decoder | draco | yes | shipped wasm | yes | draco.test.js, draco.browser.test.mjs | COMPLETE for the tests that exist |
| Jolt physics | jolt-physics (npm) | node_modules | n/a | yes (src/physics*) | physics tests | NOT TESTED for Phase 5 criteria |
| Renderer (WebGL2) | in-repo | yes | tsc | yes | browser tests (`npm run test:render`) | NOT TESTED in this session (requires headless Chrome run) |
| Tauri desktop | desktop/ | yes | NOT TESTED (no Rust toolchain) | — | — | NOT TESTED |
| MCP / AI assistant | in-repo | yes | tsc | yes | phase5-assistant, ai-tool-registry tests | PARTIAL — approvals/rollback not verified here |
| Export pipeline | scripts/export-source-zip.mjs | yes | — | — | export-source-zip.test.js | NOT TESTED against extracted ZIP in this session |

Phases 3–17 were not started in this session; see the Phase status summary in the final report.
