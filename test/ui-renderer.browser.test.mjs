// UI text, font loading and drawing on a real WebGL 2 context in headless Chromium. Pixels are read back
// from the framebuffer. Fonts are the fixtures in test/fixtures/ui-font, loaded through the FontManager
// over HTTP, so a missing or broken font file produces the real error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";
import { trackPage, waitOrExplain } from "./harness/page-diagnostics.mjs";
import { insideDir } from "./harness/inside.mjs";
import { serveAndLaunch, closeServer } from "./harness/close.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".fnt": "text/plain", ".png": "image/png" };

function serve() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const file = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!insideDir(root, file)) { res.writeHead(403).end(); return; }
      try {
        const body = await readFile(file);
        res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
        res.end(body);
      } catch { res.writeHead(404).end(); }
    });
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

async function open(t) {
  const { server, port, browser } = await serveAndLaunch(t, serve, () => launchChrome(puppeteer));
  const page = await browser.newPage();
  const diag = trackPage(page);
  // Explicit page close on test completion so pages never leak across tests.
  t.after(async () => {
    try { await page.close().catch(() => {}); } catch { /* best effort */ }
  });
  await page.goto(`http://127.0.0.1:${port}/test/harness/ui.html`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await waitOrExplain(page, diag, "UI harness did not start", () => window.uiReady === true, { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.uiHarness.ok), true, "WebGL 2 is available");
  return { page, diag, server };
}

const near = (a, b, tol = 2) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test("rectangles draw at their place, and a semi-transparent rectangle blends with what is under it", { timeout: 300000 }, async (t) => {
  const { page, diag } = await open(t);
  await page.evaluate(() => window.uiHarness.draw([{ kind: "rect", x: 10, y: 10, w: 20, h: 20, color: [1, 0, 0, 1] }]));
  assert.deepEqual(await page.evaluate(() => window.uiHarness.pixel(15, 15)), [255, 0, 0, 255]);
  assert.deepEqual(await page.evaluate(() => window.uiHarness.pixel(50, 50)), [0, 0, 0, 255], "outside the rectangle the frame stays clear");

  await page.evaluate(() => window.uiHarness.draw([
    { kind: "rect", x: 0, y: 0, w: 200, h: 120, color: [0, 0, 1, 1] },
    { kind: "rect", x: 60, y: 40, w: 40, h: 30, color: [1, 0, 0, 0.5] },
  ]));
  const [r, , b] = await page.evaluate(() => window.uiHarness.pixel(70, 50));
  assert.ok(r > 110 && r < 145 && b > 110 && b < 145, `50% red over blue blends to about (128,0,128): got r=${r} b=${b}`);
  assert.deepEqual(diag.errors, []);
});

test("a font loads from its .fnt and page files, and its text draws as glyph quads in the text colour", { timeout: 300000 }, async (t) => {
  const { page, diag } = await open(t);
  const glyphs = await page.evaluate(() => window.uiHarness.loadFont("test", "/test/fixtures/ui-font/test.fnt"));
  assert.equal(glyphs, 6);
  const drawn = await page.evaluate(() => {
    const h = window.uiHarness;
    const label = { id: "l", kind: "label", anchor: "tl", x: 10, y: 10, text: "AV", font: "test", color: [0, 1, 0, 1] };
    const nodes = h.layoutUi({ id: "root", kind: "panel", children: [label] }, { w: 200, h: 120 }, { measure: () => ({ w: 0, h: 0 }) });
    const inter = new h.UiInteraction();
    inter.setLayout(nodes);
    const reports = [];
    const items = h.buildDrawList(nodes, inter, h.ctx("test", reports));
    const r = h.draw(items);
    return { result: r, reports, glyphItems: items.filter((i) => i.kind === "glyph").length };
  });
  assert.equal(drawn.glyphItems, 2, "A and V are two glyph quads");
  assert.equal(drawn.result.skipped.length, 0, "every font page was uploaded");
  // "A" sits at x=10 (its xoffset is 0) and y=11 (yoffset 1), 10 px wide and 12 px high. The middle of its
  // left stroke-free area is green, because the test page is white and the colour is green.
  assert.deepEqual(await page.evaluate(() => window.uiHarness.pixel(12, 16)), [0, 255, 0, 255], "the glyph is drawn in the text colour");
  // Away from the text, the pixel is the root panel's default fill (about (30,35,45) at 92% over black), not text.
  const away = await page.evaluate(() => window.uiHarness.pixel(100, 100));
  assert.ok(near(away.slice(0, 3), [30, 35, 45], 3) && away[1] < 60, `away from the text the panel fill shows: ${away}`);
  assert.deepEqual(diag.errors, []);
});

test("a button's colour follows its state: normal, hovered and pressed are three different colours on screen", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  await page.evaluate(() => window.uiHarness.loadFont("test", "/test/fixtures/ui-font/test.fnt"));
  const colours = await page.evaluate(() => {
    const h = window.uiHarness;
    const root = { id: "root", kind: "panel", children: [{ id: "ok", kind: "button", anchor: "tl", x: 0, y: 0, w: 60, h: 40, text: "A", font: "test" }] };
    const nodes = h.layoutUi(root, { w: 200, h: 120 }, { measure: (n) => (n.text ? { w: 10, h: 12 } : { w: 0, h: 0 }) });
    const inter = new h.UiInteraction();
    inter.setLayout(nodes);
    const paint = () => { h.draw(h.buildDrawList(nodes, inter, h.ctx("test", []))); return h.pixel(2, 2); };
    const idle = paint();
    inter.pointerMove(5, 5);
    const hover = paint();
    inter.pointerDown(5, 5);
    const pressed = paint();
    return { idle, hover, pressed };
  });
  assert.notDeepEqual(colours.idle, colours.hover, "hover changes the colour");
  assert.notDeepEqual(colours.hover, colours.pressed, "pressing changes the colour");
  assert.notDeepEqual(colours.idle, colours.pressed);
});

test("an image draws its texture, sampled over its rectangle", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  await page.evaluate(() => {
    // A 2x2 texture: red, green on top; blue, yellow below.
    const bytes = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255]);
    window.uiHarness.renderer.setTexture("img", bytes, 2, 2);
    window.uiHarness.draw([{ kind: "glyph", texture: "img", x: 100, y: 0, w: 40, h: 40, u0: 0, v0: 0, u1: 1, v1: 1, color: [1, 1, 1, 1] }]);
  });
  const topLeft = await page.evaluate(() => window.uiHarness.pixel(103, 3));
  const bottomRight = await page.evaluate(() => window.uiHarness.pixel(136, 36));
  assert.ok(topLeft[0] > 200 && topLeft[1] < 80, `top-left is red: ${topLeft}`);
  assert.ok(bottomRight[0] > 200 && bottomRight[1] > 200 && bottomRight[2] < 80, `bottom-right texel is yellow: ${bottomRight}`);
});

test("a missing texture is reported and skipped; the rest of the frame still draws", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const result = await page.evaluate(() => window.uiHarness.draw([
    { kind: "rect", x: 0, y: 0, w: 20, h: 20, color: [0, 1, 0, 1] },
    { kind: "glyph", texture: "never-uploaded", x: 30, y: 0, w: 20, h: 20, u0: 0, v0: 0, u1: 1, v1: 1, color: [1, 1, 1, 1] },
  ]));
  assert.equal(result.drawn, 1);
  assert.deepEqual(result.skipped, ["never-uploaded"]);
  assert.deepEqual(await page.evaluate(() => window.uiHarness.pixel(5, 5)), [0, 255, 0, 255]);
});

test("a font whose file is missing fails with an error that names the file, and is not registered", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const message = await page.evaluate(() => window.uiHarness.loadFont("ghost", "/test/fixtures/ui-font/ghost.fnt").then(() => null, (e) => e.message));
  assert.match(message, /font "ghost": cannot load \/test\/fixtures\/ui-font\/ghost\.fnt \(HTTP 404\)/);
  assert.equal(await page.evaluate(() => window.uiHarness.fonts.get("ghost") === undefined), true);
});

test("a font whose page image is missing fails at the page, naming it", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const message = await page.evaluate(() => window.uiHarness.loadFont("bad", "/test/fixtures/ui-font/badpage.fnt").then(() => null, (e) => e.message));
  assert.match(message, /font "bad": page nope\.png is missing \(HTTP 404\)/);
  assert.equal(await page.evaluate(() => window.uiHarness.fonts.get("bad") === undefined), true, "no half-loaded font is kept");
});

test("a malformed font file is refused before any page is fetched, and the message names the problem", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const message = await page.evaluate(() => window.uiHarness.loadFont("broken", "/test/fixtures/ui-font/broken.fnt").then(() => null, (e) => e.message));
  assert.match(message, /font "broken": .*declares 2 page\(s\) but lists 1/);
});

test("text in a font that is not loaded is reported, and the panel behind it still draws", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  const out = await page.evaluate(() => {
    const h = window.uiHarness;
    const root = { id: "root", kind: "panel", children: [
      { id: "p", kind: "panel", anchor: "tl", x: 0, y: 0, w: 50, h: 50, color: [1, 0, 0, 1] },
      { id: "l", kind: "label", anchor: "tl", x: 0, y: 0, text: "hello", font: "not-loaded" },
    ] };
    const nodes = h.layoutUi(root, { w: 200, h: 120 }, { measure: () => ({ w: 0, h: 0 }) });
    const inter = new h.UiInteraction();
    inter.setLayout(nodes);
    const reports = [];
    const r = h.draw(h.buildDrawList(nodes, inter, h.ctx(null, reports)));
    return { reports, drawn: r.drawn, pixel: h.pixel(10, 10) };
  });
  assert.ok(out.reports.some((m) => /font "not-loaded" is not loaded/.test(m)), `reports: ${out.reports.join("; ")}`);
  assert.deepEqual(out.pixel, [255, 0, 0, 255], "the panel still draws");
});

test("disposing the renderer frees its textures and refuses further drawing", { timeout: 300000 }, async (t) => {
  const { page } = await open(t);
  await page.evaluate(() => window.uiHarness.loadFont("test", "/test/fixtures/ui-font/test.fnt"));
  const before = await page.evaluate(() => window.uiHarness.renderer.textureCount());
  assert.ok(before >= 2, `white texture and the font page are uploaded (${before})`);
  await page.evaluate(() => window.uiHarness.renderer.dispose());
  assert.equal(await page.evaluate(() => window.uiHarness.renderer.textureCount()), 0);
  const msg = await page.evaluate(() => { try { window.uiHarness.draw([]); return null; } catch (e) { return e.message; } });
  assert.match(msg, /disposed/);
});
