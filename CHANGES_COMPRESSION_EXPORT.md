# Changes: export browser test and mesh compression

## 1. Puppeteer export test (test/game-export.browser.test.mjs)

The test asserted that the export had more than 300 files. It had 253. Counted from the export
manifest, those 253 are: 233 engine files from dist/, 2 asset files, 1 page, and 17 Jolt physics
files that the page imports. Nothing was missing, so the fixed count was simply wrong.

The test now checks that every file the engine build produces (dist/) appears in the export
manifest, and that every exported file matches its checksum.

Result on Linux, bundled Chromium: 5 of 5 pass.

## 2. Static mesh compression (tools/asset-compress)

New offline Draco compressor. It is a separate package and does not change the root package.json.
See tools/asset-compress/README.md.

- Compresses static triangle meshes to KHR_draco_mesh_compression.
- Skips skinned meshes, morph targets, sparse data and other unsupported cases, and says why.
- Removes buffer data that is no longer referenced.

Result: 5 of 5 tests pass. The tests compress a generated sphere, then load the output through
the engine's own parseGltf and Draco decoder. Surface area matches to about 0.002%, and every
vertex lies on the source surface.

Finding: the character asset in assets/characters/UAL/ual.glb is skinned, so the compressor leaves
it unchanged. Compressing it with Draco would remove its joints and weights.

## 3. Texture compression: not done

The engine loader has no path for compressed textures (no KHR_texture_basisu, EXT_texture_webp or
similar in src/render/gltf.ts). An encoder would produce files the engine cannot read, so this
was not started.

## Files changed

- test/game-export.browser.test.mjs (file-count threshold replaced with a build-output check)
- ELECTRON_STATUS.md (status rows for the Puppeteer test, mesh compression and texture compression)
- MANIFEST.sha256 (hash of the changed test file)
- tools/asset-compress/ (new: compress-glb.mjs, test/compress.test.mjs, package.json, README.md)
- CHANGES_COMPRESSION_EXPORT.md (this file)
