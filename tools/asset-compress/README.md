# asset-compress

Offline Draco compressor for static glTF/GLB meshes. It is a separate package, not part of the
engine runtime, and it is not in the root `package.json`.

## Use

    cd tools/asset-compress
    npm install
    node compress-glb.mjs in.glb out.glb [--position-bits 14] [--normal-bits 10] [--uv-bits 12]

The command prints one line per primitive: compressed, or kept with the reason.

## What gets compressed

Triangle primitives with a POSITION attribute, optional NORMAL and TEXCOORD_0 (float), and an index
buffer. The output uses `KHR_draco_mesh_compression`, which the engine loader decodes when it is
given a decoder (`src/render/gltf.ts`, `src/render/draco.ts`).

## What is kept as is, and why

- Skinned primitives (JOINTS_0 / WEIGHTS_0). The Draco path only carries POSITION, NORMAL and
  TEXCOORD_0, so compressing a skinned mesh would silently remove its skinning.
- Morph targets, sparse accessors, non-triangle modes, and files with more than one buffer.
- Primitives that are already Draco-compressed.

Accessors and buffer views that nothing references after compression are removed.

## Lossy settings

Positions are quantized to 14 bits by default. Normals and UVs are quantized more coarsely.
Draco also welds identical vertices and may re-triangulate zero-area faces, so the vertex and
triangle counts can change slightly. The test checks surface area, bounds and vertex positions,
not counts.

## Test

    npm test

The test compresses a generated sphere, then loads the result through the engine's own
`parseGltf` and Draco decoder from `dist/` and `vendor/draco/`. Run `npm run build:winter` in the
repo root first so `dist/` exists.

## Not included

Texture compression. The engine loader has no path for compressed textures, so the output would
not load.
