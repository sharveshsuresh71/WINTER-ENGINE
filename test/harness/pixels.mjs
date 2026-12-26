// Pixel harness for the render tests. It draws scenes with the real Renderer, reads back the
// framebuffer, and computes measurements in the page so the test can compare frames directly.
import { Renderer } from "../../dist/render/renderer.js";
import { createMesh } from "../../dist/render/gl.js";
import { boxGeometry, planeGeometry, sphereGeometry } from "../../dist/render/geometry.js";
import { PerspectiveCamera } from "../../dist/render/camera.js";
import { DirectionalShadowMap } from "../../dist/render/shadow.js";
import { lightViewProjection } from "../../dist/render/demo.js";
import { modelMatrix } from "../../dist/render/math.js";

const canvas = document.getElementById("c");
const renderer = new Renderer(canvas);
const gl = renderer.gl;
const W = canvas.width;
const H = canvas.height;
const meshes = {
  sphere: createMesh(gl, sphereGeometry(0.8, 32)),
  box: createMesh(gl, boxGeometry(1, 1, 1)),
  floor: createMesh(gl, planeGeometry(20)),
};
const camera = new PerspectiveCamera();
camera.position = [0, 1.6, 6];
camera.target = [0, 0.6, 0];
camera.far = 100;
const LIGHT = { direction: [-0.4, -1, -0.3], color: [1, 1, 1], ambient: [0.05, 0.05, 0.05] };
const frames = [];

// cfg: { draws: [{ mesh, pos, scale, color, roughness, metallic, emissive }],
//        shadow: boolean, post: null | { bloom, ssao }, ambient: [r,g,b] }
function frame(cfg) {
  const light = { ...LIGHT, ambient: cfg.ambient ?? LIGHT.ambient };
  const draws = cfg.draws.map(d => ({
    mesh: meshes[d.mesh],
    model: modelMatrix(d.pos, 0, d.scale ?? 1),
    material: { color: d.color ?? [0.9, 0.9, 0.9], roughness: d.roughness ?? 0.5, metallic: d.metallic ?? 0, emissive: d.emissive },
  }));
  renderer.setPostProcess(cfg.post ?? null);
  let shadow;
  let lvp;
  if (cfg.shadow) {
    shadow = new DirectionalShadowMap(gl, 512);
    lvp = lightViewProjection(light.direction, [0, 0, 0], 6);
    shadow.render(draws.map(d => ({ mesh: d.mesh, model: d.model })), lvp);
    renderer.setShadowMap(shadow, lvp);
  }
  renderer.setClearColor(0.02, 0.02, 0.03, 1);
  renderer.resize();
  renderer.beginFrame(camera, light);
  for (const d of draws) renderer.drawMesh(d.mesh, d.model, d.material);
  renderer.endFrame();
  const px = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  if (cfg.shadow) { renderer.setShadowMap(undefined); shadow.dispose(); }
  renderer.setPostProcess(null);
  frames.push(px);
  return { id: frames.length - 1, glError: gl.getError() };
}

// rect: [x, y, w, h] in GL coordinates (origin bottom-left), full frame if omitted.
function stats(id, rect = [0, 0, W, H]) {
  const px = frames[id];
  const [x0, y0, w, h] = rect;
  let sum = 0, max = 0, n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const i = (y * W + x) * 4;
    const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    sum += lum; n++; if (lum > max) max = lum;
  }
  return { mean: sum / n, max };
}

function diffCount(a, b, threshold) {
  const pa = frames[a], pb = frames[b];
  let count = 0;
  for (let i = 0; i < pa.length; i += 4) {
    const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]));
    if (d > threshold) count++;
  }
  return count;
}

window.lab = { frame, stats, diffCount, size: [W, H] };
window.labReady = true;
