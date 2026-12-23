// WebGL 2 forward renderer: depth-tested meshes, one directional light, optional texture,
// frustum culling per mesh. Model matrices must be rigid or uniformly scaled so the
// model matrix can be used for normals.
import { Mat4, Vec3, normalize } from "./math.js";
import { PerspectiveCamera, aabbInFrustum } from "./camera.js";
import { Mesh, createProgram } from "./gl.js";

export interface Material {
  color: [number, number, number];
  texture?: WebGLTexture | null;
}

export interface DirectionalLight {
  direction: Vec3; // direction the light travels (from the light toward the scene)
  color: [number, number, number];
  ambient: [number, number, number];
}

export interface FrameStats {
  drawn: number;
  culled: number;
}

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform mat4 uModel;
uniform mat4 uViewProjection;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vNormal = mat3(uModel) * aNormal;
  vUv = aUv;
  gl_Position = uViewProjection * uModel * vec4(aPosition, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUv;
uniform vec3 uColor;
uniform sampler2D uTexture;
uniform bool uUseTexture;
uniform vec3 uLightToward;   // unit vector pointing from the surface toward the light
uniform vec3 uLightColor;
uniform vec3 uAmbient;
out vec4 outColor;
void main() {
  vec3 base = uColor;
  if (uUseTexture) base *= texture(uTexture, vUv).rgb;
  float ndl = max(dot(normalize(vNormal), uLightToward), 0.0);
  vec3 lit = base * (uAmbient + uLightColor * ndl);
  outColor = vec4(lit, 1.0);
}`;

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  private program: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null>;
  private defaultTexture: WebGLTexture;
  private stats: FrameStats = { drawn: 0, culled: 0 };
  private clearColor: [number, number, number, number] = [0.52, 0.72, 0.9, 1];

  constructor(canvas: HTMLCanvasElement, options: { antialias?: boolean } = {}) {
    const gl = canvas.getContext("webgl2", { antialias: options.antialias ?? true, depth: true });
    if (!gl) throw new Error("WebGL 2 is not available in this browser or GPU driver.");
    this.gl = gl;
    this.canvas = canvas;
    this.program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    this.uniforms = {};
    for (const name of ["uModel", "uViewProjection", "uColor", "uTexture", "uUseTexture", "uLightToward", "uLightColor", "uAmbient"]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
    const white = gl.createTexture();
    if (!white) throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.defaultTexture = white;
    gl.enable(gl.DEPTH_TEST);
    this.resize();
  }

  // Matches the backing store to the CSS size and device pixel ratio. Returns true if it changed.
  resize(): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width === w && this.canvas.height === h) return false;
    this.canvas.width = w;
    this.canvas.height = h;
    this.gl.viewport(0, 0, w, h);
    return true;
  }

  setClearColor(r: number, g: number, b: number, a = 1): void {
    this.clearColor = [r, g, b, a];
  }

  // Clears and sets per-frame state. Call before any drawMesh for a frame.
  beginFrame(camera: PerspectiveCamera, light: DirectionalLight): void {
    const gl = this.gl;
    camera.aspect = this.canvas.width / Math.max(1, this.canvas.height);
    camera.update();
    gl.clearColor(...this.clearColor);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    const toward = normalize([-light.direction[0], -light.direction[1], -light.direction[2]]);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection, false, camera.viewProjection);
    gl.uniform3f(this.uniforms.uLightToward, toward[0], toward[1], toward[2]);
    gl.uniform3f(this.uniforms.uLightColor, ...light.color);
    gl.uniform3f(this.uniforms.uAmbient, ...light.ambient);
    gl.uniform1i(this.uniforms.uTexture, 0);
    this.stats = { drawn: 0, culled: 0 };
    this.frustumPlanes = camera.planes;
  }

  private frustumPlanes: PerspectiveCamera["planes"] = [];

  // Draws a mesh unless its transformed bounds lie fully outside the frustum.
  drawMesh(mesh: Mesh, model: Mat4, material: Material): boolean {
    const visible = aabbInFrustum(this.frustumPlanes, ...transformedBounds(model, mesh.min, mesh.max));
    if (!visible) {
      this.stats.culled++;
      return false;
    }
    const gl = this.gl;
    gl.uniformMatrix4fv(this.uniforms.uModel, false, model);
    gl.uniform3f(this.uniforms.uColor, ...material.color);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, material.texture ?? this.defaultTexture);
    gl.uniform1i(this.uniforms.uUseTexture, material.texture ? 1 : 0);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.indexCount, mesh.indexType, 0);
    gl.bindVertexArray(null);
    this.stats.drawn++;
    return true;
  }

  endFrame(): FrameStats {
    return { ...this.stats };
  }
}

// World-space AABB of a local-space box under a model matrix.
function transformedBounds(m: Mat4, min: Vec3, max: Vec3): [Vec3, Vec3] {
  const outMin: Vec3 = [Infinity, Infinity, Infinity];
  const outMax: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p: Vec3 = [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
    const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
    const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
    const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
    outMin[0] = Math.min(outMin[0], x); outMax[0] = Math.max(outMax[0], x);
    outMin[1] = Math.min(outMin[1], y); outMax[1] = Math.max(outMax[1], y);
    outMin[2] = Math.min(outMin[2], z); outMax[2] = Math.max(outMax[2], z);
  }
  return [outMin, outMax];
}
