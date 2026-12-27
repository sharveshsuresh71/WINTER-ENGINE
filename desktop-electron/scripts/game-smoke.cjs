// Loads an exported game in Electron's Chromium and checks that it runs: the engine loads, the scene's
// physics bodies are created, and the player character reaches the ground. Writes the result to
// WINTER_SMOKE_OUT. Run through scripts/smoke-game.sh under a virtual display.
"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const http = require("http");
const path = require("path");

const folder = path.resolve(process.env.WINTER_GAME_DIR || "");
const out = process.env.WINTER_SMOKE_OUT || path.join(folder, "game-smoke.json");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".png": "image/png" };

function serve() {
  return http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
    const abs = path.resolve(folder, rel || "index.html");
    if (path.relative(folder, abs).startsWith("..")) { res.writeHead(403); res.end(); return; }
    fs.readFile(abs, (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": TYPES[path.extname(abs)] || "application/octet-stream" });
      res.end(data);
    });
  });
}

app.whenReady().then(() => {
  const server = serve();
  server.listen(0, "127.0.0.1", () => {
    const port = server.address().port;
    const win = new BrowserWindow({ width: 1000, height: 700, show: true, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    const consoleErrors = [];
    win.webContents.on("console-message", (_e, level, message) => { if (level >= 3) consoleErrors.push(message); });
    const finish = (ok, detail, extra = {}) => {
      fs.writeFileSync(out, JSON.stringify({ ok, detail, consoleErrors, ...extra, at: new Date().toISOString() }, null, 2));
      server.close();
      app.exit(ok ? 0 : 1);
    };
    const timer = setTimeout(() => finish(false, "timed out waiting for the game to report ground"), 90000);
    win.webContents.once("did-fail-load", (_e, code, desc) => { clearTimeout(timer); finish(false, `load failed: ${desc} (${code})`); });
    win.webContents.once("did-finish-load", async () => {
      const seen = [];
      const deadline = Date.now() + 80000;
      try {
        while (Date.now() < deadline) {
          const s = await win.webContents.executeJavaScript(
            `(() => { const el = document.getElementById("status"); const d = document.body.dataset; return {
              text: el ? el.textContent : "", error: el ? el.classList.contains("error") : true,
              bodies: Number(d.bodies || 0), frames: Number(d.frames || 0), grounded: d.grounded === "1", landings: Number(d.landings || 0),
              shadows: d.shadows === "1", post: d.post === "1", tonemap: d.tonemap || "" }; })()`
          );
          if (seen.length === 0 || seen[seen.length - 1].text !== s.text) seen.push({ text: s.text, bodies: s.bodies, frames: s.frames, grounded: s.grounded, landings: s.landings });
          if (s.error) { clearTimeout(timer); return finish(false, `the game reported an error: ${s.text}`, { statuses: seen }); }
          if (s.bodies >= 2 && s.frames > 60 && s.grounded && s.landings >= 1) {
            clearTimeout(timer);
            const visuals = { shadows: s.shadows, post: s.post, tonemap: s.tonemap };
            if (!s.shadows || !s.post) return finish(false, `visual settings not active: ${JSON.stringify(visuals)}`, { statuses: seen });
            return finish(true, `game ran: ${s.bodies} physics bodies, ${s.frames} frames, player on ground after ${s.landings} landing(s); shadows on, post-process on (${s.tonemap})`, { statuses: seen, visuals });
          }
          await new Promise((r) => setTimeout(r, 250));
        }
        clearTimeout(timer);
        finish(false, "the player never landed on the floor", { statuses: seen });
      } catch (err) {
        clearTimeout(timer);
        finish(false, String(err && err.message ? err.message : err), { statuses: seen });
      }
    });
    win.loadURL(`http://127.0.0.1:${port}/index.html`);
  });
});
