import { bindProgram } from "./gl-state.js";
// Volumetric cloud layer for the WebGL 2 renderer. A full-screen pass raymarches each pixel's view
// ray through a horizontal slab [baseY, topY] and accumulates Beer's-law absorption with a
// Henyey-Greenstein sun phase. Density is procedural (hashed value-noise fBm), so no 3D textures
// are needed. Draw it after the clear and before opaque geometry, with depth writes off:
// clouds sit in the sky and opaque objects are drawn over them.
// Approach follows the raymarch-in-a-slab method used by SunshineClouds2 (MIT, Ethan Truong),
// reimplemented here from the technique rather than copied from its shaders.
import { Vec3 } from "./math.js";

export interface CloudOptions {
  baseY?: number;        // slab bottom, metres
  topY?: number;         // slab top, metres
  coverage?: number;     // 0..1, higher is more cloud
  density?: number;      // extinction multiplier
  steps?: number;        // raymarch steps (max 128)
  wind?: [number, number]; // drift per second, metres
  maxDistance?: number;  // how far the ray is marched
}

const VS = `#version 300 es
out vec2 vNdc;
void main() {
  // One oversized triangle covers the screen.
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vNdc = p * 2.0 - 1.0;
  gl_Position = vec4(vNdc, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uTanHalfFovy;
uniform float uAspect;
uniform vec3 uSunToward;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform float uBaseY;
uniform float uTopY;
uniform float uCoverage;
uniform float uDensity;
uniform float uTime;
uniform vec2 uWind;
uniform float uMaxDist;
uniform int uSteps;
out vec4 outColor;

float hash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash3(i), n100 = hash3(i + vec3(1,0,0)), n010 = hash3(i + vec3(0,1,0)), n110 = hash3(i + vec3(1,1,0));
  float n001 = hash3(i + vec3(0,0,1)), n101 = hash3(i + vec3(1,0,1)), n011 = hash3(i + vec3(0,1,1)), n111 = hash3(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
             mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
// Density in the slab: fBm shaped by a vertical profile that fades at both faces.
float density(vec3 p) {
  float h = (p.y - uBaseY) / (uTopY - uBaseY);
  float profile = smoothstep(0.0, 0.15, h) * smoothstep(1.0, 0.6, h);
  vec3 q = vec3(p.x + uTime * uWind.x, p.y, p.z + uTime * uWind.y) * 0.0045;
  float n = fbm(q);
  return max(0.0, n - (1.0 - uCoverage)) * profile * uDensity;
}
float henyeyGreenstein(float g, float cosTheta) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159 * pow(max(1e-3, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}
void main() {
  vec3 dir = normalize(uForward + vNdc.x * uAspect * uTanHalfFovy * uRight + vNdc.y * uTanHalfFovy * uUp);
  // Slab intersection.
  if (abs(dir.y) < 1e-4) { outColor = vec4(0.0); return; }
  float t0 = (uBaseY - uEye.y) / dir.y;
  float t1 = (uTopY - uEye.y) / dir.y;
  float tEnter = max(0.0, min(t0, t1));
  float tExit = min(uMaxDist, max(t0, t1));
  if (tExit <= tEnter) { outColor = vec4(0.0); return; }
  float stepLen = (tExit - tEnter) / float(uSteps);
  // Per-pixel jitter hides banding.
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float t = tEnter + stepLen * jitter;
  float transmittance = 1.0;
  vec3 scattered = vec3(0.0);
  float cosSun = dot(dir, uSunToward);
  float phase = henyeyGreenstein(0.55, cosSun) * 4.0 * 3.14159 * 0.25 + 0.2;
  for (int i = 0; i < 128; i++) {
    if (i >= uSteps) break;
    vec3 p = uEye + dir * t;
    float d = density(p);
    if (d > 1e-4) {
      float sigma = d * stepLen;
      // Light marching is replaced by a cheap height term and a powder term (dark edges ring).
      float h = clamp((p.y - uBaseY) / (uTopY - uBaseY), 0.0, 1.0);
      float powder = 1.0 - exp(-d * 2.0);
      vec3 lightIn = uSunColor * (0.6 + phase) * powder * (0.8 + 0.6 * h);
      scattered += transmittance * lightIn * sigma;
      transmittance *= exp(-sigma);
      if (transmittance < 0.02) break;
    }
    t += stepLen;
  }
  float alpha = 1.0 - transmittance;
  vec3 ambient = uSkyColor * alpha * 0.7;
  // Premultiplied output: blend function is ONE, ONE_MINUS_SRC_ALPHA.
  outColor = vec4(scattered + ambient, alpha);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("createShader failed");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Cloud shader compile failed: ${gl.getShaderInfoLog(s)}`);
  return s;
}

export class CloudLayer {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  readonly options: Required<CloudOptions>;
  private time = 0;

  constructor(gl: WebGL2RenderingContext, options: CloudOptions = {}) {
    this.gl = gl;
    this.options = {
      baseY: options.baseY ?? 300,
      topY: options.topY ?? 700,
      coverage: options.coverage ?? 0.5,
      density: options.density ?? 0.04,
      steps: Math.min(128, Math.max(8, options.steps ?? 48)),
      wind: options.wind ?? [4, 1],
      maxDistance: options.maxDistance ?? 4000,
    };
    if (this.options.topY <= this.options.baseY) throw new RangeError("topY must be above baseY");
    this.program = gl.createProgram() as WebGLProgram;
    gl.attachShader(this.program, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(this.program, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(`Cloud link failed: ${gl.getProgramInfoLog(this.program)}`);
    for (const name of ["uEye", "uForward", "uRight", "uUp", "uTanHalfFovy", "uAspect", "uSunToward", "uSunColor", "uSkyColor",
      "uBaseY", "uTopY", "uCoverage", "uDensity", "uTime", "uWind", "uMaxDist", "uSteps"]) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }
    this.vao = gl.createVertexArray()!;
  }

  // Advances the cloud animation clock.
  update(dt: number): void {
    this.time += Math.max(0, dt);
  }

  // Draws the layer. camera: eye, unit forward/right/up, vertical fov (radians), aspect ratio.
  draw(camera: { eye: Vec3; forward: Vec3; right: Vec3; up: Vec3; fovy: number; aspect: number },
       sunDirection: Vec3, sunColor: Vec3, skyColor: Vec3): void {
    const gl = this.gl, o = this.options;
    const sl = Math.hypot(sunDirection[0], sunDirection[1], sunDirection[2]) || 1;
    const restoreProgram = bindProgram(gl, this.program);
    gl.uniform3f(this.uniforms.uEye, ...camera.eye);
    gl.uniform3f(this.uniforms.uForward, ...camera.forward);
    gl.uniform3f(this.uniforms.uRight, ...camera.right);
    gl.uniform3f(this.uniforms.uUp, ...camera.up);
    gl.uniform1f(this.uniforms.uTanHalfFovy, Math.tan(camera.fovy / 2));
    gl.uniform1f(this.uniforms.uAspect, camera.aspect);
    gl.uniform3f(this.uniforms.uSunToward, -sunDirection[0] / sl, -sunDirection[1] / sl, -sunDirection[2] / sl);
    gl.uniform3f(this.uniforms.uSunColor, ...sunColor);
    gl.uniform3f(this.uniforms.uSkyColor, ...skyColor);
    gl.uniform1f(this.uniforms.uBaseY, o.baseY);
    gl.uniform1f(this.uniforms.uTopY, o.topY);
    gl.uniform1f(this.uniforms.uCoverage, o.coverage);
    gl.uniform1f(this.uniforms.uDensity, o.density);
    gl.uniform1f(this.uniforms.uTime, this.time);
    gl.uniform2f(this.uniforms.uWind, o.wind[0], o.wind[1]);
    gl.uniform1f(this.uniforms.uMaxDist, o.maxDistance);
    gl.uniform1i(this.uniforms.uSteps, o.steps);

    const depthWas = gl.isEnabled(gl.DEPTH_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    if (depthWas) gl.enable(gl.DEPTH_TEST);
    restoreProgram();
  }
}
