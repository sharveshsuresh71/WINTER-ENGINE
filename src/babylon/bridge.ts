// WINTER <-> Babylon.js glTF bridge. Browser only (needs XMLHttpRequest, FileReader and WebGL).
//
// glTF registration is explicit. Babylon registers its loaders at import time, but bundlers can
// drop or defer those side effects, which leaves .glb files to fall through to the JSON parser.
// RegisterGLTF2Loader() and RegisterGLTFFileLoader() are called here, so the registration happens when the bridge runs.
//
// Draco-compressed files are not handled by this bridge. draco3dgltf is Node-only and is stubbed
// out in the browser build (see scripts/build-babylon-bridge.mjs). WINTER's own Draco decoder is
// used for those files.
import { Engine } from "core/Engines/engine";
import { Scene } from "core/scene";
import { SceneLoader } from "core/Loading/sceneLoader";
import { RegisterGLTF2Loader } from "loaders/glTF/2.0/glTFLoader.pure";
import { RegisterGLTFFileLoader } from "loaders/glTF/glTFFileLoader.pure";

// The 2.0 factory must be set before the file loader can parse glTF 2.0 assets.
RegisterGLTF2Loader();
RegisterGLTFFileLoader();

declare const __BABYLON_VERSION__: string;

/** Babylon.js version the bridge was built against (from babylonjs-gltf2interface, pinned to 9.40.0). */
export const BABYLON_VERSION: string = __BABYLON_VERSION__;

/** Creates an engine and an empty scene on a canvas. */
export function createBridgeScene(canvas: HTMLCanvasElement): { engine: Engine; scene: Scene } {
  const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
  const scene = new Scene(engine);
  return { engine, scene };
}

/**
 * Imports a binary glTF (.glb) from bytes. Babylon fetches URLs, not raw buffers, so the bytes
 * go through a short-lived blob URL that is revoked once the import finishes.
 */
export async function importGLB(scene: Scene, bytes: ArrayBuffer) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
  try {
    return await SceneLoader.ImportMeshAsync("", url, "", scene, undefined, ".glb");
  } finally {
    URL.revokeObjectURL(url);
  }
}
