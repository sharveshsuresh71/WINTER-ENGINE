// Post-processing for the WebGL 2 renderer.
//
// When enabled, the scene is drawn into an HDR target (RGBA16F when EXT_color_buffer_float is
// available, otherwise RGBA8). After the scene pass, this module:
//   1. resolves the multisampled target (MSAA) and the depth buffer,
//   2. computes screen-space ambient occlusion (SSAO) at half resolution from the depth buffer,
//      then blurs it,
//   3. extracts bright pixels and blurs them (bloom) at half resolution,
//   4. composites: AO multiply, bloom add, exposure, ACES filmic tone map, sRGB encode.
//
// It is opt-in (Renderer.setPostProcess). Without it, the renderer keeps its original inline
// Reinhard tone map, so existing output does not change.
import type { Mat4 } from "./math.js";

export interface PostSettings {
  bloom: boolean;
  ssao: boolean;
  /** Tone mapping mode: 0 = none, 1 = reinhard, 2 = aces. Default 2. */
  tonemapMode?: number;
  /** Linear exposure multiplier applied before tone mapping. Default 1. */
  exposure?: number;
  /** Bloom add-back strength. Default 0.6. */
  bloomStrength?: number;
  /** Linear HDR luminance above which pixels bloom. Default 1. */
  bloomThreshold?: number;
  /** SSAO sampling radius in view-space metres. Default 0.5. */
  aoRadius?: number;
  /** 0 = no AO, 1 = full AO. Default 1. */
  aoStrength?: number;
}

export interface PostCameraInfo {
  projection: Mat4;
  fovy: number;
  aspect: number;
  near: number;
  far: number;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const AO_FS = `#version 300 es
precision highp float;
uniform sampler2D uDepth;
uniform mat4 uProjection;
uniform vec2 uSize;
uniform vec2 uTanHalf;     // (tan(fovy/2) * aspect, tan(fovy/2))
uniform vec2 uNearFar;
uniform float uRadius;
uniform float uBias;
out float outAo;
vec3 viewPos(vec2 uv) {
  float zn = 2.0 * texture(uDepth, uv).r - 1.0;
  float ze = -2.0 * uNearFar.x * uNearFar.y / ((uNearFar.y + uNearFar.x) - (uNearFar.y - uNearFar.x) * zn);
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc * uTanHalf * (-ze), ze);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  if (texture(uDepth, uv).r >= 1.0) { outAo = 1.0; return; }
  vec3 P = viewPos(uv);
  vec3 N = normalize(cross(dFdx(P), dFdy(P)));   // view-space normal, facing the camera
  float ang = hash(gl_FragCoord.xy) * 6.2831853;
  vec3 rnd = vec3(cos(ang), sin(ang), 0.0);
  vec3 T = normalize(rnd - N * dot(rnd, N));
  vec3 B = cross(N, T);
  float occ = 0.0;
  const int K = 16;
  for (int i = 0; i < K; i++) {
    float fi = float(i) + 0.5;
    float ct = 1.0 - fi / float(K);
    float st = sqrt(max(0.0, 1.0 - ct * ct));
    float phi = fi * 2.39996323;                  // golden-angle spiral over the hemisphere
    vec3 dir = T * (cos(phi) * st) + B * (sin(phi) * st) + N * ct;
    float s = mix(0.15, 1.0, (fi / float(K)) * (fi / float(K)));
    vec3 S = P + dir * uRadius * s;
    vec4 clip = uProjection * vec4(S, 1.0);
    vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
    if (suv.x <= 0.0 || suv.y <= 0.0 || suv.x >= 1.0 || suv.y >= 1.0) continue;
    float sceneZ = viewPos(suv).z;
    float range = smoothstep(0.0, 1.0, uRadius / max(abs(P.z - sceneZ), 1e-4));
    occ += (sceneZ >= S.z + uBias ? 1.0 : 0.0) * range;
  }
  outAo = 1.0 - occ / float(K);
}`;

const AO_BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec2 uTexel;
out float outValue;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float s = 0.0;
  for (int x = -2; x < 2; x++)
    for (int y = -2; y < 2; y++)
      s += texture(uSrc, uv + (vec2(float(x), float(y)) + 0.5) * uTexel).r;
  outValue = s / 16.0;
}`;

const BRIGHT_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec2 uTexel;       // source texel size
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 c = (texture(uSrc, uv + uTexel * vec2(-0.5, -0.5)).rgb
          + texture(uSrc, uv + uTexel * vec2( 0.5, -0.5)).rgb
          + texture(uSrc, uv + uTexel * vec2(-0.5,  0.5)).rgb
          + texture(uSrc, uv + uTexel * vec2( 0.5,  0.5)).rgb) * 0.25;
  float l = max(c.r, max(c.g, c.b));
  float w = max(l - uThreshold, 0.0) / max(l, 1e-4);
  outColor = vec4(c * w, 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec2 uDir;         // texel step along the blur direction
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 r = texture(uSrc, uv).rgb * 0.2270270;
  r += (texture(uSrc, uv + uDir).rgb + texture(uSrc, uv - uDir).rgb) * 0.1945946;
  r += (texture(uSrc, uv + uDir * 2.0).rgb + texture(uSrc, uv - uDir * 2.0).rgb) * 0.1216216;
  r += (texture(uSrc, uv + uDir * 3.0).rgb + texture(uSrc, uv - uDir * 3.0).rgb) * 0.0540541;
  r += (texture(uSrc, uv + uDir * 4.0).rgb + texture(uSrc, uv - uDir * 4.0).rgb) * 0.0162162;
  outColor = vec4(r, 1.0);
}`;

const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uAo;
uniform sampler2D uBloom;
uniform vec2 uSize;
uniform float uUseAo;
uniform float uAoStrength;
uniform float uUseBloom;
uniform float uBloomStrength;
uniform float uExposure;
uniform float uTonemapMode;  // 0 = none, 1 = reinhard, 2 = aces
out vec4 outColor;
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 reinhard(vec3 x) {
  return x / (1.0 + x);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 c = texture(uScene, uv).rgb;
  if (uUseAo > 0.5) c *= mix(1.0, texture(uAo, uv).r, uAoStrength);
  if (uUseBloom > 0.5) c += texture(uBloom, uv).rgb * uBloomStrength;
  c *= uExposure;
  if (uTonemapMode == 1.0) c = reinhard(c);
  else if (uTonemapMode == 2.0) c = aces(c);
  // mode 0 = none: no tone mapping applied
  outColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("createShader failed");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) ?? "(no log)";
    gl.deleteShader(s);
    throw new Error(`Post shader compile failed:\n${log}`);
  }
  return s;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram();
  if (!p) throw new Error("createProgram failed");
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p) ?? "(no log)";
    gl.deleteProgram(p);
    throw new Error(`Post program link failed:\n${log}`);
  }
  return p;
}

type Locs = Record<string, WebGLUniformLocation | null>;

function locate(gl: WebGL2RenderingContext, p: WebGLProgram, names: string[]): Locs {
  const out: Locs = {};
  for (const n of names) out[n] = gl.getUniformLocation(p, n);
  return out;
}

function checkComplete(gl: WebGL2RenderingContext, what: string): void {
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`${what} framebuffer incomplete: ${status}`);
}

export class PostProcess {
  readonly gl: WebGL2RenderingContext;
  /** True when the scene target uses 16-bit float colour (values above 1 survive). */
  readonly hdr: boolean;
  /** MSAA sample count of the scene target (0 when multisampling is off). */
  readonly samples: number;

  private readonly colorInternal: number;
  private readonly colorType: number;
  private readonly vao: WebGLVertexArrayObject;
  private readonly aoProg: WebGLProgram;
  private readonly aoBlurProg: WebGLProgram;
  private readonly brightProg: WebGLProgram;
  private readonly blurProg: WebGLProgram;
  private readonly compositeProg: WebGLProgram;
  private readonly aoLoc: Locs;
  private readonly aoBlurLoc: Locs;
  private readonly brightLoc: Locs;
  private readonly blurLoc: Locs;
  private readonly compositeLoc: Locs;

  // Full-resolution scene target. With MSAA the draws go to msaaFbo and are resolved into colorFbo / depthFbo.
  private sceneFbo!: WebGLFramebuffer;
  private colorFbo!: WebGLFramebuffer;
  private colorTex!: WebGLTexture;
  private depthTex!: WebGLTexture;
  private depthFbo?: WebGLFramebuffer;
  private msaaFbo?: WebGLFramebuffer;
  private msaaColor?: WebGLRenderbuffer;
  private msaaDepth?: WebGLRenderbuffer;
  private ao!: Target;
  private aoBlur!: Target;
  private bloomA!: Target;
  private bloomB!: Target;
  private w = 0;
  private h = 0;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext, options: { samples?: number } = {}) {
    this.gl = gl;
    const ext = gl.getExtension("EXT_color_buffer_float");
    this.hdr = !!ext;
    this.colorInternal = ext ? gl.RGBA16F : gl.RGBA8;
    this.colorType = ext ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES)) || 0;
    const want = options.samples ?? 4;
    this.samples = want >= 2 && maxSamples >= 2 ? Math.min(want, maxSamples) : 0;

    this.vao = gl.createVertexArray()!;
    this.aoProg = link(gl, FULLSCREEN_VS, AO_FS);
    this.aoBlurProg = link(gl, FULLSCREEN_VS, AO_BLUR_FS);
    this.brightProg = link(gl, FULLSCREEN_VS, BRIGHT_FS);
    this.blurProg = link(gl, FULLSCREEN_VS, BLUR_FS);
    this.compositeProg = link(gl, FULLSCREEN_VS, COMPOSITE_FS);
    this.aoLoc = locate(gl, this.aoProg, ["uDepth", "uProjection", "uSize", "uTanHalf", "uNearFar", "uRadius", "uBias"]);
    this.aoBlurLoc = locate(gl, this.aoBlurProg, ["uSrc", "uSize", "uTexel"]);
    this.brightLoc = locate(gl, this.brightProg, ["uSrc", "uSize", "uTexel", "uThreshold"]);
    this.blurLoc = locate(gl, this.blurProg, ["uSrc", "uSize", "uDir"]);
    this.compositeLoc = locate(gl, this.compositeProg, ["uScene", "uAo", "uBloom", "uSize", "uUseAo", "uAoStrength", "uUseBloom", "uBloomStrength", "uExposure", "uTonemapMode"]);
  }

  /** Makes the scene target match the canvas size, then binds it for drawing. */
  bindScene(w: number, h: number): void {
    this.assertAlive();
    this.ensureSize(w, h);
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.sceneFbo);
    this.gl.viewport(0, 0, w, h);
  }

  /** Resolves the scene target, runs SSAO and bloom as enabled, and writes the tone-mapped result to the canvas. */
  compose(camera: PostCameraInfo, s: PostSettings, w: number, h: number): void {
    this.assertAlive();
    const gl = this.gl;
    this.ensureSize(w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);

    if (this.msaaFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.colorFbo);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      if (s.ssao) {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.depthFbo!);
        gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      }
    }

    if (s.ssao) {
      const tanY = Math.tan(camera.fovy / 2);
      const radius = s.aoRadius ?? 0.5;
      this.run(this.ao, this.aoProg, () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
        gl.uniform1i(this.aoLoc.uDepth, 0);
        gl.uniformMatrix4fv(this.aoLoc.uProjection, false, camera.projection);
        gl.uniform2f(this.aoLoc.uSize, this.ao.w, this.ao.h);
        gl.uniform2f(this.aoLoc.uTanHalf, tanY * camera.aspect, tanY);
        gl.uniform2f(this.aoLoc.uNearFar, camera.near, camera.far);
        gl.uniform1f(this.aoLoc.uRadius, radius);
        gl.uniform1f(this.aoLoc.uBias, radius * 0.04);
      });
      this.run(this.aoBlur, this.aoBlurProg, () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.ao.tex);
        gl.uniform1i(this.aoBlurLoc.uSrc, 0);
        gl.uniform2f(this.aoBlurLoc.uSize, this.aoBlur.w, this.aoBlur.h);
        gl.uniform2f(this.aoBlurLoc.uTexel, 1 / this.ao.w, 1 / this.ao.h);
      });
    }

    if (s.bloom) {
      const threshold = s.bloomThreshold ?? 1.0;
      this.run(this.bloomA, this.brightProg, () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
        gl.uniform1i(this.brightLoc.uSrc, 0);
        gl.uniform2f(this.brightLoc.uSize, this.bloomA.w, this.bloomA.h);
        gl.uniform2f(this.brightLoc.uTexel, 1 / w, 1 / h);
        gl.uniform1f(this.brightLoc.uThreshold, this.hdr ? threshold : Math.min(threshold, 0.8));
      });
      // Two separable blur iterations; the second uses a wider step for a softer glow.
      for (const spread of [1, 2]) {
        this.run(this.bloomB, this.blurProg, () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
          gl.uniform1i(this.blurLoc.uSrc, 0);
          gl.uniform2f(this.blurLoc.uSize, this.bloomB.w, this.bloomB.h);
          gl.uniform2f(this.blurLoc.uDir, spread / this.bloomA.w, 0);
        });
        this.run(this.bloomA, this.blurProg, () => {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.bloomB.tex);
          gl.uniform1i(this.blurLoc.uSrc, 0);
          gl.uniform2f(this.blurLoc.uSize, this.bloomA.w, this.bloomA.h);
          gl.uniform2f(this.blurLoc.uDir, 0, spread / this.bloomA.h);
        });
      }
    }

    // Final composite to the canvas.
    this.run(null, this.compositeProg, () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
      gl.uniform1i(this.compositeLoc.uScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.aoBlur.tex);
      gl.uniform1i(this.compositeLoc.uAo, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomA.tex);
      gl.uniform1i(this.compositeLoc.uBloom, 2);
      gl.uniform2f(this.compositeLoc.uSize, w, h);
      gl.uniform1f(this.compositeLoc.uUseAo, s.ssao ? 1 : 0);
      gl.uniform1f(this.compositeLoc.uAoStrength, s.aoStrength ?? 1);
      gl.uniform1f(this.compositeLoc.uUseBloom, s.bloom ? 1 : 0);
      gl.uniform1f(this.compositeLoc.uBloomStrength, s.bloomStrength ?? 0.6);
      gl.uniform1f(this.compositeLoc.uExposure, s.exposure ?? 1);
    gl.uniform1f(this.compositeLoc.uTonemapMode, s.tonemapMode ?? 0);
    }, w, h);

    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST);
  }

  /** Frees every target and program. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    this.releaseSize();
    gl.deleteVertexArray(this.vao);
    for (const p of [this.aoProg, this.aoBlurProg, this.brightProg, this.blurProg, this.compositeProg]) gl.deleteProgram(p);
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("PostProcess is disposed");
  }

  private run(target: Target | null, program: WebGLProgram, setup: () => void, w?: number, h?: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    const tw = target ? target.w : (w ?? this.w);
    const th = target ? target.h : (h ?? this.h);
    gl.viewport(0, 0, tw, th);
    gl.useProgram(program);
    setup();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private ensureSize(w: number, h: number): void {
    if (w === this.w && h === this.h && this.ao) return;
    this.releaseSize();
    this.w = w;
    this.h = h;
    this.allocateSize(w, h);
  }

  private releaseSize(): void {
    const gl = this.gl;
    if (!this.ao) return;
    const targets = [this.ao, this.aoBlur, this.bloomA, this.bloomB];
    for (const t of targets) { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); }
    gl.deleteFramebuffer(this.colorFbo);
    gl.deleteTexture(this.colorTex);
    gl.deleteTexture(this.depthTex);
    if (this.depthFbo) gl.deleteFramebuffer(this.depthFbo);
    if (this.msaaFbo) gl.deleteFramebuffer(this.msaaFbo);
    if (this.msaaColor) gl.deleteRenderbuffer(this.msaaColor);
    if (this.msaaDepth) gl.deleteRenderbuffer(this.msaaDepth);
    this.msaaFbo = this.msaaColor = this.msaaDepth = this.depthFbo = undefined;
    this.ao = this.aoBlur = this.bloomA = this.bloomB = undefined as unknown as Target;
  }

  private allocateSize(w: number, h: number): void {
    const gl = this.gl;
    const hw = Math.max(1, Math.floor(w / 2)), hh = Math.max(1, Math.floor(h / 2));

    // Colour texture that the composite samples (always resolved, single-sampled).
    this.colorTex = this.texture(w, h, this.colorInternal, this.colorType, gl.LINEAR);
    this.colorFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.colorFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);

    this.depthTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (this.samples > 0) {
      // Multisampled draw target; resolved into colorFbo (colour) and depthFbo (depth) after the scene pass.
      this.msaaFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo);
      this.msaaColor = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaColor);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, this.colorInternal, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msaaColor);
      this.msaaDepth = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaDepth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msaaDepth);
      checkComplete(gl, "MSAA scene");
      this.sceneFbo = this.msaaFbo;

      this.depthFbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTex, 0);
      checkComplete(gl, "depth resolve");
    } else {
      // Single-sampled: draw straight into the colour texture with the depth texture attached.
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.colorFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTex, 0);
      checkComplete(gl, "scene");
      this.sceneFbo = this.colorFbo;
    }

    this.ao = this.target(hw, hh, gl.R8, gl.UNSIGNED_BYTE);
    this.aoBlur = this.target(hw, hh, gl.R8, gl.UNSIGNED_BYTE);
    this.bloomA = this.target(hw, hh, this.colorInternal, this.colorType);
    this.bloomB = this.target(hw, hh, this.colorInternal, this.colorType);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private texture(w: number, h: number, internal: number, type: number, filter: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture();
    if (!t) throw new Error("createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, t);
    const format = internal === gl.R8 ? gl.RED : gl.RGBA;
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(w: number, h: number, internal: number, type: number): Target {
    const gl = this.gl;
    const tex = this.texture(w, h, internal, type, gl.LINEAR);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error("createFramebuffer failed");
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    checkComplete(gl, "post target");
    return { fbo, tex, w, h };
  }
}
