# Changelog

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
