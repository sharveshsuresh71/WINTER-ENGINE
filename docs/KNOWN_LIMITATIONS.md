# WINTER ENGINE audit (0.4.0 + skinning milestone)

Repository state: this copy is not a Git repository, so no commit hash or diff history is available. The audit covers the files in this copy. Verification: `npm run build` clean, 103 Node tests passing, 6 browser tests passing (headless Chromium, SwiftShader).

Status labels: MISSING, IN_PROGRESS, IMPLEMENTED, TESTED, RUNTIME_VERIFIED, BLOCKED.

## Findings

| Area | Status | Evidence |
|---|---|---|
| Build and CLI | TESTED | `tsc` clean; CLI compiled to `dist/cli`; MCP handshake verified |
| glTF static mesh, materials, textures | RUNTIME_VERIFIED | model-viewer browser test |
| 16/32-bit indices | RUNTIME_VERIFIED | 67,600-vertex browser test, zero GL errors |
| Draco decoding | RUNTIME_VERIFIED | draco browser test (headless Chromium) |
| Skinned glTF parsing (JOINTS_0, WEIGHTS_0, skins, inverse bind) | TESTED | `test/skinning.test.js`, two-bone fixture |
| GPU skinning in renderer | IMPLEMENTED | shader has `uBones`/`uUseSkin`; joint buffers in `gl.ts`; nothing sets joint matrices yet |
| Morph targets | MISSING | rejected with an error |
| Animation clips and sampling | IMPLEMENTED, not connected | `src/game/runtime/animation.ts` is imported only by `runtime-systems.test.js` |
| Ozz animation | IMPLEMENTED, not connected | `src/game/ozz/*` is imported only by its tests |
| Physics (Jolt) | TESTED | `src/physics/world3d.ts` used by the third-person example |
| Physics duplicate | DUPLICATE | `src/physics/jolt-world.ts` is a second Jolt wrapper, used only by `physics.test.js` |
| Character controller | IMPLEMENTED, approximate | dynamic capsule with DOF limits; no Jolt CharacterVirtual |
| Navigation (Recast) | IMPLEMENTED, partial | triangle navmesh baker in `src/game/recast-navigation`; not a voxel Recast build; no NPC demo |
| Effects (Effekseer) | BLOCKED | C++ core not built for the browser; CPU particle fallback is the only runtime path |
| Audio | IMPLEMENTED, not connected | `src/game/runtime/audio.ts` imported only by tests |
| Editor | IMPLEMENTED, not connected | `src/game/runtime/editor.ts` imported only by tests; no visual editor UI |
| Scripting | MISSING | no script loader, lifecycle, or sandbox |
| AI assistant (in-engine) | MISSING | only CLI provider configs and a prompt pack exist |
| MCP adapter | IMPLEMENTED | optional `winter mcp` stdio server, two read-only tools |
| zod, gl-matrix, Draco | IMPLEMENTED and TESTED | vendored under `src/vendor` and `vendor/draco` |
| Monaco, Playwright, glTF-Transform, KTX-Software | MISSING | uploaded; not integrated |
| meshoptimizer | IMPLEMENTED, not connected to asset selection | `src/game/meshoptimizer` used by LOD code only in tests |

## Security and reliability (checked)
- Project-root path checks: `safeTarget` resolves and rejects escapes (tests in `winter.test.js`). Symlink resolution is not checked yet (MISSING).
- The MCP tools are read-only. No command execution.
- Browser test servers serve only paths under the repository root.

## Real gaps before the engine can be called integrated
1. Joint matrices from Ozz or the animation runtime are not computed or uploaded, so skinned models render in bind pose.
2. Physics has two Jolt wrappers. One should be removed after its tests move to `world3d.ts`.
3. Audio, editor, animation and Ozz have unit tests but no runtime or example uses them.
4. No scripting, no in-engine AI, no visual editor UI.
