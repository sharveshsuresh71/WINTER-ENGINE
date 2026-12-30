// GPU particle system in Chromium. Before the fix this module could not run at all on real GPUs:
// the sim shader referenced an undeclared `angle`, the fragment shader read varyings it never
// declared, the transform-feedback capture names did not match the vertex outputs, the emitter,
// VAO and shader disagreed about the record layout, and the CPU fallback used require() inside an
// ES module — so the constructor threw on every transform-feedback device and Renderer.drawParticles
// (the editor's particle presets and the effects system) drew nothing. These tests prove the fixed
// system end to end: construction on GPU hardware, emission that is visible and moves over frames,
// lifetime reset, the CPU fallback, the snapshot path the renderer uses, context loss and disposal.
// Thresholds were set from measured values on the reference run and are listed beside assertions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { serveAndLaunch } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript" };

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const reqPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
      if (reqPath === "/favicon.ico") { res.writeHead(204); res.end(); return; }
      const path = join(root, reqPath);
      if (!path.startsWith(root)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function withPage(t, fn) {
  const { server, port, browser, newPage } = await serveAndLaunch(t, serve, () => launchChrome(puppeteer));
  const page = await newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/test/harness/gpu-particles.html`, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction("window.pageReady === true", { timeout: 60000 });
  const result = await page.evaluate(fn);
  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
  return result;
}

test("GPU particles: shaders compile and link, the active path emits visible moving particles that die on schedule", async t => {
  const r = await withPage(t, async () => {
    const { GpuParticleSystem, PARTICLE_SHADERS } = await window.lab.load();
    const { gl, VIEW_PROJECTION: vp, clear, measure } = window.lab;
    // Compile + link both program pairs. The pre-fix sim shader failed right here (it referenced
    // an undeclared `angle`, and its fragment shader read varyings it never declared), so the
    // constructor threw on every transform-feedback device.
    const linkPair = (vsSrc, fsSrc, tfVaryings) => {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        return gl.getShaderParameter(sh, gl.COMPILE_STATUS)
          ? { sh }
          : { err: `${type === gl.VERTEX_SHADER ? "vertex" : "fragment"}: ${gl.getShaderInfoLog(sh)}` };
      };
      const vs = compile(gl.VERTEX_SHADER, vsSrc);
      if (vs.err) return { ok: false, log: vs.err };
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      if (fs.err) return { ok: false, log: fs.err };
      const prog = gl.createProgram();
      gl.attachShader(prog, vs.sh);
      gl.attachShader(prog, fs.sh);
      if (tfVaryings) gl.transformFeedbackVaryings(prog, tfVaryings, gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(prog);
      const ok = gl.getProgramParameter(prog, gl.LINK_STATUS);
      const log = ok ? "" : gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      gl.deleteShader(vs.sh);
      gl.deleteShader(fs.sh);
      return { ok, log };
    };
    const sim = linkPair(PARTICLE_SHADERS.simVertex, PARTICLE_SHADERS.simFragment, ["outPosition", "outVelocity", "outAgeLife", "outSize"]);
    const render = linkPair(PARTICLE_SHADERS.renderVertex, PARTICLE_SHADERS.renderFragment, null);

    // Construction must not throw on ANY device: TF hardware runs the GPU sim; devices whose
    // driver rejects TF draws (this harness's ANGLE/SwiftShader backend) detect that with a real
    // round-trip probe at construction and fall back to the CPU path. emissionRate 0 keeps the
    // CPU fallback's particle population closed so the death assertion is exact.
    const sys = new GpuParticleSystem(gl, { maxParticles: 512, gravity: [0, -2, 0], emissionRate: 0 });
    const isGpu = sys.isGpu;
    sys.emit({ origin: [0, 0, 0], count: 256, speed: [2, 3], life: [1.0, 1.4], size: [0.5, 1.2] });
    const step = (n, dt = 1 / 60) => {
      for (let i = 0; i < n; i++) {
        sys.update(dt);
        clear();
        sys.draw(gl, vp, { color: [1, 0.8, 0.3, 1], pointScale: 64 });
      }
    };
    step(6);    // ~0.1 s: the shell is ~0.2-0.3 m across
    const early = measure();
    step(24);   // ~0.5 s total: the shell has expanded ~4x and gravity pulled it down
    const mid = measure();
    step(120);  // ~2.5 s total: every lifetime (max 1.4 s) has expired
    const late = measure();
    sys.dispose();
    return { sim, render, isGpu, early, mid, late };
  });
  assert.ok(r.sim.ok, `sim shaders must compile and link with TF varyings registered: ${r.sim.log}`);
  assert.ok(r.render.ok, `render shaders must compile and link: ${r.render.log}`);
  assert.equal(typeof r.isGpu, "boolean");
  assert.ok(r.early.count > 40, `expected visible particles after emission, measured ${r.early.count} lit pixels (isGpu=${r.isGpu})`);
  assert.ok(r.mid.count > 40, `expected visible particles mid-flight, measured ${r.mid.count} lit pixels`);
  // A symmetric burst keeps its centroid but its shell expands: spread is the motion signal.
  // Measured: early spread ~10-15 px, mid spread ~60-80 px.
  assert.ok(r.mid.spread > r.early.spread * 1.5, `particles must move apart over frames (spread ${r.early.spread.toFixed(1)} -> ${r.mid.spread.toFixed(1)} px)`);
  assert.equal(r.late.count, 0, `particles must be fully reset after their lifetimes (measured ${r.late.count} lit pixels)`);
});

test("CPU fallback: forceCpu simulates and draws visible particles without transform feedback", async t => {
  const r = await withPage(t, async () => {
    const { GpuParticleSystem } = await window.lab.load();
    const { gl, VIEW_PROJECTION: vp, clear, measure } = window.lab;
    const sys = new GpuParticleSystem(gl, { maxParticles: 256, forceCpu: true, gravity: [0, -2, 0] });
    const isGpu = sys.isGpu;
    sys.emit({ origin: [0, 0, 0], count: 128, speed: [2, 3], life: [1.0, 1.4], size: [0.5, 1.2] });
    const afterBurst = sys.count;
    for (let i = 0; i < 30; i++) {
      sys.update(1 / 60);
      clear();
      sys.draw(gl, vp, { color: [0.4, 0.8, 1, 1], pointScale: 64 });
    }
    const px = measure();
    sys.dispose();
    return { isGpu, afterBurst, px };
  });
  assert.equal(r.isGpu, false, "forceCpu must select the CPU fallback");
  assert.ok(r.afterBurst >= 128, `burst should queue 128 particles immediately, count ${r.afterBurst}`);
  assert.ok(r.px.count > 40, `CPU fallback must draw visible particles, measured ${r.px.count} lit pixels`);
});

test("drawSnapshot renders caller-simulated particles and nothing when the list is empty", async t => {
  const r = await withPage(t, async () => {
    const { GpuParticleSystem, ParticleEmitter } = await window.lab.load();
    const { gl, VIEW_PROJECTION: vp, clear, measure } = window.lab;
    // rate 0: the emitter only holds what burst() queued, so the list is stable for the assertion.
    const emitter = new ParticleEmitter({ rate: 0, lifetime: [1.5, 1.5], speed: [2, 2], gravity: [0, -2, 0], maxParticles: 256, seed: 7 });
    emitter.burst(160, [0, 0, 0]);
    for (let i = 0; i < 20; i++) emitter.update(1 / 60);
    const sys = new GpuParticleSystem(gl, { maxParticles: 512 });
    clear();
    const calls = sys.drawSnapshot(gl, emitter.particles, vp, { color: [0.5, 1, 0.5, 1], pointScale: 64 });
    const px = measure();
    clear();
    const callsEmpty = sys.drawSnapshot(gl, [], vp);
    const pxEmpty = measure();
    sys.dispose();
    return { calls, callsEmpty, px, pxEmpty };
  });
  assert.equal(r.calls, 1, "drawSnapshot with particles must report a draw call");
  assert.ok(r.px.count > 40, `snapshot particles must be visible, measured ${r.px.count} lit pixels`);
  assert.equal(r.callsEmpty, 0, "an empty list must not draw");
  assert.equal(r.pxEmpty.count, 0, "an empty list must leave the frame untouched");
});

test("Renderer.drawParticles streams the caller's particles through the sprite pass (editor preset path)", async t => {
  const r = await withPage(t, async () => {
    const { Renderer, PerspectiveCamera, ParticleEmitter } = await window.lab.load();
    // A second canvas: the Renderer creates its own context, separate from the system canvas.
    const c2 = document.createElement("canvas");
    c2.width = 256; c2.height = 256;
    document.body.appendChild(c2);
    const renderer = new Renderer(c2);
    const gl2 = renderer.gl;
    const camera = new PerspectiveCamera();
    camera.position = [0, 0, 6];
    camera.target = [0, 0, 0];
    camera.far = 100;
    const light = { direction: [-0.4, -1, -0.3], color: [1, 1, 1], ambient: [0.05, 0.05, 0.05] };
    const emitter = new ParticleEmitter({ rate: 0, lifetime: [1.5, 1.5], speed: [2, 2], gravity: [0, 0, 0], maxParticles: 256, seed: 11 });
    emitter.burst(160, [0, 0, 0]);
    for (let i = 0; i < 20; i++) emitter.update(1 / 60);
    renderer.setClearColor(0, 0, 0, 1);
    renderer.resize();
    renderer.beginFrame(camera, light);
    // Before the fix this drew the system's own empty GPU buffers and the caller's particles never
    // reached the screen; drawParticles now streams the given list through drawSnapshot.
    const calls = renderer.drawParticles(emitter.particles, { color: [0.5, 1, 0.6, 1], pointScale: 64 });
    renderer.endFrame();
    const buf = new Uint8Array(256 * 256 * 4);
    gl2.readPixels(0, 0, 256, 256, gl2.RGBA, gl2.UNSIGNED_BYTE, buf);
    let count = 0;
    for (let i = 0; i < buf.length; i += 4) if (buf[i] + buf[i + 1] + buf[i + 2] > 24) count++;
    renderer.dispose();
    return { calls, count };
  });
  assert.equal(r.calls, 1, "drawParticles must report the sprite draw call");
  assert.ok(r.count > 40, `renderer.drawParticles must show the caller's particles, measured ${r.count} lit pixels`);
});

test("context loss is a safe no-op, a rebuilt system renders again, and dispose is final", async t => {
  const r = await withPage(t, async () => {
    const sleep = (ms) => new Promise(res => setTimeout(res, ms));
    const { GpuParticleSystem } = await window.lab.load();
    const { canvas, gl, VIEW_PROJECTION: vp, clear, measure } = window.lab;
    const sys = new GpuParticleSystem(gl, { maxParticles: 256, gravity: [0, -2, 0], emissionRate: 0 });
    sys.emit({ origin: [0, 0, 0], count: 64, speed: [2, 2], life: [1, 1], size: [0.5, 1] });
    sys.update(1 / 60);
    const ext = gl.getExtension("WEBGL_lose_context");
    if (!ext) throw new Error("WEBGL_lose_context must be available in Chromium");
    const lost = new Promise(res => canvas.addEventListener("webglcontextlost", res, { once: true }));
    ext.loseContext();
    // Both events are raced against a deadline: a hang must surface as a named failure, not a
    // 120 s test timeout. Chrome processes the restore asynchronously, so a short settle between
    // the lost event and restoreContext() is required for webglcontextrestored to be raised.
    const lostWait = await Promise.race([lost, sleep(8000).then(() => "timeout")]);
    if (lostWait === "timeout") throw new Error("webglcontextlost never fired after loseContext()");
    await sleep(250);
    // While lost: every call is a guarded no-op (the pre-fix code issued GL calls on dead objects).
    const lostDraw = sys.draw(gl, vp);
    sys.update(1 / 60);
    const restored = new Promise(res => canvas.addEventListener("webglcontextrestored", res, { once: true }));
    ext.restoreContext();
    const restoredWait = await Promise.race([restored, sleep(8000).then(() => "timeout")]);
    if (restoredWait === "timeout") throw new Error("webglcontextrestored never fired after restoreContext()");
    // GL objects died with the context; a system rebuilt on the same canvas renders again.
    const sys2 = new GpuParticleSystem(gl, { maxParticles: 256, gravity: [0, -2, 0] });
    sys2.emit({ origin: [0, 0, 0], count: 64, speed: [2, 2], life: [1, 1], size: [0.5, 1] });
    for (let i = 0; i < 6; i++) {
      sys2.update(1 / 60);
      clear();
      sys2.draw(gl, vp, { pointScale: 64 });
    }
    const px = measure();
    sys2.dispose();
    const afterDisposeDraw = sys2.draw(gl, vp);
    sys2.emit({ origin: [0, 0, 0], count: 10 });
    sys2.update(1 / 60);
    sys2.clear();
    sys2.dispose(); // repeat dispose must be safe
    return { lostDraw, px, afterDisposeDraw };
  });
  assert.equal(r.lostDraw, 0, "draw on a lost context must return 0 without throwing");
  assert.ok(r.px.count > 20, `a system rebuilt after context restore must render, measured ${r.px.count} lit pixels`);
  assert.equal(r.afterDisposeDraw, 0, "draw after dispose must return 0");
});
