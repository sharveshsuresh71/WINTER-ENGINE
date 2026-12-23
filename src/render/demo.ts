// Demo scene used by the browser render test and as a starting point for games.
import { Renderer, DirectionalLight } from "./renderer.js";
import { PerspectiveCamera } from "./camera.js";
import { boxGeometry, planeGeometry } from "./geometry.js";
import { createMesh, loadTexture, Mesh } from "./gl.js";
import { modelMatrix, identity } from "./math.js";

export interface DemoHandle {
  renderer: Renderer;
  camera: PerspectiveCamera;
  renderFrame(): void;
  readCenterPixel(): [number, number, number, number];
  stats(): { drawn: number; culled: number };
  textureCacheSize(): number;
}

export async function startDemo(canvas: HTMLCanvasElement): Promise<DemoHandle> {
  const renderer = new Renderer(canvas);
  const gl = renderer.gl;
  const camera = new PerspectiveCamera();
  camera.position = [0, 3, 8];
  camera.target = [0, 0.5, 0];

  const floor: Mesh = createMesh(gl, planeGeometry(20));
  const cube: Mesh = createMesh(gl, boxGeometry(1, 1, 1));

  // An 8x8 checker texture generated in-page, loaded through the URL cache.
  const tc = document.createElement("canvas");
  tc.width = tc.height = 64;
  const ctx = tc.getContext("2d")!;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    ctx.fillStyle = (x + y) % 2 === 0 ? "#f2f2f2" : "#3a3a3a";
    ctx.fillRect(x * 8, y * 8, 8, 8);
  }
  const cache = new Map<string, WebGLTexture>();
  const url = tc.toDataURL();
  const checker = await loadTexture(gl, url, cache);
  await loadTexture(gl, url, cache); // second call must hit the cache

  const light: DirectionalLight = {
    direction: [-0.4, -1, -0.3],
    color: [0.9, 0.85, 0.8],
    ambient: [0.25, 0.27, 0.32],
  };

  const floorModel = identity();
  const cubeModel = modelMatrix([0, 0.5, 0], 0.6, 1);
  const farCubeModel = modelMatrix([0, 0.5, -400], 0, 1); // beyond the far plane

  function renderFrame(): void {
    renderer.resize();
    renderer.beginFrame(camera, light);
    renderer.drawMesh(floor, floorModel, { color: [0.85, 0.85, 0.85], texture: checker });
    renderer.drawMesh(cube, cubeModel, { color: [0.9, 0.3, 0.2] });
    renderer.drawMesh(cube, farCubeModel, { color: [0, 1, 0] });
    lastStats = renderer.endFrame();
  }
  let lastStats = { drawn: 0, culled: 0 };

  function readCenterPixel(): [number, number, number, number] {
    const px = new Uint8Array(4);
    gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0], px[1], px[2], px[3]];
  }

  return {
    renderer,
    camera,
    renderFrame,
    readCenterPixel,
    stats: () => ({ ...lastStats }),
    textureCacheSize: () => cache.size,
  };
}
