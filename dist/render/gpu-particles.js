// GPU particle system for WINTER engine.
// Provides real GPU simulation via transform feedback (ping-pong buffers) with a CPU fallback.
//
// Particle records are 16 floats (64 bytes), interleaved, and the layout is identical everywhere:
//   [ 0..11 ] position xyz + padding      (transform-feedback output outPosition)
//   [12..23 ] velocity  xyz + padding     (transform-feedback output outVelocity)
//   [24..35 ] age, life + padding         (transform-feedback output outAgeLife)
//   [36..47 ] size + padding              (transform-feedback output outSize)
//   [48..63 ] (unused tail of outSize record)
// The simulation pass reads a record and writes a full record to the opposite buffer; the render
// pass reads the freshest buffer with point sprites. Because both passes use the same layout, a
// single VAO description (four attributes, stride 64) serves the whole system.
//
// Usage (self-simulating GPU system):
//   const particles = new GpuParticleSystem(gl, { maxParticles: 4096 });
//   particles.emit({ origin: [0, 1, 0], count: 64, speed: [1, 3], life: [0.5, 2], size: [0.2, 1] });
//   particles.update(dt);
//   particles.draw(gl, camera.viewProjection, { color: [1, 0.5, 0.2, 0.8], pointScale: 36 });
//   particles.dispose();
//
// Usage (draw a CPU-simulated snapshot, e.g. the editor's particle presets, which run the
// deterministic ParticleEmitter and hand the list to Renderer.drawParticles):
//   particles.drawSnapshot(gl, emitter.particles, viewProjection, options);
//
// GPU feature detection: if transform feedback is unavailable (or `forceCpu` is set), the system
// simulates and draws on the CPU with the same public API.
import { ParticleEmitter } from "../game/runtime/particles.js";
// Simulation shader: integrates gravity/velocity/age, reinitialises the ring-buffer slots named by
// uEmitStart/uEmitCount (emission), and resets dead particles to an all-zero record.
const SIM_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aVelocity;
layout(location=2) in vec2 aAgeLife;
layout(location=3) in float aSize;
uniform float uDelta;
uniform vec3 uGravity;
uniform vec3 uEmitOrigin;
uniform float uEmitSpeedMin;
uniform float uEmitSpeedMax;
uniform float uEmitLifeMin;
uniform float uEmitLifeMax;
uniform float uEmitSizeMin;
uniform float uEmitSizeMax;
uniform int uEmitEnabled;
uniform int uEmitStart;
uniform int uEmitCount;
uniform uint uEmitSeed;
uniform int uMaxParticles;
out vec4 outPosition;
out vec4 outVelocity;
out vec4 outAgeLife;
out vec4 outSize;

// Hex literals need the u suffix: an unsuffixed hex constant is an int, and uint * int does not
// exist in GLSL ES 3.00 (this exact mistake made the pre-fix sim shader fail to compile).
uint hash(uint x) { x = ((x >> 16) ^ x) * 0x45d9f3bu; x = ((x >> 16) ^ x) * 0x45d9f3bu; x = (x >> 16) ^ x; return x; }
float random(uint seed) { return fract(sin(float(seed)) * 43758.5453); }

void main() {
  vec3 pos = aPosition;
  vec3 vel = aVelocity;
  float age = aAgeLife.x;
  float life = aAgeLife.y;
  float size = aSize;

  if (age < life && life > 0.0) {
    vel += uGravity * uDelta;
    pos += vel * uDelta;
    age += uDelta;
  }

  // Emission: this vertex's slot lies inside the ring [uEmitStart, uEmitStart + uEmitCount).
  // Reinitialise it with a random direction, speed, lifetime and size seeded per generation, so an
  // emit() of N particles births exactly N slots per simulation pass.
  if (uEmitEnabled == 1) {
    int id = gl_VertexID;
    int end = uEmitStart + uEmitCount;
    bool inRing = (end <= uMaxParticles)
      ? (id >= uEmitStart && id < end)
      : (id >= uEmitStart || id < (end - uMaxParticles));
    if (inRing) {
      uint seed = hash(uint(id) * 1664525u + uEmitSeed);
      float r1 = random(seed);
      float r2 = random(seed + 1u);
      float r3 = random(seed + 2u);
      float r4 = random(seed + 3u);
      float r5 = random(seed + 4u);
      pos = uEmitOrigin;
      float sp = uEmitSpeedMin + r1 * (uEmitSpeedMax - uEmitSpeedMin);
      float a = r2 * 6.2831853;
      float z = r3 * 2.0 - 1.0;
      float h = sqrt(max(0.0, 1.0 - z * z));
      vel = vec3(cos(a) * h * sp, z * sp, sin(a) * h * sp);
      age = 0.0;
      life = max(0.001, uEmitLifeMin + r4 * (uEmitLifeMax - uEmitLifeMin));
      size = max(0.001, uEmitSizeMin + r5 * (uEmitSizeMax - uEmitSizeMin));
    }
  }

  if (age >= life) {
    pos = vec3(0.0);
    vel = vec3(0.0);
    age = 0.0;
    life = 0.0;
    size = 0.0;
  }

  outPosition = vec4(pos, 0.0);
  outVelocity = vec4(vel, 0.0);
  outAgeLife = vec4(age, life, 0.0, 0.0);
  outSize = vec4(size, 0.0, 0.0, 0.0);
}`;
// Transform-feedback pass fragment: declares the captured varyings (so every driver links them as
// active) and writes a constant colour. Rasterisation is discarded during the sim pass; the output
// exists only so the shader stage pair is valid everywhere.
const SIM_FRAGMENT = `#version 300 es
precision highp float;
in vec4 outPosition;
in vec4 outVelocity;
in vec4 outAgeLife;
in vec4 outSize;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.0);
}`;
// Render shader for both the GPU-simulated buffer and CPU snapshots: point sprites that fade with
// remaining lifetime and discard fully-dead particles (size alone cannot hide them, because
// gl_PointSize has a 1px floor on some drivers).
const RENDER_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=2) in vec2 aAgeLife;
layout(location=3) in float aSize;
uniform mat4 uViewProjection;
uniform float uPointScale;
out float vAlive;
out float vFade;
void main(){
  vec4 clip = uViewProjection * vec4(aPosition, 1.0);
  gl_Position = clip;
  float age = aAgeLife.x;
  float life = aAgeLife.y;
  vAlive = (life > 0.0 && age < life) ? 1.0 : 0.0;
  float remaining = life > 0.0 ? clamp((life - age) / life, 0.0, 1.0) : 0.0;
  vFade = min(1.0, remaining * 3.0);
  gl_PointSize = vAlive > 0.5 ? max(1.0, aSize * uPointScale / max(0.1, clip.w)) : 0.0;
}`;
const RENDER_FRAGMENT = `#version 300 es
precision highp float;
in float vAlive;
in float vFade;
uniform vec4 uColor;
out vec4 outColor;
void main(){
  if (vAlive < 0.5) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = dot(p, p);
  if (r > 1.0) discard;
  float soft = 1.0 - smoothstep(0.65, 1.0, r);
  outColor = vec4(uColor.rgb, uColor.a * soft * vFade);
}`;
/** The four shader stages, exported so tests can compile and link them without a TF device. */
export const PARTICLE_SHADERS = {
    simVertex: SIM_VERTEX,
    simFragment: SIM_FRAGMENT,
    renderVertex: RENDER_VERTEX,
    renderFragment: RENDER_FRAGMENT,
};
const RECORD_FLOATS = 16; // 64 bytes per particle, see the layout note at the top of this file
const SNAPSHOT_RECORD_FLOATS = 8; // CPU snapshot records: pos.xyz, size, age, life, pad x2
export class GpuParticleSystem {
    constructor(gl, options = {}) {
        this.simProgram = null;
        this.renderProgram = null;
        this.vaos = [];
        this.bufs = [];
        this.fbs = [];
        this.snapshotVao = null;
        this.snapshotBuf = null;
        this.readIndex = 0;
        this.writeIndex = 1;
        this.cpuEmitter = null;
        this.emitCursor = 0;
        this.emitGeneration = 0;
        this.pendingEmit = null;
        this.disposed = false;
        this.gl = gl;
        const maxParticles = Math.max(1, Math.floor(options.maxParticles ?? 4096));
        this.options = {
            maxParticles,
            emissionRate: options.emissionRate ?? 10,
            emissionSpeed: options.emissionSpeed ?? [1, 3],
            emissionLife: options.emissionLife ?? [0.5, 2],
            emissionSize: options.emissionSize ?? [0.2, 1],
            gravity: options.gravity ?? [0, -9.81, 0],
            cpuMaxParticles: options.cpuMaxParticles ?? 1024,
            forceCpu: options.forceCpu === true,
        };
        // WebGL2 does not expose MAX_TRANSFORM_FEEDBACK_BUFFERS (that is a desktop-GL constant), so
        // capability is the API surface: the TF methods plus the two mode constants. Checking a
        // nonexistent constant used to force every device onto the fallback path.
        const hasTransformFeedback = !this.options.forceCpu &&
            typeof gl.transformFeedbackVaryings === "function" &&
            typeof gl.beginTransformFeedback === "function" &&
            typeof gl.endTransformFeedback === "function" &&
            gl.INTERLEAVED_ATTRIBS !== undefined &&
            gl.SEPARATE_ATTRIBS !== undefined;
        this.useGpu = hasTransformFeedback;
        if (this.useGpu) {
            try {
                this.initGpu();
                // Compiling and linking is not proof: ANGLE's Vulkan/SwiftShader backend exposes the whole
                // TF API but rejects real TF draws with INVALID_OPERATION. Capture one deterministic
                // particle into a scratch buffer and read it back; only trust the GPU path when the record
                // matches the shader's promise exactly.
                if (!this.probeTransformFeedback())
                    this.fallBackToCpu();
            }
            catch {
                this.fallBackToCpu();
            }
        }
        else {
            this.initCpu();
        }
    }
    /** Tears down any partial GPU state and simulates on the CPU (the unsupported-hardware contract). */
    fallBackToCpu() {
        this.dispose();
        this.disposed = false;
        this.useGpu = false;
        this.initCpu();
    }
    probeTransformFeedback() {
        const gl = this.gl;
        let probeFb = null;
        let scratch = null;
        try {
            const prog = this.simProgram;
            const loc = (name) => gl.getUniformLocation(prog, name);
            gl.useProgram(prog);
            // One deterministic emission: degenerate speed/life/size ranges make the captured record
            // exact, so any driver that captures wrongly (or not at all) fails the comparison.
            gl.uniform1f(loc("uDelta"), 0);
            gl.uniform3f(loc("uGravity"), 0, 0, 0);
            gl.uniform1i(loc("uMaxParticles"), this.options.maxParticles);
            gl.uniform1i(loc("uEmitEnabled"), 1);
            gl.uniform1i(loc("uEmitStart"), 0);
            gl.uniform1i(loc("uEmitCount"), 1);
            gl.uniform1ui(loc("uEmitSeed"), 42);
            gl.uniform3f(loc("uEmitOrigin"), 7, 8, 9);
            gl.uniform1f(loc("uEmitSpeedMin"), 1);
            gl.uniform1f(loc("uEmitSpeedMax"), 1);
            gl.uniform1f(loc("uEmitLifeMin"), 1);
            gl.uniform1f(loc("uEmitLifeMax"), 1);
            gl.uniform1f(loc("uEmitSizeMin"), 0.5);
            gl.uniform1f(loc("uEmitSizeMax"), 0.5);
            scratch = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, scratch);
            gl.bufferData(gl.ARRAY_BUFFER, RECORD_FLOATS * 4, gl.DYNAMIC_DRAW);
            probeFb = gl.createTransformFeedback();
            gl.bindVertexArray(this.vaos[0]);
            gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, probeFb);
            gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, scratch);
            // ANGLE rejects a transform-feedback draw whose capture target is also the currently bound
            // ARRAY_BUFFER (it reads it as a feedback loop and fails with INVALID_OPERATION). Point
            // ARRAY_BUFFER back at the attribute source — exactly what updateGpu does — before capturing.
            gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[0]);
            gl.enable(gl.RASTERIZER_DISCARD);
            gl.beginTransformFeedback(gl.POINTS);
            gl.drawArrays(gl.POINTS, 0, 1);
            gl.endTransformFeedback();
            gl.disable(gl.RASTERIZER_DISCARD);
            gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
            gl.bindVertexArray(null);
            const record = new Float32Array(RECORD_FLOATS);
            gl.bindBuffer(gl.ARRAY_BUFFER, scratch);
            gl.getBufferSubData(gl.ARRAY_BUFFER, 0, record);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);
            if (gl.getError() !== gl.NO_ERROR)
                return false;
            // Record layout: [0-3] position, [4-7] velocity, [8-11] age/life, [12-15] size.
            const posOk = Math.abs(record[0] - 7) < 1e-3 && Math.abs(record[1] - 8) < 1e-3 && Math.abs(record[2] - 9) < 1e-3;
            const speedOk = Math.abs(Math.hypot(record[4], record[5], record[6]) - 1) < 1e-2;
            const lifeOk = Math.abs(record[8]) < 1e-3 && Math.abs(record[9] - 1) < 1e-3;
            const sizeOk = Math.abs(record[12] - 0.5) < 1e-3;
            return posOk && speedOk && lifeOk && sizeOk;
        }
        catch {
            return false;
        }
        finally {
            if (probeFb)
                gl.deleteTransformFeedback(probeFb);
            if (scratch)
                gl.deleteBuffer(scratch);
        }
    }
    initGpu() {
        const gl = this.gl;
        const maxP = this.options.maxParticles;
        this.simProgram = compileProgram(gl, SIM_VERTEX, SIM_FRAGMENT);
        gl.useProgram(this.simProgram);
        // Capture the four record outputs, interleaved into one buffer per particle (64-byte records),
        // which is exactly the layout the next simulation pass reads back.
        const varyings = ["outPosition", "outVelocity", "outAgeLife", "outSize"];
        gl.transformFeedbackVaryings(this.simProgram, varyings, gl.INTERLEAVED_ATTRIBS);
        gl.linkProgram(this.simProgram);
        if (!gl.getProgramParameter(this.simProgram, gl.LINK_STATUS)) {
            throw new Error("Particle sim program link failed: " + gl.getProgramInfoLog(this.simProgram));
        }
        this.renderProgram = compileProgram(gl, RENDER_VERTEX, RENDER_FRAGMENT);
        for (let i = 0; i < 2; i++) {
            const vao = gl.createVertexArray();
            const buf = gl.createBuffer();
            const fb = gl.createTransformFeedback();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, maxP * RECORD_FLOATS * 4, gl.DYNAMIC_DRAW);
            // Attribute offsets follow the interleaved TF record: position 0-15, velocity 16-31,
            // age/life 32-47, size 48-63.
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, RECORD_FLOATS * 4, 0);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 3, gl.FLOAT, false, RECORD_FLOATS * 4, 16);
            gl.enableVertexAttribArray(2);
            gl.vertexAttribPointer(2, 2, gl.FLOAT, false, RECORD_FLOATS * 4, 32);
            gl.enableVertexAttribArray(3);
            gl.vertexAttribPointer(3, 1, gl.FLOAT, false, RECORD_FLOATS * 4, 48);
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
    initCpu() {
        this.cpuEmitter = new ParticleEmitter({
            rate: this.options.emissionRate,
            lifetime: this.options.emissionLife,
            speed: this.options.emissionSpeed,
            gravity: this.options.gravity,
            maxParticles: this.options.cpuMaxParticles,
        });
    }
    resetGpu() {
        const gl = this.gl;
        const zeros = new Float32Array(this.options.maxParticles * RECORD_FLOATS);
        for (let i = 0; i < 2; i++) {
            gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[i]);
            gl.bufferData(gl.ARRAY_BUFFER, zeros, gl.DYNAMIC_DRAW);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    /** Queues `count` particles to be born on the next update (GPU ring emission) or immediately (CPU). */
    emit(options) {
        if (this.disposed)
            return;
        const count = Math.max(0, Math.floor(options.count ?? 1));
        if (count === 0)
            return;
        const speed = options.speed ?? this.options.emissionSpeed;
        const life = options.life ?? this.options.emissionLife;
        const size = options.size ?? this.options.emissionSize;
        if (this.useGpu) {
            if (this.pendingEmit) {
                this.pendingEmit.count += count;
                this.pendingEmit.origin = options.origin;
                this.pendingEmit.speed = speed;
                this.pendingEmit.life = life;
                this.pendingEmit.size = size;
            }
            else {
                this.pendingEmit = { origin: options.origin, count, speed, life, size };
            }
        }
        else {
            this.cpuEmitter.burst(count, options.origin);
        }
    }
    update(dt) {
        if (this.disposed)
            return;
        // While the context is lost every GL object is dead; calls would be silent no-ops and the
        // ping-pong swap would advance on stale state. The owning renderer rebuilds on restore.
        if (this.gl.isContextLost())
            return;
        if (this.useGpu) {
            this.updateGpu(dt);
        }
        else {
            this.cpuEmitter.update(dt);
        }
    }
    updateGpu(dt) {
        const gl = this.gl;
        const read = this.readIndex;
        const write = this.writeIndex;
        const pending = this.pendingEmit;
        gl.useProgram(this.simProgram);
        gl.bindVertexArray(this.vaos[read]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[read]);
        const loc = (name) => gl.getUniformLocation(this.simProgram, name);
        gl.uniform1f(loc("uDelta"), dt);
        gl.uniform3f(loc("uGravity"), this.options.gravity[0], this.options.gravity[1], this.options.gravity[2]);
        gl.uniform1i(loc("uMaxParticles"), this.options.maxParticles);
        if (pending && pending.count > 0) {
            const emitCount = Math.min(pending.count, this.options.maxParticles);
            gl.uniform1i(loc("uEmitEnabled"), 1);
            gl.uniform1i(loc("uEmitStart"), this.emitCursor);
            gl.uniform1i(loc("uEmitCount"), emitCount);
            gl.uniform1ui(loc("uEmitSeed"), this.emitGeneration >>> 0);
            gl.uniform3f(loc("uEmitOrigin"), pending.origin[0], pending.origin[1], pending.origin[2]);
            gl.uniform1f(loc("uEmitSpeedMin"), pending.speed[0]);
            gl.uniform1f(loc("uEmitSpeedMax"), pending.speed[1]);
            gl.uniform1f(loc("uEmitLifeMin"), pending.life[0]);
            gl.uniform1f(loc("uEmitLifeMax"), pending.life[1]);
            gl.uniform1f(loc("uEmitSizeMin"), pending.size[0]);
            gl.uniform1f(loc("uEmitSizeMax"), pending.size[1]);
        }
        else {
            gl.uniform1i(loc("uEmitEnabled"), 0);
            gl.uniform1i(loc("uEmitStart"), 0);
            gl.uniform1i(loc("uEmitCount"), 0);
        }
        gl.enable(gl.RASTERIZER_DISCARD);
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.fbs[write]);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS, 0, this.options.maxParticles);
        gl.endTransformFeedback();
        gl.disable(gl.RASTERIZER_DISCARD);
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        if (pending && pending.count > 0) {
            this.emitCursor = (this.emitCursor + Math.min(pending.count, this.options.maxParticles)) % this.options.maxParticles;
            this.emitGeneration = (this.emitGeneration + 1) >>> 0;
            this.pendingEmit = null;
        }
        [this.readIndex, this.writeIndex] = [this.writeIndex, this.readIndex];
    }
    draw(gl, viewProjection, options = {}) {
        if (this.disposed)
            return 0;
        if (gl.isContextLost())
            return 0;
        if (this.useGpu) {
            return this.drawGpu(gl, viewProjection, options);
        }
        return this.drawCpu(gl, viewProjection, options);
    }
    drawGpu(gl, viewProjection, options) {
        gl.useProgram(this.renderProgram);
        gl.bindVertexArray(this.vaos[this.readIndex]);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.renderProgram, "uViewProjection"), false, viewProjection);
        gl.uniform1f(gl.getUniformLocation(this.renderProgram, "uPointScale"), options.pointScale ?? 36);
        gl.uniform4fv(gl.getUniformLocation(this.renderProgram, "uColor"), options.color ?? [1, 0.72, 0.28, 0.9]);
        const restore = applySpriteState(gl);
        gl.drawArrays(gl.POINTS, 0, this.options.maxParticles);
        restore();
        gl.bindVertexArray(null);
        return 1;
    }
    /**
     * Draws a CPU-simulated particle list (Renderer.drawParticles path): uploads the given particles
     * into a staging buffer and renders them with the same point-sprite shader. Returns 0 when there
     * is nothing to draw.
     */
    drawSnapshot(gl, particles, viewProjection, options = {}) {
        if (this.disposed)
            return 0;
        if (!particles || particles.length === 0)
            return 0;
        if (gl.isContextLost())
            return 0;
        // CPU-mode systems never built the sim program; the sprite program is compiled on first use so
        // drawSnapshot works on both paths.
        if (!this.renderProgram)
            this.renderProgram = compileProgram(gl, RENDER_VERTEX, RENDER_FRAGMENT);
        if (!this.snapshotVao) {
            this.snapshotVao = gl.createVertexArray();
            this.snapshotBuf = gl.createBuffer();
            gl.bindVertexArray(this.snapshotVao);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.snapshotBuf);
            gl.bufferData(gl.ARRAY_BUFFER, this.options.maxParticles * SNAPSHOT_RECORD_FLOATS * 4, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 3, gl.FLOAT, false, SNAPSHOT_RECORD_FLOATS * 4, 0);
            gl.enableVertexAttribArray(2);
            gl.vertexAttribPointer(2, 2, gl.FLOAT, false, SNAPSHOT_RECORD_FLOATS * 4, 16);
            gl.enableVertexAttribArray(3);
            gl.vertexAttribPointer(3, 1, gl.FLOAT, false, SNAPSHOT_RECORD_FLOATS * 4, 12);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);
            gl.bindVertexArray(null);
        }
        const count = Math.min(particles.length, this.options.maxParticles);
        const data = new Float32Array(count * SNAPSHOT_RECORD_FLOATS);
        for (let i = 0; i < count; i++) {
            const p = particles[i];
            const o = i * SNAPSHOT_RECORD_FLOATS;
            data[o] = p.position[0];
            data[o + 1] = p.position[1];
            data[o + 2] = p.position[2];
            data[o + 3] = Math.max(0.001, p.size);
            data[o + 4] = p.age;
            data[o + 5] = p.lifetime;
        }
        gl.useProgram(this.renderProgram);
        gl.bindVertexArray(this.snapshotVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.snapshotBuf);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        gl.uniformMatrix4fv(gl.getUniformLocation(this.renderProgram, "uViewProjection"), false, viewProjection);
        gl.uniform1f(gl.getUniformLocation(this.renderProgram, "uPointScale"), options.pointScale ?? 36);
        gl.uniform4fv(gl.getUniformLocation(this.renderProgram, "uColor"), options.color ?? [1, 0.72, 0.28, 0.9]);
        const restore = applySpriteState(gl);
        gl.drawArrays(gl.POINTS, 0, count);
        restore();
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        return 1;
    }
    drawCpu(gl, viewProjection, options) {
        // The CPU simulation produces the same Particle list that drawSnapshot streams, so the fallback
        // shares the snapshot upload path: one program, one staging buffer, one record layout.
        return this.drawSnapshot(gl, this.cpuEmitter.particles, viewProjection, options);
    }
    /**
     * Particles the system manages. GPU path: the reserved slot count (the live count would need a
     * GPU readback per frame). CPU path: the live particle count.
     */
    get count() {
        if (this.disposed)
            return 0;
        return this.useGpu ? this.options.maxParticles : this.cpuEmitter.particles.length;
    }
    /** True when the GPU (transform feedback) path is active; false on the CPU fallback. */
    get isGpu() {
        return this.useGpu;
    }
    clear() {
        if (this.disposed)
            return;
        this.pendingEmit = null;
        if (this.useGpu) {
            const gl = this.gl;
            const zeros = new Float32Array(this.options.maxParticles * RECORD_FLOATS);
            for (let i = 0; i < 2; i++) {
                gl.bindBuffer(gl.ARRAY_BUFFER, this.bufs[i]);
                gl.bufferData(gl.ARRAY_BUFFER, zeros, gl.DYNAMIC_DRAW);
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, null);
            this.emitCursor = 0;
        }
        else {
            this.cpuEmitter.clear();
        }
    }
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        const gl = this.gl;
        if (this.simProgram)
            gl.deleteProgram(this.simProgram);
        if (this.renderProgram)
            gl.deleteProgram(this.renderProgram);
        for (const vao of this.vaos)
            gl.deleteVertexArray(vao);
        for (const buf of this.bufs)
            gl.deleteBuffer(buf);
        for (const fb of this.fbs)
            gl.deleteTransformFeedback(fb);
        this.vaos = [];
        this.bufs = [];
        this.fbs = [];
        if (this.snapshotVao)
            gl.deleteVertexArray(this.snapshotVao);
        if (this.snapshotBuf)
            gl.deleteBuffer(this.snapshotBuf);
        this.snapshotVao = null;
        this.snapshotBuf = null;
        this.cpuEmitter = null;
        this.simProgram = null;
        this.renderProgram = null;
    }
}
// Enables alpha blending and disables depth writes for the sprite pass, returning a closure that
// restores whatever state the caller had. Keeps drawGpu/drawSnapshot/drawCpu identical in behaviour.
function applySpriteState(gl) {
    const wasBlend = gl.isEnabled(gl.BLEND);
    const wasDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    return () => {
        gl.depthMask(wasDepthMask);
        if (!wasBlend)
            gl.disable(gl.BLEND);
    };
}
export function createGpuParticleSystem(gl, options) {
    return new GpuParticleSystem(gl, options);
}
function compileProgram(gl, vsSource, fsSource) {
    const compile = (type, source) => {
        const shader = gl.createShader(type);
        if (!shader)
            throw new Error("Unable to allocate shader");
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
    if (!program)
        throw new Error("Unable to create program");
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
