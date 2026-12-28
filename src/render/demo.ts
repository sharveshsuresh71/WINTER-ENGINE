// Phase 3 demo scene. One quality preset drives every visible setting here:
//   render scale   -> Renderer.setRenderScale (backing store size)
//   shadows        -> a directional shadow pass each frame (DirectionalShadowMap)
//   bloom and SSAO -> the post-process pipeline in post.ts, with ACES tone mapping
//   LOD            -> props switch between three sphere meshes by camera distance
//   grass          -> an instanced vegetation patch, sized by grassInstances
//   particles      -> snowfall, capped by maxParticles
//   water          -> an Ocean surface (showcase), with a small island and floating buoys
//   text           -> a HUD drawn into the canvas as a textured overlay
//   bloom          -> an emissive lantern on the island (bright enough to bloom)
// Used by the browser render test and as a starting point for games.
import { Renderer, DirectionalLight } from "./renderer.js";
import { PerspectiveCamera } from "./camera.js";
import { boxGeometry, planeGeometry, sphereGeometry } from "./geometry.js";
import { createMesh, createInstancedMesh, createProgram, setInstances, loadTexture, Mesh, InstancedMesh } from "./gl.js";
import { Ocean } from "./ocean.js";
import { modelMatrix, identity, lookAt, orthographic, multiply, normalize, Mat4, Vec3 } from "./math.js";
import { PRESETS, QualityTier, GpuInfo, resolvePreset } from "./quality.js";
import { applyQuality, AppliedQuality } from "./quality-apply.js";
import { lodIndex } from "../game/runtime/lod.js";
import { generateGrass } from "../game/godot-grass/index.js";

export interface DemoOptions {
  /** Force a quality tier. Without it the tier comes from the GPU (see resolvePreset). */
  tier?: QualityTier;
  /**
   * Add the Phase 3 content: LOD props, instanced grass and snowfall. Off by default so the
   * basic scene (floor, cube, culled far cube) stays as it was. Shadows, render scale and the
   * HUD apply either way.
   */
  showcase?: boolean;
}

export interface DemoStats {
  drawn: number;
  culled: number;
  /** Props drawn at each LOD level (0 = most detail) this frame. */
  lodCounts: number[];
  grass: number;
  particles: number;
  shadows: boolean;
  tier: string;
}

export interface DemoHandle {
  renderer: Renderer;
  camera: PerspectiveCamera;
  /** Advances particles by dt seconds and draws one frame. */
  renderFrame(dt?: number): void;
  /** Applies a quality tier to the live scene. Returns what is now in effect. */
  setQuality(tier: QualityTier): AppliedQuality;
  quality(): AppliedQuality;
  readCenterPixel(): [number, number, number, number];
  stats(): DemoStats;
  textureCacheSize(): number;
  hudText(): string;
  dispose(): void;
}

interface Prop {
  pos: Vec3;
  model: Mat4;
  lods: Mesh[];
  level: number;
  color: [number, number, number];
}

const SNOW_CAPACITY = 25000;
const GRASS_CAPACITY = 30000;
const GRASS_AREA = 30;
const PROP_COUNT = 24;
const SHADOW_HALF_EXTENT = 60;

// Light view-projection for the shadow pass: an orthographic box centred on `center`.
export function lightViewProjection(direction: Vec3, center: Vec3, halfExtent: number): Mat4 {
  const d = normalize(direction);
  const eye: Vec3 = [center[0] - d[0] * 200, center[1] - d[1] * 200, center[2] - d[2] * 200];
  // The up vector must not be parallel to the light direction. A straight-down light with up = +Y
  // gives a degenerate view matrix (measured: zero scale, no shadows), so use +Z near vertical.
  const up: Vec3 = Math.abs(d[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const view = lookAt(eye, center, up);
  const proj = orthographic(-halfExtent, halfExtent, -halfExtent, halfExtent, 1, 400);
  return multiply(proj, view);
}

function gpuInfo(gl: WebGL2RenderingContext): GpuInfo {
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  return { renderer, maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) };
}

export async function startDemo(canvas: HTMLCanvasElement, options: DemoOptions = {}): Promise<DemoHandle> {
  const renderer = new Renderer(canvas);
  const gl = renderer.gl;
  const camera = new PerspectiveCamera();
  camera.position = [0, 3, 8];
  camera.target = [0, 0.5, 0];
  camera.far = 1000;

  const { preset: initialPreset } = resolvePreset(gpuInfo(gl), options.tier);
  let applied = applyQuality(renderer, initialPreset, undefined, 3);

  const showcase = options.showcase === true;
  // Basic scene: a large floor. Showcase: a small island so the ocean can surround it.
  const floor: Mesh = createMesh(gl, planeGeometry(showcase ? 16 : 1000));
  const floorY = showcase ? 0.05 : 0;
  const cube: Mesh = createMesh(gl, boxGeometry(1, 1, 1));
  const farCubeModel = modelMatrix([0, 0.5, -2000], 0, 1); // beyond the far plane, so it is culled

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

  const floorModel = showcase ? modelMatrix([0, floorY, 0], 0, 1) : identity();
  const ocean: Ocean | undefined = showcase
    ? new Ocean(gl, { size: 1000, resolution: 160, horizonFade: [150, 500] })
    : undefined;
  const lantern: Mesh | undefined = showcase ? createMesh(gl, sphereGeometry(0.4, 16)) : undefined;
  const lanternModel = modelMatrix([2.5, 1.0, 0.5], 0, 1);
  const cubeModel = modelMatrix([0, 0.5, 0], 0.6, 1);

  // LOD props: a ring of spheres from 10 m to 470 m, each with three meshes of falling detail.
  const props: Prop[] = [];
  for (let i = 0; showcase && i < PROP_COUNT; i++) {
    const angle = (i / PROP_COUNT) * Math.PI * 2;
    const r = 10 + i * 20;
    const pos: Vec3 = [Math.cos(angle) * r, 0.6, Math.sin(angle) * r];
    props.push({
      pos,
      model: modelMatrix(pos, 0, 1),
      lods: [sphereGeometry(1.2, 32), sphereGeometry(1.2, 12), sphereGeometry(1.2, 5)].map((g) => createMesh(gl, g)),
      level: 0,
      color: [0.3 + 0.6 * ((i * 37) % 10) / 10, 0.4 + 0.5 * ((i * 53) % 10) / 10, 0.9 - 0.5 * ((i * 17) % 10) / 10],
    });
  }

  // Instanced vegetation. Capacity is the largest preset; the live count follows the preset.
  const grassMesh: InstancedMesh = createInstancedMesh(gl, boxGeometry(0.04, 0.5, 0.04), GRASS_CAPACITY);
  const grassMatrices = new Float32Array(GRASS_CAPACITY * 16);
  let grassCount = -1;
  function setGrassCount(count: number): void {
    if (count === grassCount) return;
    const blades = generateGrass({
      count,
      area: { width: showcase ? 14 : GRASS_AREA, depth: showcase ? 14 : GRASS_AREA },
      sampleHeight: () => floorY,
      seed: 7,
      minScale: 0.7,
      maxScale: 1.3,
    });
    blades.forEach((b, i) => {
      const m = modelMatrix([b.position.x, b.position.y + 0.25 * b.scale, b.position.z], b.yaw, b.scale);
      grassMatrices.set(m, i * 16);
    });
    setInstances(gl, grassMesh, grassMatrices, blades.length);
    grassCount = blades.length;
  }
  setGrassCount(showcase ? applied.grassInstances : 0);

  // Snowfall. The pool holds the largest budget; the live count follows maxParticles.
  const snowMesh: InstancedMesh = createInstancedMesh(gl, boxGeometry(1, 1, 1), SNOW_CAPACITY);
  const snowPos = new Float32Array(SNOW_CAPACITY * 3);
  const snowSpeed = new Float32Array(SNOW_CAPACITY);
  const snowMatrices = new Float32Array(SNOW_CAPACITY * 16);
  let seed = 12345;
  const rnd = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const respawnSnow = (i: number, anyHeight: boolean): void => {
    snowPos[i * 3] = (rnd() - 0.5) * 30;
    snowPos[i * 3 + 1] = anyHeight ? rnd() * 12 : 12;
    snowPos[i * 3 + 2] = (rnd() - 0.5) * 30;
    snowSpeed[i] = 1 + rnd() * 1.5;
  };
  for (let i = 0; i < SNOW_CAPACITY; i++) respawnSnow(i, true);
  let liveParticles = 0;
  function stepSnow(dt: number): void {
    const count = showcase ? applied.maxParticles : 0;
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      snowPos[o + 1] -= snowSpeed[i] * dt;
      snowPos[o] += 0.2 * dt;
      if (snowPos[o + 1] < 0) respawnSnow(i, false);
      const s = 0.03;
      const m = i * 16;
      snowMatrices[m + 0] = s; snowMatrices[m + 5] = s; snowMatrices[m + 10] = s; snowMatrices[m + 15] = 1;
      snowMatrices[m + 12] = snowPos[o];
      snowMatrices[m + 13] = snowPos[o + 1];
      snowMatrices[m + 14] = snowPos[o + 2];
    }
    setInstances(gl, snowMesh, snowMatrices, count);
    liveParticles = count;
  }

  let lodCounts = [0, 0, 0];
  let lastStats = { drawn: 0, culled: 0 };
  let time = 0;
  let disposed = false;

  // Text: drawn into the canvas. The string is rasterised to a 2D canvas, uploaded as a texture,
  // and blended as a screen-space quad after the frame is composed.
  const HUD_W = 1024, HUD_H = 64;
  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = HUD_W;
  hudCanvas.height = HUD_H;
  const hctx = hudCanvas.getContext("2d")!;
  const hudTex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, hudTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const hudProgram = createProgram(gl, `#version 300 es
uniform vec4 uRect; out vec2 vUv;
void main() {
  vec2 c = vec2(float(gl_VertexID == 1 || gl_VertexID == 4 || gl_VertexID == 5), float(gl_VertexID == 2 || gl_VertexID == 3 || gl_VertexID == 5));
  vUv = vec2(c.x, 1.0 - c.y);
  gl_Position = vec4((uRect.xy + c * uRect.zw) * 2.0 - 1.0, 0.0, 1.0);
}`, `#version 300 es
precision mediump float;
in vec2 vUv; uniform sampler2D uTex; out vec4 outColor;
void main() { outColor = texture(uTex, vUv); }`);
  const hudRect = gl.getUniformLocation(hudProgram, "uRect");
  const hudSampler = gl.getUniformLocation(hudProgram, "uTex");
  const hudVao = gl.createVertexArray()!;
  let hudDrawn = "";

  function hudText(): string {
    return `quality ${applied.tier} | scale ${applied.renderScale} | shadows ${applied.shadowMap ? "on" : "off"} | LOD ${lodCounts.join("/")} | grass ${grassCount} | snow ${liveParticles}`;
  }

  function uploadHudText(text: string): void {
    if (text === hudDrawn) return;
    hudDrawn = text;
    hctx.clearRect(0, 0, HUD_W, HUD_H);
    hctx.fillStyle = "rgba(0,0,0,0.55)";
    hctx.fillRect(0, 0, HUD_W, HUD_H);
    hctx.fillStyle = "#ffffff";
    hctx.font = "20px monospace";
    hctx.textBaseline = "middle";
    hctx.fillText(text, 16, HUD_H / 2);
    gl.bindTexture(gl.TEXTURE_2D, hudTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, hudCanvas);
  }

  // Draws the HUD quad over the finished frame. Called after endFrame, with depth off and blending on.
  function drawHud(): void {
    uploadHudText(hudText());
    const w = 0.6;
    const h = w * (HUD_H / HUD_W) * (canvas.width / Math.max(1, canvas.height));
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(hudProgram);
    gl.uniform4f(hudRect, 0.02, 1 - 0.02 - h, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, hudTex);
    gl.uniform1i(hudSampler, 0);
    gl.bindVertexArray(hudVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }

  function setQuality(tier: QualityTier): AppliedQuality {
    applied = applyQuality(renderer, PRESETS[tier], applied, 3);
    setGrassCount(showcase ? applied.grassInstances : 0);
    return applied;
  }

  function renderFrame(dt = 1 / 60): void {
    if (disposed) throw new Error("demo is disposed");
    time += dt;
    renderer.resize();
    stepSnow(dt);

    // Pick each prop's LOD from the camera distance.
    lodCounts = [0, 0, 0];
    const eye = camera.position;
    for (const p of props) {
      const dx = p.pos[0] - eye[0], dy = p.pos[1] - eye[1], dz = p.pos[2] - eye[2];
      p.level = lodIndex(applied.lodThresholds, Math.hypot(dx, dy, dz));
      lodCounts[Math.min(p.level, 2)]++;
    }

    // Shadow pass, before the colour pass. Shadows off means no map is bound.
    if (applied.shadowMap) {
      const lvp = lightViewProjection(light.direction, camera.target, SHADOW_HALF_EXTENT);
      const casters = [{ mesh: cube, model: cubeModel }, ...props.map((p) => ({ mesh: p.lods[p.level]!, model: p.model }))];
      applied.shadowMap.render(casters, lvp);
      renderer.setShadowMap(applied.shadowMap, lvp as Float32Array<ArrayBuffer>);
    } else {
      renderer.setShadowMap(undefined);
    }

    renderer.beginFrame(camera, light);
    renderer.drawMesh(floor, floorModel, { color: [0.85, 0.85, 0.85], texture: checker });
    if (ocean) ocean.update(time, camera.position[0], camera.position[2]);
    renderer.drawMesh(cube, cubeModel, { color: [0.9, 0.3, 0.2] });
    renderer.drawMesh(cube, farCubeModel, { color: [0, 1, 0] });
    for (const p of props) renderer.drawMesh(p.lods[p.level]!, p.model, { color: p.color });
    renderer.drawInstanced(grassMesh, { color: [0.25, 0.55, 0.2] });
    renderer.drawInstanced(snowMesh, { color: [0.95, 0.97, 1.0] });
    // Lantern before the ocean: the ocean switches the GL program, and drawMesh relies on the
    // renderer's program staying bound for the frame.
    if (lantern) renderer.drawMesh(lantern, lanternModel, { color: [1, 0.8, 0.4], emissive: [8, 5, 2] });
    if (ocean) {
      const toward = normalize([-light.direction[0], -light.direction[1], -light.direction[2]]);
      ocean.draw(camera.viewProjection, camera.position, toward, light.color, [0.72, 0.84, 0.92], [0.3, 0.5, 0.85]);
    }
    lastStats = renderer.endFrame();
    drawHud();
  }

  function readCenterPixel(): [number, number, number, number] {
    const px = new Uint8Array(4);
    gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0], px[1], px[2], px[3]];
  }

  return {
    renderer,
    camera,
    renderFrame,
    setQuality,
    quality: () => applied,
    readCenterPixel,
    stats: () => ({
      drawn: lastStats.drawn,
      culled: lastStats.culled,
      lodCounts: [...lodCounts],
      grass: grassCount,
      particles: liveParticles,
      shadows: applied.shadowMap !== undefined,
      tier: applied.tier,
    }),
    textureCacheSize: () => cache.size,
    hudText,
    dispose() {
      if (disposed) return;
      disposed = true;
      applied.shadowMap?.dispose();
      gl.deleteProgram(hudProgram);
      gl.deleteTexture(hudTex);
      gl.deleteVertexArray(hudVao);
      renderer.dispose();
    },
  };
}
