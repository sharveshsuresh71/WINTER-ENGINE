# Changelog

## Unreleased

### Added (character animation, milestone 2)
- GPU-skinned animated character: CesiumMan (Khronos sample, CC-BY 4.0) plays through Ozz, with the joint palette uploaded to the WebGL2 skinning shader each frame.
- glTF skeletons and animation clips read into the engine's animation types (`src/render/gltf-animation.ts`), including static ancestors above the skeleton root.
- Joint matching between Ozz and glTF skin order by pose (`src/game/ozz/joint-map.ts`).
- Playback controller (`CharacterPlayer`): play, pause, stop, seek, speed, loop, current time, and a reused palette.
- Asset build from glTF to Ozz (`scripts/build-character-assets.mjs`), with keyframe optimization disabled.
- Demo `examples/character/index.html`; tests `test/character.test.js` and `test/character.browser.test.mjs`.

### Fixed (character animation)
- The skin index was dropped when uploading a model, so no primitive received a palette.
- Skeletons lost their static root ancestors (`Z_UP`, `Armature`), so characters rendered lying on their side.
- The demo loop crashed on its first frame because `dt` could be negative.

### Added
- Skinned glTF loading: JOINTS_0 and WEIGHTS_0 per primitive, `skins` (joint nodes and inverse bind matrices). Skinned primitives keep bind-pose positions. Test fixture: `test/fixtures/two-bone-column.glb`.
- Audit and planning documents: `docs/ENGINE_AUDIT.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/INTEGRATION_MATRIX.md`.

### Changed
- Skinned nodes and skins are no longer rejected. The old "skinned meshes are not supported" error is removed.

### Known limits (unchanged or new)
- Joint matrices are not yet computed or uploaded: skinned models render in bind pose.
- Audio, editor, animation and Ozz have tests but no runtime use yet.

## 0.4.0

### Added
- KHR_draco_mesh_compression loader: Google Draco decoder (Apache-2.0, vendored in `vendor/draco`), `createDracoDecoder()`, and `parseGltf(bytes, { draco })`.
- Meshes over 65,536 vertices use 32-bit indices (glTF loader, Draco path, GL upload, terrain chunks).
- Zod (MIT, vendored) validates the AI reply format and MCP tool arguments.
- gl-matrix 3.4.4 (MIT, vendored) is the engine's math backend. Public math functions are unchanged.
- Browser examples: `examples/draco-viewer`, `examples/large-mesh`.

### Changed
- `src/render/math.ts` runs on gl-matrix. Results are checked against the previous implementation on random inputs.
- The CLI is TypeScript under `src/cli`, compiled to `dist/cli`. `bin/winter.js` is a launcher.
- Browser example pages declare an empty favicon. The render-demo page redraws continuously only with `?animate`.

### Fixed
- Unskinned meshes bind a valid integer joint attribute (fixes GL_INVALID_OPERATION on every draw).
- The third-person demo loads the compiled physics module.
- Browser test servers answer `/favicon.ico`, so the automatic icon request is no longer a page error.

### Known limits
- Skinned glTF import is not supported. Use `gltf2ozz` to produce `.ozz` files for rigged characters.
- Morph targets are not supported.
- Compressed (Draco) meshes are static only.
- Effekseer runs through its CPU particle fallback. The C++ core is not yet built for the browser.
- Monaco, Playwright, glTF-Transform and KTX-Software are not integrated yet.
- Browser tests have been run on headless Chromium with software WebGL. The Windows CI job and GPU hardware are not verified in this release.
