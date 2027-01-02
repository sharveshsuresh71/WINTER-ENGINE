// Pixel harness for the render tests. It draws scenes with the real Renderer, reads back the
// framebuffer, and computes measurements in the page so the test can compare frames directly.
import { Renderer } from "../../dist/render/renderer.js";
import { createMesh } from "../../dist/render/gl.js";
import { boxGeometry, planeGeometry, sphereGeometry } from "../../dist/render/geometry.js";
import { PerspectiveCamera } from "../../dist/render/camera.js";
import { DirectionalShadowMap } from "../../dist/render/shadow.js";
import { lightViewProjection } from "../../dist/render/demo.js";
import { modelMatrix, normalize } from "../../dist/render/math.js";
import { createEnvironmentMap, createDefaultEnvironment } from "../../dist/render/environment.js";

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
//        shadow: boolean, post: null | { bloom, ssao }, ambient: [r,g,b], lightColor: [r,g,b] }
function frame(cfg) {
  const light = { ...LIGHT, ambient: cfg.ambient ?? LIGHT.ambient, color: cfg.lightColor ?? LIGHT.color };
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

// Bounding box (GL coordinates, origin bottom-left) of pixels whose luminance exceeds `threshold`.
function brightBBox(id, threshold) {
  const px = frames[id];
  let minX = W, minY = H, maxX = -1, maxY = -1, count = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    if (lum > threshold) {
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return count > 0 ? { minX, minY, maxX, maxY, count } : null;
}

// --- Image-based lighting support -------------------------------------------------------------
// Builds a small synthetic equirectangular HDR (a sky gradient plus a bright sun disk) so the IBL
// pipeline can be exercised without shipping a .hdr asset. Sizes are kept small so the 1024-sample
// convolution passes finish quickly under software rendering.

function makeSyntheticHdr() {
  const w = 16, h = 8;
  const data = new Float32Array(w * h * 3);
  const sun = normalize([0.4, 0.7, 0.5]);
  let i = 0;
  for (let y = 0; y < h; y++) {
    const theta = ((y + 0.5) / h) * Math.PI;      // 0 at +Y (top) to PI at -Y (bottom)
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let x = 0; x < w; x++) {
      const phi = ((x + 0.5) / w) * 2 * Math.PI;
      const dx = sinT * Math.cos(phi), dy = cosT, dz = sinT * Math.sin(phi);
      const up = Math.max(0, dy);                  // sky gradient: bright overhead, dark below
      let r = 0.04 + 0.45 * up, g = 0.06 + 0.55 * up, b = 0.10 + 0.85 * up;
      const cosAngle = dx * sun[0] + dy * sun[1] + dz * sun[2];
      if (cosAngle > 0.98) {                       // sun disk (~11 deg), HDR intensity
        const s = 30 * Math.pow((cosAngle - 0.98) / 0.02, 2);
        r += s; g += s * 0.95; b += s * 0.8;
      }
      data[i++] = r; data[i++] = g; data[i++] = b;
    }
  }
  return { width: w, height: h, data };
}

// A uniform environment of constant radiance. Diffuse irradiance from a uniform environment of
// value L is L*PI for every normal, so this isolates "is the irradiance pipeline producing output"
// from "is the synthetic sky too dark in the directions this test looks".
function makeUniformHdr(value) {
  const w = 16, h = 8;
  const data = new Float32Array(w * h * 3);
  for (let i = 0; i < data.length; i += 3) { data[i] = value; data[i + 1] = value; data[i + 2] = value; }
  return { width: w, height: h, data };
}

let currentEnv = null;
let currentEnvKind = null;

// Sets the renderer's environment. kind: "synthetic" (real HDR IBL), "default" (flat fallback),
// or null/undefined to disable. Resolves to true when an environment map is actually attached.
async function setEnv(kind) {
  if (currentEnv) { currentEnv.dispose(); currentEnv = null; currentEnvKind = null; }
  if (kind === "default") {
    currentEnv = createDefaultEnvironment(gl);
    currentEnvKind = "default";
  } else if (kind === "synthetic") {
    gl.getError(); // drain
    console.log("About to create synthetic environment...");
    try {
      currentEnv = await createEnvironmentMap(gl, makeSyntheticHdr(), {
        size: 32, irradianceSize: 8, prefilterSize: 16, brdfSize: 32,
      });
      const errAfterCreate = gl.getError();
      console.log("After createEnvironmentMap, glError:", errAfterCreate);
      currentEnvKind = currentEnv ? "synthetic" : null;
    } catch (e) {
      console.error("Failed to create synthetic environment:", e);
      currentEnv = null;
      currentEnvKind = null;
    }
  } else if (kind === "uniform") {
    currentEnv = await createEnvironmentMap(gl, makeUniformHdr(2.0), {
      size: 32, irradianceSize: 8, prefilterSize: 16, brdfSize: 32,
    });
    currentEnvKind = currentEnv ? "uniform" : null;
  }
  renderer.setEnvironment(currentEnv ?? undefined);
  return currentEnv !== null;
}

function envKind() { return currentEnvKind; }

function disposeEnv() {
  // Unbind from renderer FIRST, then dispose, to avoid leaving deleted textures bound
  renderer.setEnvironment(undefined);
  if (currentEnv) { currentEnv.dispose(); currentEnv = null; }
  // Clear any GL errors that might have been generated during disposal
  const gl = renderer.gl;
  gl.getError(); // drain any pending errors
  currentEnvKind = null;
}

// --- Cubemap readback diagnostic -------------------------------------------------------------
// Renders a cubemap at a single direction into a 1x1 RGBA8 target and reads the pixel, so a test
// can inspect the actual contents of a generated environment texture (radiance / irradiance /
// prefiltered) rather than inferring it from a rendered scene.
const cubeReadVS = `#version 300 es
layout(location = 0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;
const cubeReadFS = `#version 300 es
precision highp float;
uniform samplerCube uCube;
uniform vec3 uDir;
out vec4 outColor;
void main() { outColor = vec4(texture(uCube, uDir).rgb, 1.0); }`;
let cubeReadProg = null;
function sampleCube(cube, dir) {
  if (!cubeReadProg) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, cubeReadVS); gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, cubeReadFS); gl.compileShader(fs);
    cubeReadProg = gl.createProgram();
    gl.attachShader(cubeReadProg, vs); gl.attachShader(cubeReadProg, fs);
    gl.linkProgram(cubeReadProg);
    if (!gl.getProgramParameter(cubeReadProg, gl.LINK_STATUS)) throw new Error("cubeRead link failed: " + gl.getProgramInfoLog(cubeReadProg));
  }
  // Fullscreen triangle.
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  // 1x1 RGBA8 render target to read the sampled colour back as bytes.
  const target = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, target);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  gl.viewport(0, 0, 1, 1);
  gl.useProgram(cubeReadProg);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);   // the environment cubemap being sampled
  gl.uniform1i(gl.getUniformLocation(cubeReadProg, "uCube"), 0);
  gl.uniform3f(gl.getUniformLocation(cubeReadProg, "uDir"), dir[0], dir[1], dir[2]);
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const px = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const err = gl.getError();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindVertexArray(null);
  gl.deleteFramebuffer(fbo); gl.deleteTexture(target); gl.deleteBuffer(buf); gl.deleteVertexArray(vao);
  return { rgb: [px[0], px[1], px[2]], err };
}

window.lab = { frame, stats, diffCount, brightBBox, setEnv, envKind, disposeEnv, sampleCube, getEnv: () => currentEnv, getGL: () => gl, size: [W, H] };
window.labReady = true;
