// Real audio runtime in headless Chromium.
// Two kinds of evidence, reported separately:
//  1. Backend tests: a real AudioContext decodes a real WAV, plays, stops and disposes; validation
//     errors are checked on the real code.
//  2. Rendered output: the same AudioEngine graph is rendered by an OfflineAudioContext. The test
//     measures the sample levels of the rendered audio. This is measured signal, not sound heard
//     through speakers. Audible output on a real device is NOT verified here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { launchChrome } from "./harness/launch-browser.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };

function serve() {
  const server = createServer(async (req, res) => {
    if (new URL(req.url, "http://x").pathname === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    try {
      const path = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!path.startsWith(root)) throw new Error("outside root");
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404); res.end("not found"); }
  });
  return new Promise(ok => server.listen(0, "127.0.0.1", () => ok(server)));
}

test("audio runtime in Chromium: real decode, voices, stop, dispose, validation, rendered levels", { timeout: 300000 }, async (t) => {
  const server = await serve();
  const browser = await launchChrome(puppeteer);
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/audio/index.html`, { waitUntil: "load" });
  await page.waitForFunction("window.winterReady === true", { timeout: 60000 });
  const wav = await page.evaluate(() => window.audioFixture.wav());

  // 1. Real AudioContext.
  const real = await page.evaluate((b) => window.audioFixture.realContext(b), wav);
  t.diagnostic("real context: " + JSON.stringify(real));
  assert.ok(Math.abs(real.duration - 0.5) < 0.01, `decoded duration ${real.duration}`);
  assert.equal(real.channels, 1);
  assert.equal(real.sampleRate, 44100);
  assert.equal(real.afterPlayVoices, 1, "one voice after play");
  assert.equal(real.afterTwoVoices, 2, "two voices after a second play");
  assert.equal(real.afterStopAll, 0, "stopAll ends every voice");
  assert.equal(real.masterClamped, 1, "master volume is clamped to 1");
  assert.equal(real.disposed, true);
  assert.match(real.playAfterDispose, /disposed/, "play after dispose is refused");
  assert.equal(real.contextState, "closed", "dispose closes the real context");

  // 2. Validation on the real code.
  const val = await page.evaluate((b) => window.audioFixture.validation(b), wav);
  t.diagnostic("validation: " + JSON.stringify(val));
  assert.match(val.badDecode, /could not decode audio asset "bad"/);
  assert.match(val.empty, /RangeError/);
  assert.match(val.nanVolume, /RangeError.*volume/);
  assert.match(val.negVolume, /RangeError.*volume/);
  assert.match(val.zeroRate, /RangeError.*rate/);
  assert.match(val.nanRate, /RangeError.*rate/);
  assert.equal(val.infMaster, "RangeError");
  assert.match(val.missing, /not loaded: missing/);

  // 3. Rendered output levels (OfflineAudioContext, real DSP).
  const full = await page.evaluate((b) => window.audioFixture.render(b, { volume: 1 }), wav);
  const half = await page.evaluate((b) => window.audioFixture.render(b, { volume: 0.5 }), wav);
  const silent = await page.evaluate((b) => window.audioFixture.render(b, { volume: 0 }), wav);
  t.diagnostic(`rendered rms full=${full.rms.toFixed(4)} half=${half.rms.toFixed(4)} silent=${silent.rms}`);
  assert.ok(full.rms > 0.2, `full-volume render has signal, rms ${full.rms}`);
  assert.ok(Math.abs(half.rms / full.rms - 0.5) < 0.02, `volume 0.5 halves the level: ratio ${(half.rms / full.rms).toFixed(4)}`);
  assert.equal(silent.rms, 0, "volume 0 renders silence");
  assert.ok(Math.abs(full.peak - 0.5) < 0.02, `peak matches the 0.5 amplitude of the source, got ${full.peak}`);

  // 4. Lifecycle: repeated create and dispose releases contexts.
  const cyc = await page.evaluate(() => window.audioFixture.cycles(20));
  assert.equal(cyc.closed, cyc.created, "every disposed context is closed");

  assert.deepEqual(errors, [], `no page errors: ${errors.join("; ")}`);
});
