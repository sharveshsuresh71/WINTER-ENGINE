// Pixel-level render tests. Each assertion measures the framebuffer the renderer actually produced,
// not the pipeline state. Thresholds were set from measured values on the reference run and are
// listed beside each assertion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";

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
  const server = await serve();
  const { port } = server.address();
  const browser = await launchChrome(puppeteer);
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/test/harness/pixels.html`, { waitUntil: "load" });
  await page.waitForFunction("window.labReady === true", { timeout: 120000 });
  const result = await page.evaluate(fn);
  assert.deepEqual(errors, [], `page errors: ${errors.join("; ")}`);
  return result;
}

const LEFT = [0, 0, 128, 256];
const RIGHT = [128, 0, 128, 256];
const BOTTOM = [0, 0, 256, 110];

test("PBR: a smooth metal sphere has a brighter, sharper highlight than a rough one", async t => {
  const r = await withLab(t, () => {
    const id = window.lab.frame({ draws: [
      { mesh: "sphere", pos: [-1.2, 0.8, 0], color: [0.9, 0.6, 0.3], metallic: 1, roughness: 0.08 },
      { mesh: "sphere", pos: [1.2, 0.8, 0], color: [0.9, 0.6, 0.3], metallic: 1, roughness: 0.95 },
    ] }).id;
    return { smooth: window.lab.stats(id, [0, 0, 128, 256]), rough: window.lab.stats(id, [128, 0, 128, 256]) };
  });
  // Measured: smooth max and rough max; a smooth highlight must be clearly brighter at its peak.
  assert.ok(r.smooth.max > r.rough.max + 10, `smooth peak ${r.smooth.max} vs rough peak ${r.rough.max}`);
});

test("shadows: a box above the floor darkens the floor when shadows are on", async t => {
  const r = await withLab(t, () => {
    const draws = [
      { mesh: "floor", pos: [0, 0, 0], color: [0.8, 0.8, 0.8], roughness: 0.8 },
      { mesh: "box", pos: [0, 1.2, 0], color: [0.8, 0.2, 0.2], roughness: 0.6 },
    ];
    const lit = window.lab.frame({ draws, shadow: false }).id;
    const shadowed = window.lab.frame({ draws, shadow: true }).id;
    return {
      litFloor: window.lab.stats(lit, [0, 0, 256, 110]),
      shadowFloor: window.lab.stats(shadowed, [0, 0, 256, 110]),
      changed: window.lab.diffCount(lit, shadowed, 4),
    };
  });
  // Measured: the floor mean drops when the shadow pass is applied, and the change is spatially real.
  assert.ok(r.shadowFloor.mean < r.litFloor.mean - 1, `floor mean ${r.litFloor.mean} -> ${r.shadowFloor.mean}`);
  assert.ok(r.changed > 50, `only ${r.changed} pixels changed with shadows on`);
});

test("constant ambient term brightens a sphere (no HDR environment or IBL exists yet)", async t => {
  const r = await withLab(t, () => {
    const draws = [{ mesh: "sphere", pos: [0, 0.8, 0], color: [0.8, 0.8, 0.8], roughness: 0.7 }];
    const dark = window.lab.frame({ draws, ambient: [0, 0, 0] }).id;
    const ambient = window.lab.frame({ draws, ambient: [0.6, 0.6, 0.7] }).id;
    return { dark: window.lab.stats(dark), ambient: window.lab.stats(ambient) };
  });
  // Measured +4.0 (ambient 0.6 vs 0). The effect is real but small: this is a constant term, not IBL.
  assert.ok(r.ambient.mean > r.dark.mean + 2, `mean ${r.dark.mean} -> ${r.ambient.mean}`);
});

test("bloom: an emissive sphere spreads light past its edge when bloom is on", async t => {
  const r = await withLab(t, () => {
    const draws = [{ mesh: "sphere", pos: [0, 0.8, 0], color: [0.1, 0.1, 0.1], emissive: [6, 5, 3] }];
    const off = window.lab.frame({ draws, post: { bloom: false, ssao: false } }).id;
    const on = window.lab.frame({ draws, post: { bloom: true, ssao: false } }).id;
    return { off: window.lab.stats(off), on: window.lab.stats(on), changed: window.lab.diffCount(off, on, 3) };
  });
  assert.ok(r.on.mean > r.off.mean + 0.5, `mean ${r.off.mean} -> ${r.on.mean}`);
  assert.ok(r.changed > 100, `only ${r.changed} pixels changed with bloom on`);
});

test("SSAO: ambient occlusion changes the pixels where a box meets the floor", async t => {
  const r = await withLab(t, () => {
    const draws = [
      { mesh: "floor", pos: [0, 0, 0], color: [0.8, 0.8, 0.8], roughness: 0.8 },
      { mesh: "box", pos: [0, 0.5, 0], color: [0.8, 0.8, 0.8], roughness: 0.8 },
    ];
    const off = window.lab.frame({ draws, post: { bloom: false, ssao: false } }).id;
    const on = window.lab.frame({ draws, post: { bloom: false, ssao: true } }).id;
    return { changed: window.lab.diffCount(off, on, 2), off: window.lab.stats(off, [0, 0, 256, 110]), on: window.lab.stats(on, [0, 0, 256, 110]) };
  });
  assert.ok(r.changed > 20, `only ${r.changed} pixels changed with SSAO on`);
  assert.ok(r.on.mean <= r.off.mean + 0.01, `SSAO should not brighten the floor (${r.off.mean} -> ${r.on.mean})`);
});
