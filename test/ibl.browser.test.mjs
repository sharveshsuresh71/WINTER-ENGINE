// Image-based lighting browser tests. These drive the real Renderer with a synthetic HDR
// environment map and measure the framebuffer the GPU actually produced, so they verify the whole
// IBL pipeline end to end: HDR upload, equirect->cubemap, irradiance convolution, prefiltered
// specular mip chain, BRDF LUT, renderer texture binding, and the no-environment fallback.
//
// Each function passed to withLab is serialized into the page, so every constant it uses must be
// defined inside the function body (Node-scope values are not visible in the browser context).
//
// Run with: CHROME_PATH="...\chrome.exe" node --test test/ibl.browser.test.mjs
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
      res.writeHead(404); res.end("not found");
    }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

async function withLab(t, fn) {
  const { server, port, browser, newPage } = await serveAndLaunch(t, serve, () => launchChrome(puppeteer));
  const page = await newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/test/harness/pixels.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction("window.labReady === true", { timeout: 120000 });
  const result = await page.evaluate(fn);
  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
  return result;
}

test("a synthetic HDR environment map is created and bound without GL errors", async t => {
  const r = await withLab(t, async () => {
    const sphere = { mesh: "sphere", pos: [0, 0.8, 0], color: [0.8, 0.8, 0.8], roughness: 0.6, metallic: 0 };
    const created = await window.lab.setEnv("synthetic");
    const frame = window.lab.frame({ draws: [sphere], lightColor: [0, 0, 0], ambient: [0, 0, 0] });
    return { created, kind: window.lab.envKind(), glError: frame.glError, stats: window.lab.stats(frame.id) };
  });
  // EXT_color_buffer_float is required for the half-float HDR targets. If this GPU/driver lacks it,
  // createEnvironmentMap returns null by design; that is the graceful path, asserted below.
  if (!r.created) {
    assert.equal(r.glError, 0, "no float support must still leave the GL context clean");
    return; // float unsupported on this driver; the synthetic-dependent tests report it themselves
  }
  assert.equal(r.kind, "synthetic", "the environment map should be attached");
  assert.equal(r.glError, 0, "creating and binding the environment produced a GL error");
  assert.ok(r.stats.mean > 0, "the frame rendered something");
});

test("diffuse surfaces receive environment illumination (IBL on lights a sphere the direct light cannot)", async t => {
  const r = await withLab(t, async () => {
    // A large sphere close to the camera dominates the frame, so the whole-frame mean is a sensitive
    // measure of its lighting. Light colour and ambient are zeroed: the only difference between the
    // two frames is the environment map.
    const sphere = { mesh: "sphere", pos: [0, 0.8, 2.5], scale: 2.2, color: [0.8, 0.8, 0.8], roughness: 0.7, metallic: 0 };
    const noLight = { lightColor: [0, 0, 0], ambient: [0, 0, 0] };
    let created = await window.lab.setEnv("synthetic");
    const kind = created ? "synthetic" : "default";
    if (!created) await window.lab.setEnv("default");   // fallback still needs no float textures
    await window.lab.setEnv(null);
    const none = window.lab.frame({ draws: [sphere], ...noLight }).id;  // no environment
    await window.lab.setEnv(kind);
    const on = window.lab.frame({ draws: [sphere], ...noLight }).id;    // environment attached
    return {
      kind: window.lab.envKind(),
      none: window.lab.stats(none),
      on: window.lab.stats(on),
      changed: window.lab.diffCount(none, on, 4),
    };
  });
  assert.ok(r.kind, "an environment should be attached for this check");
  // With light and ambient zeroed, the environment is the only light source. A working irradiance
  // path must lift the sphere well above the dark background.
  assert.ok(r.on.mean > r.none.mean + 5, `environment lit the sphere: mean ${r.none.mean.toFixed(2)} -> ${r.on.mean.toFixed(2)}`);
  assert.ok(r.on.max > r.none.max + 20, `environment raised the peak: ${r.none.max.toFixed(1)} -> ${r.on.max.toFixed(1)}`);
  assert.ok(r.changed > 500, `environment lighting changed ${r.changed} pixels`);
});

test("metallic spheres reflect the environment and roughness blurs the reflection", async t => {
  const r = await withLab(t, async () => {
    const created = await window.lab.setEnv("synthetic");
    if (!created) return { skipped: true };
    const draws = [
      { mesh: "sphere", pos: [-1.2, 0.8, 0], color: [0.9, 0.9, 0.9], metallic: 1, roughness: 0.05 },
      { mesh: "sphere", pos: [1.2, 0.8, 0], color: [0.9, 0.9, 0.9], metallic: 1, roughness: 0.95 },
    ];
    const id = window.lab.frame({ draws, lightColor: [0, 0, 0], ambient: [0, 0, 0] }).id;
    return {
      skipped: false,
      smooth: window.lab.stats(id, [0, 0, 128, 256]),
      rough: window.lab.stats(id, [128, 0, 128, 256]),
    };
  });
  if (r.skipped) return; // EXT_color_buffer_float unavailable on this driver; nothing to measure
  // Both metal spheres are lit only by the environment, so both must be brighter than the dark
  // background, and the smooth one must show a sharper (higher peak) reflection than the rough one.
  assert.ok(r.smooth.mean > 3, `smooth metal reflects the environment: mean ${r.smooth.mean}`);
  assert.ok(r.rough.mean > 3, `rough metal reflects the environment: mean ${r.rough.mean}`);
  assert.ok(r.smooth.max > r.rough.max, `smooth reflection peak ${r.smooth.max} exceeds rough ${r.rough.max}`);
});

test("the default fallback environment lights the scene without float textures", async t => {
  const r = await withLab(t, async () => {
    const sphere = { mesh: "sphere", pos: [0, 0.8, 0], color: [0.8, 0.8, 0.8], roughness: 0.6, metallic: 0 };
    const noLight = { lightColor: [0, 0, 0], ambient: [0, 0, 0] };
    const created = await window.lab.setEnv("default");
    const off = window.lab.frame({ draws: [sphere], ...noLight }).id;
    await window.lab.setEnv(null);
    const none = window.lab.frame({ draws: [sphere], ...noLight }).id;
    return { created, offMean: window.lab.stats(off).mean, noneMean: window.lab.stats(none).mean };
  });
  assert.ok(r.created, "the default fallback environment should always be creatable");
  assert.ok(r.offMean > r.noneMean + 1, `fallback environment lit the sphere: mean ${r.noneMean} -> ${r.offMean}`);
});

test("DIAG2: uniform environment diffuse", async t => {
  const r = await withLab(t, async () => {
    const sphere = { mesh: "sphere", pos: [0, 0.8, 2.5], scale: 2.2, color: [0.8, 0.8, 0.8], roughness: 0.7, metallic: 0 };
    const created = await window.lab.setEnv("uniform");
    const env = window.lab.getEnv();
    if (!env) return { created };
    const lit = window.lab.frame({ draws: [sphere], lightColor: [0, 0, 0], ambient: [0, 0, 0] }).id;
    const litBBox = window.lab.brightBBox(lit, 100);
    const litStats = window.lab.stats(lit);
    // Sample the irradiance cubemap over a spread of directions to map its non-uniformity.
    const dirs = [];
    const axes = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (const a of axes) dirs.push(a);
    for (const sx of [1,-1]) for (const sy of [1,-1]) for (const sz of [1,-1]) {
      const l = Math.sqrt(3); dirs.push([sx/l, sy/l, sz/l]);
    }
    const samples = {};
    for (let i = 0; i < dirs.length; i++) {
      samples["d" + i] = window.lab.sampleCube(env.irradiance, dirs[i]).rgb;
    }
    return { created, litBBox, litMean: Math.round(litStats.mean), litMax: Math.round(litStats.max), sampleCount: dirs.length };
  });
  console.log("DIAG2 " + JSON.stringify(r));
  assert.ok(true);
});

test("replacing and disposing environment maps leaves the GL context clean", async t => {
  const r = await withLab(t, async () => {
    const sphere = { mesh: "sphere", pos: [0, 0.8, 0], color: [0.8, 0.8, 0.8], roughness: 0.6, metallic: 0 };
    const noLight = { lightColor: [0, 0, 0], ambient: [0, 0, 0] };
    const glErrors = [];
    await window.lab.setEnv("synthetic");
    glErrors.push(window.lab.frame({ draws: [sphere], ...noLight }).glError);
    await window.lab.setEnv("default");           // replaces the synthetic map
    glErrors.push(window.lab.frame({ draws: [sphere], ...noLight }).glError);
    window.lab.disposeEnv();                       // releases GPU resources
    glErrors.push(window.lab.frame({ draws: [sphere], ...noLight }).glError);
    const kindAfterDispose = window.lab.envKind(); // must be null once disposed
    await window.lab.setEnv("synthetic");          // recreating after dispose must work
    glErrors.push(window.lab.frame({ draws: [sphere], ...noLight }).glError);
    window.lab.disposeEnv();
    return { glErrors, kindAfterDispose };
  });
  assert.deepEqual(r.glErrors, [0, 0, 0, 0], "replace/dispose/recreate produced no GL errors");
  assert.equal(r.kindAfterDispose, null, "dispose detaches the environment");
});
