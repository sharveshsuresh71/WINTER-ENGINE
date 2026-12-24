// Third-person scene: terrain, grass, a character and a follow camera, drawn with the
// WebGL 2 renderer. Physics is supplied by the caller (see examples/third-person), so this
// file has no Jolt dependency. The character position comes in as world coordinates; the
// terrain and grass are drawn centred on the origin, the same as the physics heightfield.
import { Renderer, DirectionalLight } from "./renderer.js";
import { PerspectiveCamera } from "./camera.js";
import { boxGeometry } from "./geometry.js";
import { createMesh, Mesh, disposeMesh } from "./gl.js";
import { modelMatrix } from "./math.js";
import { HeightField } from "../game/terrain3d/index.js";
import { heightFieldToMesh, grassOnHeightField, applyPhantomCamera } from "../game/bridges.js";
import { CameraManager, PhantomCamera3D } from "../game/phantom-camera/index.js";
import type { GrassInstance } from "../game/godot-grass/index.js";

export interface HeroPose { position: [number, number, number]; yaw: number }

export interface ThirdPersonOptions {
  field: HeightField;
  grassCount?: number;
  grassSeed?: number;
  cameraDistance?: number;   // metres behind the hero
  cameraHeight?: number;     // metres above the hero's centre
}

export interface ThirdPersonScene {
  renderFrame(hero: HeroPose, dt: number): void;
  camera: PerspectiveCamera;
  stats(): { grass: number; drawCalls: number };
  /**
   * Draws one frame and reads the colour buffer in the same task. A screenshot taken later can come
   * back blank on some drivers, so this is the reliable way to check what was drawn.
   */
  frameStats(pose: HeroPose, dt: number): { total: number; sky: number; hero: number; grass: number; ground: number };
  /** Frees the GPU meshes and the renderer. Idempotent. The scene cannot render afterwards. */
  dispose(): void;
}

export function createThirdPersonScene(canvas: HTMLCanvasElement, opts: ThirdPersonOptions): ThirdPersonScene {
  const { field } = opts;
  const renderer = new Renderer(canvas);
  const gl = renderer.gl;
  const camera = new PerspectiveCamera();
  camera.fovy = Math.PI / 3;
  camera.far = 400;

  // Terrain and grass share one centring offset: the grid is centred on the origin.
  const hx = ((field.width - 1) * field.cellSize) / 2;
  const hz = ((field.depth - 1) * field.cellSize) / 2;
  const terrain: Mesh = createMesh(gl, heightFieldToMesh(field));
  const terrainModel = modelMatrix([-hx, 0, -hz], 0, 1);

  const grassData: GrassInstance[] = opts.grassCount
    ? grassOnHeightField(field, { count: opts.grassCount, seed: opts.grassSeed ?? 1, maxSlopeDegrees: 35 })
    : [];
  const blade: Mesh = createMesh(gl, boxGeometry(0.05, 0.6, 0.05));
  const bladeModels = grassData.map(g => modelMatrix(
    [g.position.x - hx, g.position.y + 0.3 * g.scale, g.position.z - hz], g.yaw, g.scale,
  ));

  const hero: Mesh = createMesh(gl, boxGeometry(0.6, 1.2, 0.6));

  const light: DirectionalLight = {
    direction: [-0.4, -1, -0.3],
    color: [0.95, 0.9, 0.82],
    ambient: [0.3, 0.32, 0.36],
  };

  // Phantom camera: follows a desired point behind the hero; the bridge looks at the head.
  const cameraManager = new CameraManager();
  const phantom = new PhantomCamera3D();
  phantom.smoothing = 6;
  cameraManager.add(phantom);
  const distance = opts.cameraDistance ?? 6;
  const height = opts.cameraHeight ?? 2.2;

  let drawCalls = 0;
  let disposed = false;
  const meshes: Mesh[] = [terrain, blade, hero];
  function renderFrame(pose: HeroPose, dt: number): void {
    if (disposed) throw new Error("third-person scene is disposed");
    renderer.resize();
    camera.aspect = canvas.width / Math.max(1, canvas.height);
    const [hxp, hyp, hzp] = pose.position;

    // Desired camera point: behind the hero along its facing direction.
    const behind = {
      x: hxp - Math.sin(pose.yaw) * distance,
      y: hyp + height,
      z: hzp - Math.cos(pose.yaw) * distance,
    };
    applyPhantomCamera(cameraManager, camera, behind, dt, { x: hxp, y: hyp + 1.0, z: hzp });

    renderer.beginFrame(camera, light);
    drawCalls = 0;
    renderer.drawMesh(terrain, terrainModel, { color: [0.45, 0.6, 0.35] });
    drawCalls++;
    for (const m of bladeModels) {
      renderer.drawMesh(blade, m, { color: [0.25, 0.55, 0.2] });
      drawCalls++;
    }
    renderer.drawMesh(hero, modelMatrix([hxp, hyp, hzp], pose.yaw, 1), { color: [0.9, 0.35, 0.2] });
    drawCalls++;
    renderer.endFrame();
  }

  return {
    renderFrame,
    frameStats(pose: HeroPose, dt: number) {
      renderFrame(pose, dt);
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      // Classes by colour: sky is the renderer clear colour (0.52, 0.72, 0.9); the hero box is red-brown;
      // grass blades are green and darker than the terrain; everything else is terrain.
      let sky = 0, hero = 0, grass = 0, ground = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!;
        if (Math.abs(r - 133) < 6 && Math.abs(g - 184) < 6 && Math.abs(b - 230) < 6) sky++;
        else if (r > 110 && r > g + 30 && r > b + 30) hero++;
        else if (g > r + 20 && g > b + 20) grass++;
        else ground++;
      }
      return { total: w * h, sky, hero, grass, ground };
    },
    camera,
    stats: () => ({ grass: grassData.length, drawCalls }),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) disposeMesh(gl, m);
      renderer.dispose();
    },
  };
}
