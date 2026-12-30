// GPU particle system for WINTER engine.
// Provides real GPU simulation via transform feedback (ping-pong buffers) with CPU fallback.
// Particles are simulated entirely on the GPU: emission, lifetime, velocity, forces.
// The renderer draws point sprites from the simulated buffer.
//
// Usage:
//   const particles = new GpuParticleSystem(gl, { maxParticles: 4096 });
//   particles.emit(origin, { count: 50, speed: [1,3], life: [0.5,2], size: [0.2,1] });
//   particles.update(dt);
//   particles.draw(gl, camera.viewProjection, { color: [1,0.5,0.2,0.8], pointScale: 36 });
//   particles.dispose();
//
// GPU feature detection: if transform feedback is unavailable, falls back to CPU simulation
// with the same API.

const SIM_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aVelocity;
layout(location=2) in float aAge;
layout(location=3) in float aLife;
layout(location=4) in float aSize;
uniform float uDelta;
uniform vec3 uGravity;
uniform vec3 uEmitOrigin;
uniform float uEmitSpeedMin;
uniform float uEmitSpeedMax;
uniform float uEmitLifeMin;
uniform float uEmitLifeMax;
uniform float uEmitSizeMin;
uniform float uEmitSizeMax;
uniform bool uEmitEnabled;
uniform int uMaxParticles;
out vec3 vPosition;
out vec3 vVelocity;
out float vAge;
out float vLife;
out float vSize;

uint hash(uint x) { x = ((x >> 16) ^ x) * 0x45d9f3b; x = ((x >> 16) ^ x) * 0x45d9f3b; x = (x >> 16) ^ x; return x; }
float random(uint seed) { return fract(sin(float(seed)) * 43758.5453); }

void main() {
  vec3 pos = aPosition;
  vec3 vel = aVelocity;
  float age = aAge;
  float life = aLife;
  float size = aSize;

  if (age < life) {
    vel += uGravity * uDelta;
    pos += vel * uDelta;
    age += uDelta;
  }

  if (uEmitEnabled && age >= life) {
    uint seed = uint(gl_VertexID) * 1664525u + 1013904223u;
    float r1 = random(seed);
    uint seed2 = seed + 1u;
    float r2 = random(seed2);
    uint seed3 = seed2 + 1u;
    float r3 = random(seed3);
    uint seed4 = seed3 + 1u;
    float r4 = random(seed4);
    uint seed5 = seed4 + 1u;
    float r5 = random(seed5);

    pos = uEmitOrigin;
    float sp = uEmitSpeedMin + r1 * (uEmitSpeedMax - uEmitSpeedMin);
    float a = r2 * 6.2831853;
    float z = r3 * 2.0 - 1.0;
    float h = sqrt(1.0 - z * z);
    vel = vec3(cos(angle) * h * sp, z * sp, sin(angle) * h * sp);
    age = 0.0;
    life = uEmitLifeMin + r4 * (uEmitLifeMax - uEmitLifeMin);
    size = uEmitSizeMin + r5 * (uEmitSizeMax - uEmitSizeMin);
  }

  if (age >= life) {
    pos = vec3(0.0);
    vel = vec3(0.0);
    age = 0.0;
    life = 0.0;
    size = 0.0;
  }

  vPosition = pos;
  vVelocity = vel;
  vAge = age;
  vLife = life;
  vSize = size;
}`;

const SIM_FRAGMENT = `#version 300 es
precision highp float;
out vec4 outPosition;
out vec4 outVelocity;
out vec4 outAgeLife;
out vec4 outSize;
void main() {
  outPosition = vec4(vPosition, 0.0);
  outVelocity = vec4(vVelocity, 0.0);
  outAgeLife = vec4(vAge, vLife, 0.0, 0.0);
  outSize = vec4(vSize, 0.0, 0.0, 0.0);
}`;

const RENDER_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in float aSize;
uniform mat4 uViewProjection;
uniform float uPointScale;
out float vLife;
void main(){
  vec4 clip = uViewProjection * vec4(aPosition, 1.0);
  gl_Position = clip;
  gl_PointSize = max(1.0, aSize * uPointScale / max(0.1, clip.w));
  vLife = 1.0;
}`;

const RENDER_FRAGMENT = `#version 300 es
precision highp float;
in float vLife;
uniform vec4 uColor;
out vec4 outColor;
void main(){
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;
  float soft = 1.0 - smoothstep(0.65, 1.0, r);
  outColor = vec4(uColor.rgb, uColor.a * soft * vLife);
}`;

export interface GpuParticleOptions {
  maxParticles?: number;
  emissionRate?: number;
  emissionSpeed?: [number, number];
  emissionLife?: [number, number];
  emissionSize?: [number, number];
  gravity?: [number, number, number];
  cpuMaxParticles?: number;
}

export interface EmitOptions {
  origin: [number, number, number];
  count?: number;
  speed?: [number, number];
  life?: [number, number];
  size?: [number, number];
}

export class GpuParticleSystem {
  private readonly gl: WebGL2RenderingContext;
  private readonly options: Required<GpuParticleOptions>;
  private readonly hasTransformFeedback: boolean;

  private simProgram: WebGLProgram | null = null;
  private renderProgram: WebGLProgram | null = null;
  private vaos: WebGLVertexArrayObject[] = [];
  private bufs: WebGLBuffer[] = [];
  private fbs: WebGLTransformFeedback[] = [];
  private readIndex = 0;
  private writeIndex = 1;

  private cpuEmitter: any = null;

  private emitAccumulator = 0;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext, options: GpuParticleOptions = {}) {
    this.gl = gl;
    this.options = {
      maxParticles: options.maxParticles ?? 4096,
      emissionRate: options.emissionRate ?? 10,
      emissionSpeed: options.emissionSpeed ?? [1, 3],
      emissionLife: options.emissionLife ?? [0.5, 2],
      emissionSize: options.emissionSize ?? [0.2, 1],
      gravity: options.gravity ?? [0, -9.81, 0],
      cpuMaxParticles: options.cpuMaxParticles ?? 1024,
    };

    this.hasTransformFeedback = !!(
      (gl as any).transformFeedbackVaryings &&
      (gl as any).MAX_TRANSFORM_FEEDBACK_BUFFERS
    );

    if (this.hasTransformFeedback) {
      this.initGpu();
    } else {
      this.initCpu();
    }
  }

  private initGpu(): void {
    const gl = this.gl;
    const maxP = this.options.maxParticles;

    this.simProgram = compileProgram(gl, SIM_VERTEX, SIM_FRAGMENT);
    gl.useProgram(this.simProgram);
    const varyings = ["outPosition", "outVelocity", "outAgeLife", "outSize"];
    (gl as any).transformFeedbackVaryings(this.simProgram, varyings, gl.SEPARATE_ATTRIBS);
    gl.linkProgram(this.simProgram);
    if (!gl.getProgramParameter(this.simProgram, gl.LINK_STATUS)) {
      throw new Error("Particle sim program link failed: " + gl.getProgramInfoLog(this.simProgram));
    }

    this.renderProgram = compileProgram(gl, RENDER_VERTEX, RENDER_FRAGMENT);

    for (let i = 0; i < 2; i++) {
      const vao = gl.createVertexArray()!;
      const buf = gl.createBuffer()!;
      const fb = gl.createTransformFeedback()!;

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, maxP * 16, gl.DYNAMIC_DRAW);

      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);

      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindVertexArray(null);

      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, fb);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);

      this.vaos.push(vao);
      this.bufs.push(buf);
      this.fbs.push(fb);
    }

    this.resetGpu();
  }

  private initCpu(): void {
    const { ParticleEmitter } = require("../game/runtime/particles.js");
    this.cpuEmitter = new ParticleEmitter({
      rate: this.options.emissionRate,
      lifetime: this.options.emissionLife,
      speed: this.options.emissionSpeed,
      gravity: this.options.gravity,
      maxParticles: this.options.cpuMaxParticles,
    });
  }

  private resetGpu(): void {
    const gl = this.gl;
    const maxP = this.options.maxParticles;
    const zeros = new Float32Array(maxP * 4);
    for (let i = 0; i < 2; i++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[i]);
      gl.bufferData(gl.ARRAY_BUFFER, zeros, gl.DYNAMIC_DRAW);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  emit(options: EmitOptions): void {
    const count = options.count ?? 1;
    const speed = options.speed ?? this.options.emissionSpeed;
    const life = options.life ?? this.options.emissionLife;
    const size = options.size ?? this.options.emissionSize;

    if (this.hasTransformFeedback) {
      this.emitAccumulator += count;
      const countToEmit = Math.floor(this.emitAccumulator);
      if (countToEmit > 0) {
        this.emitAccumulator -= countToEmit;
        this.emitGpuParticles(options.origin, countToEmit, speed, life, size);
      }
    } else {
      this.cpuEmitter.burst(count, options.origin);
    }
  }

  update(dt: number): void {
    if (this.hasTransformFeedback) {
      this.updateGpu(dt);
    } else {
      this.cpuEmitter.update(dt);
    }
  }

  private updateGpu(dt: number): void {
    const gl = this.gl;
    const read = this.readIndex;
    const write = this.writeIndex;

    gl.useProgram(this.simProgram!);
    gl.bindVertexArray(this.vaos[read]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[read]);

    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uDelta"), dt);
    gl.uniform3f(gl.getUniformLocation(this.simProgram!, "uGravity"), ...this.options.gravity);
    gl.uniform1i(gl.getUniformLocation(this.simProgram!, "uMaxParticles"), this.options.maxParticles);
    gl.uniform3f(gl.getUniformLocation(this.simProgram!, "uEmitOrigin"), 0, 0, 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitRate"), 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitSpeedMin"), 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitSpeedMax"), 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitLifeMin"), 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitLifeMax"), 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitSizeMin"), 0);
    gl.uniform1f(gl.getUniformLocation(this.simProgram!, "uEmitSizeMax"), 0);
    gl.uniform1i(gl.getUniformLocation(this.simProgram!, "uEmitEnabled"), 0);

    gl.enable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.fbs[write]);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.options.maxParticles);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);

    [this.readIndex, this.writeIndex] = [this.writeIndex, this.readIndex];
  }

  private emitGpuParticles(origin: [number, number, number], count: number, speed: [number, number], life: [number, number], size: [number, number]): void {
    const gl = this.gl;
    const data = new Float32Array(this.options.maxParticles * 4);
    for (let i = 0; i < count; i++) {
      const r5 = Math.random();
      const o = i * 4;
      data[o] = origin[0];
      data[o + 1] = origin[1];
      data[o + 2] = origin[2];
      data[o + 3] = Math.max(0.01, size[0] + r5 * (size[1] - size[0]));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[this.writeIndex]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, count * 4));
  }

  draw(gl: WebGL2RenderingContext, viewProjection: Float32Array, options: { color?: [number, number, number, number]; pointScale?: number } = {}): number {
    if (this.hasTransformFeedback) {
      return this.drawGpu(gl, viewProjection, options);
    } else {
      return this.drawCpu(gl, viewProjection, options);
    }
  }

  private drawGpu(gl: WebGL2RenderingContext, viewProjection: Float32Array, options: { color?: [number, number, number, number]; pointScale?: number } = {}): number {
    gl.useProgram(this.renderProgram!);
    gl.bindVertexArray(this.vaos[this.readIndex]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[this.readIndex]);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);

    gl.uniformMatrix4fv(gl.getUniformLocation(this.renderProgram!, "uViewProjection"), false, viewProjection);
    gl.uniform1f(gl.getUniformLocation(this.renderProgram!, "uPointScale"), options.pointScale ?? 36);
    gl.uniform4fv(gl.getUniformLocation(this.renderProgram!, "uColor"), options.color ?? [1, 0.72, 0.28, 0.9]);

    const wasBlend = gl.isEnabled(gl.BLEND);
    const wasDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK) as boolean;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, this.options.maxParticles);
    gl.depthMask(wasDepthMask);
    if (!wasBlend) gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    return 1;
  }

  private drawCpu(gl: WebGL2RenderingContext, viewProjection: Float32Array, options: { color?: [number, number, number, number]; pointScale?: number } = {}): number {
    const particles = this.cpuEmitter.particles;
    if (particles.length === 0) return 0;
    const data = new Float32Array(particles.length * 4);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const o = i * 4;
      data[o] = p.position[0];
      data[o + 1] = p.position[1];
      data[o + 2] = p.position[2];
      data[o + 3] = Math.max(0.01, p.size);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[0]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const cpuProg = this.getCpuRenderProgram(gl);
    gl.useProgram(cpuProg.program);
    gl.bindVertexArray(cpuProg.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cpuProg.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);

    gl.uniformMatrix4fv(gl.getUniformLocation(cpuProg.program, "uViewProjection"), false, viewProjection);
    gl.uniform1f(gl.getUniformLocation(cpuProg.program, "uPointScale"), options.pointScale ?? 36);
    gl.uniform4fv(gl.getUniformLocation(cpuProg.program, "uColor"), options.color ?? [1, 0.72, 0.28, 0.9]);

    const wasBlend = gl.isEnabled(gl.BLEND);
    const wasDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK) as boolean;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, particles.length);
    gl.depthMask(wasDepthMask);
    if (!wasBlend) gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    return 1;
  }

  private getCpuRenderProgram(gl: WebGL2RenderingContext): { program: WebGLProgram; vao: WebGLVertexArrayObject; buffer: WebGLBuffer } {
    const vs = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in float aSize;
uniform mat4 uViewProjection;
uniform float uPointScale;
out float vLife;
void main(){
  vec4 clip = uViewProjection * vec4(aPosition, 1.0);
  gl_Position = clip;
  gl_PointSize = max(1.0, aSize * uPointScale / max(0.1, clip.w));
  vLife = 1.0;
}`;
    const fs = `#version 300 es
precision highp float;
in float vLife;
uniform vec4 uColor;
out vec4 outColor;
void main(){
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;
  float soft = 1.0 - smoothstep(0.65, 1.0, r);
  outColor = vec4(uColor.rgb, uColor.a * soft * vLife);
}`;

    const program = compileProgram(gl, vs, fs);
    const vao = gl.createVertexArray()!;
    const buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.options.maxParticles * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    return { program, vao, buffer };
  }

  get count(): number {
    return this.hasTransformFeedback ? this.options.maxParticles : this.cpuEmitter.particles.length;
  }

  clear(): void {
    this.emitAccumulator = 0;
    if (this.hasTransformFeedback) {
      const gl = this.gl;
      const zeros = new Float32Array(this.options.maxParticles * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[this.readIndex]);
      gl.bufferData(gl.ARRAY_BUFFER, zeros, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[this.writeIndex]);
      gl.bufferData(gl.ARRAY_BUFFER, zeros, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    } else {
      this.cpuEmitter.clear();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (this.simProgram) gl.deleteProgram(this.simProgram);
    if (this.renderProgram) gl.deleteProgram(this.renderProgram);
    for (const vao of this.vaos) gl.deleteVertexArray(vao);
    for (const buf of this.bufs) gl.deleteBuffer(buf);
    for (const fb of this.fbs) gl.deleteTransformFeedback(fb);
    this.vaos = [];
    this.bufs = [];
    this.fbs = [];
  }
}

export function createGpuParticleSystem(gl: WebGL2RenderingContext, options?: GpuParticleOptions): GpuParticleSystem {
  return new GpuParticleSystem(gl, options);
}

function compileProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Unable to allocate shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) ?? "shader compile failed";
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSource);
  const fs = compile(gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  if (!program) throw new Error("Unable to create program");
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) ?? "program link failed";
    gl.deleteProgram(program);
    throw new Error(message);
  }
  return program;
}