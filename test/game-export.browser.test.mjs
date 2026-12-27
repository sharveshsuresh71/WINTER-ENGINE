// P0 game export: the exported folder is a standalone static game that really runs in Chromium.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import puppeteer from 'puppeteer-core';
import { launchChrome } from './harness/launch-browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(root, 'scripts', 'export-game.mjs');
const outDir = mkdtempSync(join(tmpdir(), 'winter-export-'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary' };

let server, browser, page, exportRun;

before(async () => {
  exportRun = spawnSync(process.execPath, [script, 'ual-character', outDir], { encoding: 'utf8' });
  server = createServer((req, res) => {
    const p = join(outDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try {
      const body = readFileSync(p.endsWith('/') ? join(p, 'index.html') : p);
      res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  }).listen(0, '127.0.0.1');
  browser = await launchChrome(puppeteer);
  page = await browser.newPage();
});

after(async () => {
  await browser?.close(); server?.close();
  rmSync(outDir, { recursive: true, force: true });
});

test('the export succeeds and writes a page, the engine, assets and a manifest', () => {
  assert.equal(exportRun.status, 0, exportRun.stderr || exportRun.stdout);
  for (const p of ['index.html', 'GAME_MANIFEST.json', 'dist/render/renderer.js', 'assets/characters/UAL/ual.glb']) {
    assert.ok(readFileSync(join(outDir, p)).length > 0, `${p} should be exported`);
  }
});

test('every exported file matches its manifest checksum', () => {
  const manifest = JSON.parse(readFileSync(join(outDir, 'GAME_MANIFEST.json'), 'utf8'));
  assert.ok(manifest.files.length > 300, `expected a full engine export, got ${manifest.files.length} files`);
  for (const f of manifest.files) {
    const hash = createHash('sha256').update(readFileSync(join(outDir, f.path))).digest('hex');
    assert.equal(hash, f.sha256, `${f.path} differs from the manifest`);
  }
});

test('the exported page has no paths that climb out of the folder', () => {
  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  assert.equal((html.match(/\.\.\//g) ?? []).length, 0);
  assert.match(html, /\.\/dist\/render\/renderer\.js/);
});

test('the exported game runs in Chromium: the engine loads and the character animates', async () => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`, { waitUntil: 'load' });
  await page.waitForFunction('window.winterReady === true', { timeout: 180000 });
  await page.waitForFunction('window.ual && window.ual.state() !== null', { timeout: 180000 });
  await page.evaluate(() => window.ual.hold({ dir: [1, 0], speed: 5.5 }));
  await page.waitForFunction("window.ual.state() === 'run'", { timeout: 30000 });
  assert.deepEqual(errors, []);
});

test('the exporter rejects an example that does not exist', () => {
  const r = spawnSync(process.execPath, [script, 'no-such-example', join(outDir, 'bad')], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /no example page/);
});
