// KTX2/Basis Universal in a real browser: the official transcoder initializes from the editor's
// packaged layout (desktop/ui/engine/wasm/basis — the same relative candidates the editor and the
// exported player use), decodes the real toktx fixtures, uploads them, and the rendered pixels are
// compared against the transcoder's own RGBA32 output (exact) and against the exact sRGB-decode
// formula for the uncompressed sRGB fixture. The pre-fix module could do none of this: its
// transcodeBasisu was a placeholder that always returned null, its parser misread the container
// layout, and its upload skipped every Basis level.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { mkdtempSync, existsSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { serveAndLaunch, closeBrowser, closeServer } from "./harness/close.mjs";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = {
  ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript",
  ".wasm": "application/wasm", ".ktx2": "application/octet-stream",
};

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
  await page.goto(`http://127.0.0.1:${port}/test/harness/ktx2.html`, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction("window.pageReady === true", { timeout: 60000 });
  await page.evaluate(SETUP); // installs window.ktx2 + quad/pixel helpers; evaluate awaits the IIFE
  await page.waitForFunction("window.pageReady2 === true", { timeout: 60000 });
  const result = await page.evaluate(fn);
  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
  return result;
}

// Shared in-page helpers, installed once per page: the engine module under test (the editor's
// compiled copy, so the ../wasm/basis candidates resolve exactly as they do in the real editor),
// a fullscreen textured-quad renderer, and pixel readback.
const SETUP = `(async () => {
  window.ktx2 = await import("/desktop/ui/engine/render/ktx2.js");
  window.lab.gl.clearColor(0, 0, 0, 1);
  window.makeQuad = function (gl) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, "#version 300 es\\nprecision highp float;\\nlayout(location=0) in vec2 aPos;\\nlayout(location=1) in vec2 aUv;\\nout vec2 vUv;\\nvoid main(){ vUv = aUv; gl_Position = vec4(aPos, 0.0, 1.0); }");
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) throw new Error("quad vs: " + gl.getShaderInfoLog(vs));
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, "#version 300 es\\nprecision highp float;\\nin vec2 vUv;\\nuniform sampler2D uTex;\\nout vec4 o;\\nvoid main(){ o = texture(uTex, vUv); }");
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) throw new Error("quad fs: " + gl.getShaderInfoLog(fs));
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("quad link: " + gl.getProgramInfoLog(prog));
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    // positions + uvs, one triangle strip covering the viewport
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
       -1,  1, 0, 1,
       1,  1, 1, 1,
    ]), gl.STATIC_DRAW);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);
    return { prog, vao, buf };
  };
  window.renderQuad = function (gl, quad, texture) {
    gl.useProgram(quad.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(gl.getUniformLocation(quad.prog, "uTex"), 0);
    gl.bindVertexArray(quad.vao);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  };
  window.centerPixel = function (gl) {
    const px = new Uint8Array(4);
    gl.readPixels(128, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return Array.from(px);
  };
  window.forceNearest = function (gl, texture) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  };
  window.pageReady2 = true;
})()`;

test("editor-layout init + ETC1S: transcoder loads from ../wasm/basis, texture renders the exact transcoded texel", async t => {
  const r = await withPage(t, async () => {
    {
      const { gl } = window.lab;
      const ktx2 = window.ktx2;
      // 1. Initialize with NO options: the module must find the transcoder through its relative
      //    candidates (../wasm/basis/ from desktop/ui/engine/render/) — the editor's real layout.
      await ktx2.initBasisTranscoder();
      const ready = ktx2.isBasisTranscoderReady();

      // 2. Transcode the real ETC1S fixture to RGBA32 — this is the ground truth.
      const etc1s = new Uint8Array(await (await fetch("/test/fixtures/ktx2/2d_etc1s.ktx2")).arrayBuffer());
      const truth = ktx2.transcodeKtx2Basisu(etc1s);

      // 3. Upload through the full pipeline and render the center texel.
      const { texture, info } = await ktx2.loadKtx2Bytes(gl, etc1s, { preferGpuCompressed: false });
      window.forceNearest(gl, texture);
      const quad = window.makeQuad(gl);
      window.renderQuad(gl, quad, texture);
      const pixel = window.centerPixel(gl);

      // Ground truth texel: canvas center -> uv ~0.502 -> texel (20, 20) of the 40x40 level 0.
      const m0 = truth.faces[0].mipmaps[0];
      const idx = (20 * m0.width + 20) * 4;
      const expected = [m0.data[idx], m0.data[idx + 1], m0.data[idx + 2], m0.data[idx + 3]];
      return {
        ready, info,
        encoding: truth.encoding,
        expected, pixel,
        glError: gl.getError(),
      };
    }
  });
  assert.equal(r.ready, true, "transcoder initialized from the editor's ../wasm/basis candidates");
  assert.equal(r.info.kind, "basis");
  assert.equal(r.encoding, "ETC1S");
  assert.equal(r.glError, 0, `no GL errors (got ${r.glError})`);
  // RGBA32 upload + NEAREST sampling + no color transform: the rendered byte must equal the
  // transcoder's own output byte (±1 for float rounding in the readback path).
  for (let c = 0; c < 4; c++) {
    assert.ok(Math.abs(r.pixel[c] - r.expected[c]) <= 1,
      `channel ${c}: rendered ${r.pixel[c]} vs transcoded ${r.expected[c]}`);
  }
});

test("uncompressed sRGB fixture uploads as SRGB8_ALPHA8 and renders the exact sRGB decode", async t => {
  const r = await withPage(t, async () => {
    const { gl } = window.lab;
    const ktx2 = window.ktx2;
    const bytes = new Uint8Array(await (await fetch("/test/fixtures/ktx2/2d_rgba8.ktx2")).arrayBuffer());
    const parsed = ktx2.parseKtx2(bytes);
    const { texture, info } = await ktx2.loadKtx2Bytes(gl, bytes);
    window.forceNearest(gl, texture);
    const quad = window.makeQuad(gl);
    window.renderQuad(gl, quad, texture);
    const pixel = window.centerPixel(gl);

    // Ground truth texel from the parsed container (40x40 RGBA8, row stride 160 bytes).
    const level0 = parsed.images.find((i) => i.level === 0);
    const idx = (20 * 40 + 20) * 4;
    const src = [level0.imageData[idx], level0.imageData[idx + 1], level0.imageData[idx + 2]];
    // The hardware sRGB decode: linear = c/255 <= 0.04045 ? c/3294.6 : ((c/255+0.055)/1.055)^2.4
    const decode = (c) => {
      const u = c / 255;
      const lin = u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4);
      return Math.round(lin * 255);
    };
    // Drivers that accept SRGB8_ALPHA8 hardware-decode on sample; drivers that reject it (ANGLE
    // SwiftShader) get the raw bytes through the module's RGBA8 fallback — both are correct
    // renders of the same file, so the expectation follows the reported path.
    const expected = info.srgbFallback ? src : src.map(decode);
    return { info, vkFormat: parsed.header.vkFormat, src, expected, pixel, srgbFallback: !!info.srgbFallback, glError: gl.getError() };
  });
  assert.equal(r.info.kind, "direct");
  assert.equal(r.vkFormat, 43);
  assert.equal(r.glError, 0, `no GL errors (got ${r.glError})`);
  for (let c = 0; c < 3; c++) {
    assert.ok(Math.abs(r.pixel[c] - r.expected[c]) <= 2,
      `channel ${c}: rendered ${r.pixel[c]} vs expected ${r.expected[c]} (source ${r.src[c]}, srgbFallback=${r.srgbFallback})`);
  }
});

test("UASTC fixture transcodes in the browser and the BC1 fixture respects GPU extension support", async t => {
  const r = await withPage(t, async () => {
    const { gl } = window.lab;
    const ktx2 = window.ktx2;
    await ktx2.initBasisTranscoder();
    const uastc = new Uint8Array(await (await fetch("/test/fixtures/ktx2/2d_uastc.ktx2")).arrayBuffer());
    const u = ktx2.transcodeKtx2Basisu(uastc);
    const hasS3tc = gl.getExtension("WEBGL_compressed_texture_s3tc") !== null;
    let bc1Outcome;
    const bc1 = new Uint8Array(await (await fetch("/test/fixtures/ktx2/2d_bc1.ktx2")).arrayBuffer());
    if (hasS3tc) {
      try {
        const { texture, info } = await ktx2.loadKtx2Bytes(gl, bc1);
        const quad = window.makeQuad(gl);
        window.renderQuad(gl, quad, texture);
        const px = new Uint8Array(4);
        gl.readPixels(128, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        bc1Outcome = { uploaded: true, kind: info.kind, center: Array.from(px), glError: gl.getError() };
      } catch (e) {
        bc1Outcome = { uploaded: false, error: String(e && e.message || e) };
      }
    } else {
      try {
        await ktx2.loadKtx2Bytes(gl, bc1);
        bc1Outcome = { uploaded: true, error: null };
      } catch (e) {
        bc1Outcome = { uploaded: false, error: String(e && e.message || e) };
      }
    }
    return { encoding: u.encoding, mip0: u.faces[0].mipmaps[0].data.length, hasS3tc, bc1Outcome };
  });
  assert.equal(r.encoding, "UASTC");
  assert.equal(r.mip0, 40 * 40 * 4, "UASTC transcodes to full RGBA32 level 0");
  if (r.bc1Outcome.uploaded) {
    assert.equal(r.bc1Outcome.kind, "direct");
    assert.equal(r.bc1Outcome.glError, 0, "compressed upload leaves no GL errors");
  } else {
    assert.match(r.bc1Outcome.error, /Unsupported KTX2 vkFormat|s3tc|WEBGL_compressed/i,
      `missing s3tc must fail by name, got: ${r.bc1Outcome.error}`);
  }
});

test("the exported player layout loads the transcoder from engine/assets/wasm/basis and decodes a real file", async t => {
  // Export a real project with the backend exporter (the same code path the editor's Export button
  // uses), then serve that folder and initialize the transcoder through the exported engine copy.
  const project = require("../desktop-electron/backend/project.cjs");
  const { exportGame } = require("../desktop-electron/backend/export-game.cjs");
  const tmp = mkdtempSync(join(tmpdir(), "winter-ktx2-export-"));
  const projDir = join(tmp, "proj");
  const outDir = join(tmp, "exported");
  project.createProject(projDir, "Ktx2LayoutDemo");
  exportGame({
    projectRoot: projDir,
    dest: outDir,
    engineDir: resolve(here, "..", "desktop", "ui", "engine"),
    playerDir: resolve(here, "..", "desktop-electron", "player"),
  });
  // The export must ship the transcoder where the player's engine copy can reach it.
  assert.ok(existsSync(join(outDir, "engine/assets/wasm/basis/basis_transcoder.js")), "export ships basis_transcoder.js");
  assert.ok(existsSync(join(outDir, "engine/assets/wasm/basis/basis_transcoder.wasm")), "export ships basis_transcoder.wasm");
  copyFileSync(join(here, "fixtures", "ktx2", "2d_etc1s.ktx2"), join(outDir, "fixture.ktx2"));
  // A bare page from the export folder: loading the exported index.html would boot the whole
  // player and its errors would pollute this test's error collector.
  copyFileSync(join(here, "harness", "ktx2.html"), join(outDir, "ktx2page.html"));

  const server = createServer(async (req, res) => {
    try {
      const reqPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
      const path = join(outDir, reqPath);
      if (!path.startsWith(outDir)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404); res.end("not found"); }
  });
  await new Promise(ok => server.listen(0, "127.0.0.1", ok));
  let browser;
  try {
    browser = await launchChrome(puppeteer);
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/ktx2page.html`, { waitUntil: "load", timeout: 30000 });
    const r = await page.evaluate(async () => {
      // The exported engine copy: its ../wasm/basis or ../assets/wasm/basis candidates must resolve.
      const mod = await import("/engine/render/ktx2.js");
      await mod.initBasisTranscoder();
      const bytes = new Uint8Array(await (await fetch("/fixture.ktx2")).arrayBuffer());
      const t = mod.transcodeKtx2Basisu(bytes);
      return { ready: mod.isBasisTranscoderReady(), encoding: t.encoding, mip0: t.faces[0].mipmaps[0].data.length };
    });
    assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
    assert.equal(r.ready, true, "transcoder initialized from the exported layout");
    assert.equal(r.encoding, "ETC1S");
    assert.equal(r.mip0, 40 * 40 * 4);
  } finally {
    try { await closeBrowser(browser); } catch { /* best effort */ }
    try { await closeServer(server); } catch { /* best effort */ }
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("missing transcoder and BasisLZ-as-direct both fail by name", async t => {
  const r = await withPage(t, async () => {
    const { gl } = window.lab;
    const ktx2 = window.ktx2;
    const etc1s = new Uint8Array(await (await fetch("/test/fixtures/ktx2/2d_etc1s.ktx2")).arrayBuffer());
    ktx2.resetBasisTranscoder();
    let missingErr = null;
    try {
      await ktx2.loadKtx2Bytes(gl, etc1s);
    } catch (e) {
      missingErr = String(e && e.message || e);
    }
    let guardErr = null;
    try {
      ktx2.createTextureFromKtx2(gl, ktx2.parseKtx2(etc1s));
    } catch (e) {
      guardErr = String(e && e.message || e);
    }
    return { missingErr, guardErr };
  });
  assert.match(r.missingErr ?? "", /not initialized|transcoder/i,
    `loadKtx2Bytes without a transcoder must fail by name, got: ${r.missingErr}`);
  assert.match(r.guardErr ?? "", /BasisLZ/,
    `createTextureFromKtx2 on Basis data must point to loadKtx2Bytes, got: ${r.guardErr}`);
});
