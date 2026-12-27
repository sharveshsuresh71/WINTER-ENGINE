import { bindProgram } from "./gl-state.js";
// Ocean surface for the WebGL 2 renderer. Gerstner (sum-of-sines) waves are evaluated on the CPU
// for each grid vertex every frame, so the surface moves for real and its normals come from the
// same wave model. The grid recentres on the eye in steps, so it follows the camera.
// Shading: Fresnel blend between water body and sky reflection, Blinn sun highlight, and foam where
// the surface folds (Jacobian below a threshold). Wave maths follows Gerstner / GPU Gems ch. 1.
import { Mat4, Vec3 } from "./math.js";

export interface GerstnerWave {
  direction: [number, number]; // unit-length horizontal direction
  wavelength: number;          // metres
  amplitude: number;           // metres
  steepness: number;           // 0..1; sum over waves must stay <= 1 to avoid self-intersection
}

export interface OceanOptions {
  size?: number;               // metres across
  resolution?: number;         // vertices per side (max 255 so indices stay 16-bit)
  waves?: GerstnerWave[];
  waterColor?: [number, number, number];
  foamColor?: [number, number, number];
  gravity?: number;
  /** Sun glitter strength on the water (default 1.5). Values above 1 feed the HDR bloom pass. */
  glitter?: number;
  /** Distance range (m from the eye) over which the surface fades into the horizon colour. Off by default. */
  horizonFade?: [number, number];
}

export const DEFAULT_WAVES: GerstnerWave[] = [
  { direction: [1, 0.2], wavelength: 60, amplitude: 1.1, steepness: 0.35 },
  { direction: [0.6, 0.8], wavelength: 27, amplitude: 0.55, steepness: 0.3 },
  { direction: [-0.3, 0.9], wavelength: 13, amplitude: 0.22, steepness: 0.25 },
];

const VS = `#version 300 es
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aFoam;
uniform mat4 uViewProjection;
out vec3 vWorld;
out vec3 vNormal;
out float vFoam;
void main() {
  vWorld = aPosition;
  vNormal = aNormal;
  vFoam = aFoam;
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in float vFoam;
uniform vec3 uEye;
uniform vec3 uSunToward;      // unit vector from the surface toward the sun
uniform vec3 uSunColor;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyZenith;
uniform vec3 uWaterColor;
uniform vec3 uFoamColor;
uniform float uGlitter;
uniform float uFadeNear;
uniform float uFadeFar;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uEye - vWorld);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.6, max(R.y, 0.0)));
  vec3 H = normalize(V + uSunToward);
  float spec = pow(max(dot(N, H), 0.0), 256.0);
  float diffuse = max(dot(N, uSunToward), 0.0);
  vec3 body = uWaterColor * (0.25 + 0.75 * diffuse) * uSunColor;
  vec3 col = mix(body, sky, fresnel) + uSunColor * spec * uGlitter;
  col = mix(col, uFoamColor, clamp(vFoam, 0.0, 1.0) * 0.85);
  float fade = uFadeFar > uFadeNear ? smoothstep(uFadeNear, uFadeFar, length(uEye - vWorld)) : 0.0;
  col = mix(col, uSkyHorizon, fade);
  outColor = vec4(col, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("createShader failed");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(s)}`);
  return s;
}

export class Ocean {
  readonly size: number;
  readonly resolution: number;
  readonly waves: GerstnerWave[];
  waterColor: [number, number, number];
  foamColor: [number, number, number];
  private gravity: number;
  /** Sun glitter strength. */
  glitter: number;
  /** Horizon fade range in metres from the eye; [0, 0] disables it. */
  horizonFade: [number, number];
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private posBuf: WebGLBuffer;
  private normBuf: WebGLBuffer;
  private foamBuf: WebGLBuffer;
  private indexCount: number;
  private restX: Float32Array;   // rest-position grid, world XZ
  private restZ: Float32Array;
  private positions: Float32Array;
  private normals: Float32Array;
  private foam: Float32Array;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private originX = 0;
  private originZ = 0;
  private tileStep: number;

  constructor(gl: WebGL2RenderingContext, options: OceanOptions = {}) {
    this.gl = gl;
    this.size = options.size ?? 400;
    this.resolution = Math.min(255, Math.max(2, options.resolution ?? 128));
    this.waves = options.waves ?? DEFAULT_WAVES.map(w => ({ ...w }));
    this.waterColor = options.waterColor ?? [0.02, 0.2, 0.3];
    this.foamColor = options.foamColor ?? [0.9, 0.95, 1.0];
    this.gravity = options.gravity ?? 9.81;
    this.glitter = options.glitter ?? 1.5;
    this.horizonFade = options.horizonFade ?? [0, 0];
    const total = this.waves.reduce((s, w) => s + w.steepness, 0);
    if (total > 1) throw new RangeError(`wave steepness sums to ${total.toFixed(2)}; must be <= 1`);
    for (const w of this.waves) {
      const len = Math.hypot(w.direction[0], w.direction[1]);
      if (len < 1e-9) throw new RangeError("wave direction must be non-zero");
      w.direction = [w.direction[0] / len, w.direction[1] / len];
      if (w.wavelength <= 0) throw new RangeError("wavelength must be positive");
    }

    const n = this.resolution;
    this.tileStep = this.size / (n - 1);
    this.restX = new Float32Array(n * n);
    this.restZ = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      this.restX[j * n + i] = -this.size / 2 + i * this.tileStep;
      this.restZ[j * n + i] = -this.size / 2 + j * this.tileStep;
    }
    this.positions = new Float32Array(n * n * 3);
    this.normals = new Float32Array(n * n * 3);
    this.foam = new Float32Array(n * n);

    const idx = new Uint16Array((n - 1) * (n - 1) * 6);
    let k = 0;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.set([a, c, b, b, c, d], k);
      k += 6;
    }
    this.indexCount = idx.length;

    this.program = gl.createProgram() as WebGLProgram;
    gl.attachShader(this.program, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(this.program, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(`Ocean link failed: ${gl.getProgramInfoLog(this.program)}`);
    for (const name of ["uViewProjection", "uEye", "uSunToward", "uSunColor", "uSkyHorizon", "uSkyZenith", "uWaterColor", "uFoamColor", "uGlitter", "uFadeNear", "uFadeFar"]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.posBuf = this.makeBuffer(gl, 0, 3, this.positions.byteLength);
    this.normBuf = this.makeBuffer(gl, 1, 3, this.normals.byteLength);
    this.foamBuf = this.makeBuffer(gl, 2, 1, this.foam.byteLength);
    const ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.update(0, 0, 0);
  }

  private makeBuffer(gl: WebGL2RenderingContext, loc: number, comps: number, bytes: number): WebGLBuffer {
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, comps, gl.FLOAT, false, 0, 0);
    return b;
  }

  // Evaluates the waves at time t (seconds) for a grid centred on (eyeX, eyeZ), snapped to the tile
  // step so vertices do not shimmer as the camera moves. Uploads to the GPU.
  update(t: number, eyeX: number, eyeZ: number): void {
    const n = this.resolution;
    const snapX = Math.round(eyeX / this.tileStep) * this.tileStep;
    const snapZ = Math.round(eyeZ / this.tileStep) * this.tileStep;
    this.originX = snapX;
    this.originZ = snapZ;
    const g = this.gravity;

    for (let v = 0; v < n * n; v++) {
      const x0 = this.restX[v]! + snapX, z0 = this.restZ[v]! + snapZ;
      let px = x0, py = 0, pz = z0;
      // Partial derivatives for the normal: T = dP/dx, B = dP/dz.
      let tx = 1, ty = 0, tz = 0, bx = 0, by = 0, bz = 1;
      let dxx = 1, dzz = 1, dxz = 0; // Jacobian pieces for foam
      for (const w of this.waves) {
        const k = (2 * Math.PI) / w.wavelength;
        const omega = Math.sqrt(g * k); // deep-water dispersion relation
        const dx = w.direction[0], dz = w.direction[1];
        const phase = k * (dx * x0 + dz * z0) - omega * t;
        const s = Math.sin(phase), co = Math.cos(phase);
        const A = w.amplitude, Q = w.steepness;
        px += Q * A * dx * co;
        pz += Q * A * dz * co;
        py += A * s;
        const WA = k * A;
        tx -= Q * dx * dx * WA * s;  ty += dx * WA * co;  tz -= Q * dx * dz * WA * s;
        bx -= Q * dx * dz * WA * s;  by += dz * WA * co;  bz -= Q * dz * dz * WA * s;
        dxx -= Q * dx * dx * WA * s; dzz -= Q * dz * dz * WA * s; dxz -= Q * dx * dz * WA * s;
      }
      // N = normalize(cross(B, T))
      let nx = by * tz - bz * ty, ny = bz * tx - bx * tz, nz = bx * ty - by * tx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      this.positions[v * 3] = px; this.positions[v * 3 + 1] = py; this.positions[v * 3 + 2] = pz;
      this.normals[v * 3] = nx; this.normals[v * 3 + 1] = ny; this.normals[v * 3 + 2] = nz;
      // Folding: a Jacobian near zero or below means the surface is compressing; foam there.
      const J = dxx * dzz - dxz * dxz;
      this.foam[v] = Math.min(1, Math.max(0, (0.6 - J) * 2.5));
    }
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.positions);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.normBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.normals);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.foamBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.foam);
    gl.bindVertexArray(null);
  }

  draw(viewProjection: Mat4, eye: Vec3, sunDirection: Vec3, sunColor: Vec3, skyHorizon: Vec3, skyZenith: Vec3): void {
    const gl = this.gl;
    const sl = Math.hypot(sunDirection[0], sunDirection[1], sunDirection[2]) || 1;
    const toSun: Vec3 = [-sunDirection[0] / sl, -sunDirection[1] / sl, -sunDirection[2] / sl];
    const restoreProgram = bindProgram(gl, this.program);
    gl.uniformMatrix4fv(this.uniforms.uViewProjection, false, viewProjection);
    gl.uniform3f(this.uniforms.uEye, ...eye);
    gl.uniform3f(this.uniforms.uSunToward, ...toSun);
    gl.uniform3f(this.uniforms.uSunColor, ...sunColor);
    gl.uniform3f(this.uniforms.uSkyHorizon, ...skyHorizon);
    gl.uniform3f(this.uniforms.uSkyZenith, ...skyZenith);
    gl.uniform3f(this.uniforms.uWaterColor, ...this.waterColor);
    gl.uniform3f(this.uniforms.uFoamColor, ...this.foamColor);
    gl.uniform1f(this.uniforms.uGlitter, this.glitter);
    gl.uniform1f(this.uniforms.uFadeNear, this.horizonFade[0]);
    gl.uniform1f(this.uniforms.uFadeFar, this.horizonFade[1]);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    restoreProgram();
  }

  // Height of the surface at the rest position nearest to (x, z) at the last update; for buoyancy and tests.
  heightAt(x: number, z: number): number {
    const n = this.resolution;
    const i = Math.min(n - 1, Math.max(0, Math.round((x - this.originX + this.size / 2) / this.tileStep)));
    const j = Math.min(n - 1, Math.max(0, Math.round((z - this.originZ + this.size / 2) / this.tileStep)));
    return this.positions[(j * n + i) * 3 + 1]!;
  }
}
