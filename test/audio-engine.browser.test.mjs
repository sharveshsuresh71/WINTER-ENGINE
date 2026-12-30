// Phase P0 audio: real Web Audio rendering in Chromium through an OfflineAudioContext.
// No stubs: decodeAudioData, PannerNode, GainNode and rendering are the browser's own.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from './harness/launch-browser.mjs';
import { closeBrowser, closeServer } from './harness/close.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };

let server, browser, page;

before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x').pathname;
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><html><body></body></html>'); return; }
    try {
      const body = await readFile(join(root, decodeURIComponent(url)));
      res.writeHead(200, { 'content-type': types[extname(url)] ?? 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  }).listen(0, '127.0.0.1');
  try {
    browser = await launchChrome(puppeteer);
  } catch (err) {
    try { await closeServer(server); } catch { /* best effort */ }
    throw err;
  }
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load', timeout: 30000 });
});

after(async () => {
  try { await page.close().catch(() => {}); } catch { /* best effort */ }
  try { await closeBrowser(browser); } catch { /* best effort */ }
  try { await closeServer(server); } catch { /* best effort */ }
});

// Everything below runs inside Chromium.
const PAGE_SETUP = () => {
  window.makeWav = (seconds, freq = 440, rate = 44100) => {
    const n = Math.round(seconds * rate), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 0.5 * 32767), true);
    return buf;
  };
  // Renders one voice and returns the peak absolute sample of the left channel.
  window.renderPeak = async ({ listener = [0, 0, 0], position, volume = 1, spatial = true, maxDistance } = {}) => {
    const { AudioEngine } = await import('/dist/game/runtime/audio.js');
    const ctx = new OfflineAudioContext(2, 44100 * 2, 44100);
    const engine = new AudioEngine(ctx);
    await engine.load('tone', window.makeWav(1));
    engine.setListener(listener);
    if (spatial) engine.playAt('tone', position, { volume, maxDistance });
    else engine.play('tone', { volume });
    const out = await ctx.startRendering();
    engine.dispose();
    const data = out.getChannelData(0);
    let peak = 0; for (const s of data) peak = Math.max(peak, Math.abs(s));
    return peak;
  };
};

test('the browser decodes a real WAV and renders it through the engine', async () => {
  await page.evaluate(PAGE_SETUP);
  const peak = await page.evaluate(() => window.renderPeak({ spatial: false, volume: 1 }));
  assert.ok(peak > 0.4 && peak < 0.6, `unspatialised tone peak ${peak} should be near the 0.5 amplitude of the source`);
});

test('volume scales the output linearly', async () => {
  const full = await page.evaluate(() => window.renderPeak({ spatial: false, volume: 1 }));
  const half = await page.evaluate(() => window.renderPeak({ spatial: false, volume: 0.5 }));
  assert.ok(Math.abs(half / full - 0.5) < 0.02, `ratio ${(half / full).toFixed(3)} should be 0.5`);
});

test('spatial voices attenuate with distance from the listener', async () => {
  const near = await page.evaluate(() => window.renderPeak({ position: [1, 0, 0] }));
  const far = await page.evaluate(() => window.renderPeak({ position: [10, 0, 0] }));
  assert.ok(near > 0 && far > 0, `both voices should be audible (near ${near}, far ${far})`);
  assert.ok(near / far > 4, `near/far ratio ${(near / far).toFixed(2)} should exceed 4 for a 10x distance`);
});

test('a voice ends and is released from the active set', async () => {
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/dist/game/runtime/audio.js');
    const ctx = new OfflineAudioContext(1, 44100 * 2, 44100);
    const engine = new AudioEngine(ctx);
    await engine.load('tone', window.makeWav(0.25));
    engine.play('tone');
    const before = engine.activeVoices;
    await ctx.startRendering();
    const after = engine.activeVoices;
    engine.dispose();
    return { before, after };
  });
  assert.equal(result.before, 1);
  assert.equal(result.after, 0, 'the voice should be released once its source ends');
});

test('invalid input is rejected with a clear error', async () => {
  const errors = await page.evaluate(async () => {
    const { AudioEngine } = await import('/dist/game/runtime/audio.js');
    const engine = new AudioEngine(new OfflineAudioContext(1, 4410, 44100));
    await engine.load('tone', window.makeWav(0.1));
    const msg = (fn) => { try { fn(); return null; } catch (e) { return `${e.name}: ${e.message}`; } };
    const out = {
      emptyId: await engine.load('', window.makeWav(0.1)).catch(e => `${e.name}: ${e.message}`),
      badData: await engine.load('x', new Uint8Array(4)).catch(e => `${e.name}: ${e.message}`),
      emptyData: await engine.load('x', new ArrayBuffer(0)).catch(e => `${e.name}: ${e.message}`),
      corrupt: await engine.load('x', new ArrayBuffer(16)).catch(e => `${e.name}: ${e.message}`),
      unknown: msg(() => engine.play('missing')),
      nanVolume: msg(() => engine.play('tone', { volume: NaN })),
      zeroRate: msg(() => engine.play('tone', { rate: 0 })),
      hugeRate: msg(() => engine.play('tone', { rate: 100 })),
      badLoop: msg(() => engine.play('tone', { loop: 'yes' })),
      badPosition: msg(() => engine.playAt('tone', [1, NaN, 0])),
      shortPosition: msg(() => engine.playAt('tone', [1, 0])),
      badListener: msg(() => engine.setListener([0, Infinity, 0])),
    };
    engine.dispose();
    return out;
  });
  assert.match(errors.emptyId, /non-empty string/);
  assert.match(errors.badData, /must be an ArrayBuffer/);
  assert.match(errors.emptyData, /has no data/);
  assert.match(errors.corrupt, /could not be decoded/);
  assert.match(errors.unknown, /not loaded: missing/);
  assert.match(errors.nanVolume, /volume must be a finite number/);
  assert.match(errors.zeroRate, /rate must be in/);
  assert.match(errors.hugeRate, /rate must be in/);
  assert.match(errors.badLoop, /loop must be a boolean/);
  assert.match(errors.badPosition, /position\[1\] must be a finite number/);
  assert.match(errors.shortPosition, /position must be \[x, y, z\]/);
  assert.match(errors.badListener, /position\[1\] must be a finite number/);
});

test('a disposed engine refuses further use, and dispose is idempotent', async () => {
  const out = await page.evaluate(async () => {
    const { AudioEngine } = await import('/dist/game/runtime/audio.js');
    const engine = new AudioEngine(new OfflineAudioContext(1, 4410, 44100));
    await engine.load('tone', window.makeWav(0.1));
    engine.play('tone');
    engine.dispose();
    engine.dispose();
    const attempt = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.message; } };
    return {
      voices: engine.activeVoices,
      play: attempt(() => engine.play('tone')),
      playAt: attempt(() => engine.playAt('tone', [0, 0, 0])),
      setVolume: attempt(() => engine.setVolume(0.5)),
      setListener: attempt(() => engine.setListener([0, 0, 0])),
    };
  });
  assert.equal(out.voices, 0, 'dispose stops and releases every voice');
  for (const k of ['play', 'playAt', 'setVolume', 'setListener']) assert.equal(out[k], 'AudioEngine is disposed', k);
});

test('spatial occlusion accepts a bounded amount and reverb is controllable', async () => {
  const result = await page.evaluate(async () => {
    const { AudioEngine } = await import('/dist/game/runtime/audio.js');
    const ctx = new OfflineAudioContext(2, 44100, 44100);
    const engine = new AudioEngine(ctx);
    await engine.load('tone', window.makeWav(0.25));
    engine.setReverb(0.35);
    engine.playAt('tone', [2, 0, 0], { occlusion: 0.75, reverbSend: 0.5 });
    const active = engine.activeVoices;
    let invalid = false;
    try { engine.playAt('tone', [0, 0, 0], { occlusion: 2 }); } catch { invalid = true; }
    engine.dispose();
    return { active, invalid };
  });
  assert.equal(result.active, 1);
  assert.equal(result.invalid, true);
});
