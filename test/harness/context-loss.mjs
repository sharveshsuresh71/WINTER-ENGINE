// Context-loss harness. Drives the real Renderer through a WebGL context loss and restore, using the
// WEBGL_lose_context extension, and measures what is drawn from the framebuffer.
import { Renderer } from "../../dist/render/renderer.js";
import { createMesh } from "../../dist/render/gl.js";
import { boxGeometry } from "../../dist/render/geometry.js";
import { PerspectiveCamera } from "../../dist/render/camera.js";
import { identity } from "../../dist/render/math.js";

const canvas = document.getElementById("c");
const renderer = new Renderer(canvas);
const gl = renderer.gl;
// Fetched now: getExtension returns null while the context is lost, so it cannot be asked for later.
const loseExt = gl.getExtension("WEBGL_lose_context");
if (!loseExt) throw new Error("WEBGL_lose_context is not available in this browser");
let mesh = createMesh(gl, boxGeometry(1, 1, 1));
let restores = 0;
// The application owns meshes, so it re-uploads them when the renderer tells it the context is back.
renderer.onContextRestored(() => {
  restores++;
  mesh = createMesh(renderer.gl, boxGeometry(1, 1, 1));
});

const camera = new PerspectiveCamera();
camera.position = [0, 0, 4];
camera.target = [0, 0, 0];
camera.far = 50;
const light = { direction: [-0.4, -1, -0.3], color: [1, 1, 1], ambient: [0.2, 0.2, 0.2] };
const material = { color: [0.9, 0.2, 0.2], roughness: 0.5, metallic: 0 };

function drawFrame() {
  renderer.beginFrame(camera, light);
  renderer.drawMesh(mesh, identity(), material);
  renderer.endFrame();
}

// Counts pixels that differ from the clear colour in the frame just drawn.
function drawnPixels() {
  const W = canvas.width, H = canvas.height;
  const px = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) > 40) n++;
  }
  return n;
}

window.ctx = {
  drawFrame,
  drawnPixels,
  loseContext() {
    loseExt.loseContext();
  },
  restoreContext() {
    loseExt.restoreContext();
  },
  // Waits for the browser's context events to run, so state reads after them are current.
  waitForEvent(ms = 50) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  },
  state() {
    return { lost: renderer.isContextLost(), restores, disposed: renderer.isDisposed() };
  },
  dispose() {
    renderer.dispose();
  },
};
window.ready = true;
