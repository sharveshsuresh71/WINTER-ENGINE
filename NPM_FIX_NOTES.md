# npm fix: notes

## Why `npm ci` failed
Ten internal packages were referenced but are not in any upload and are not on the public npm registry:
@dev/addons, @dev/serializers, @dev/shared-ui-components, @dev/build-tools, @tools/gui-editor,
@tools/mcp-server-core, @tools/nge-mcp-common, @tools/snippet-loader.
(@babylonjs/havok and @babylonjs/lite are public and were left in place.)

## What changed
- Removed the eight unavailable packages from every package.json that declared them.
- Root `prepare` script is now a no-op. It previously ran build-tools and a git-hook setup script that are not in the tree.
- Added dev dependencies: `babylonjs-gltf2interface` 9.40.0 (for the Babylon bridge) and `puppeteer-core` 25.13.0 (for browser tests; matches the existing override).
- Added scripts: `build:babylon-bridge`, `test:babylon-bridge`, `test:comfyui`.
- Regenerated package-lock.json. `npm ci` now completes from a clean state.

## What the removal costs
Code that imports the eight packages will not build or run until they are restored:
- Babylon's node-material, geometry, particle and render-graph editors (need shared-ui-components, serializers, gui-editor).
- The inspector and inspector-v2 packages (need shared-ui-components and serializers).
- Asset and shader build steps that used build-tools (`build:assets`, `build:shaders`, watch scripts).
The Babylon bridge and ComfyUI client do not use any of these packages.

## Verified on a clean `npm ci`
- `npm run build:babylon-bridge` builds dist/babylon-bridge.js (3.45 MB, Babylon 9.40.0).
- `npm run test:babylon-bridge` passes (headless Chrome, two-tris.glb counts match the file).
- `npm run test:comfyui` passes 6 tests; the live test is skipped without COMFYUI_URL.
Note: npm here is 10.9.9; the repo's engines field asks for npm >= 11.18.0.
