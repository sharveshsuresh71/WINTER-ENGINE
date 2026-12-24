// End-to-end check of the desktop editor through tauri-driver (WebKitWebDriver on Linux).
// Flow: create project, import a GLB, move the entity, save, close, relaunch, reopen, verify.
// Requires: tauri-driver on PATH, WebKitWebDriver installed, and a built debug app binary.
// Usage: node desktop/e2e/run.mjs <path-to-app-binary> <path-to-glb> <work-dir>
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

const [, , app, glb, work] = process.argv;
if (!app || !glb || !work) { console.error("usage: run.mjs <app> <glb> <workdir>"); process.exit(2); }
const PORT = 4444;
const BASE = `http://127.0.0.1:${PORT}`;
const projectDir = join(work, "E2EGame");
const fail = (msg) => { throw new Error(msg); };
const check = (cond, msg) => { if (!cond) fail(`FAILED: ${msg}`); console.log(`ok  ${msg}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${method} ${path}: ${json.value?.message ?? res.status}`);
  return json.value;
}

async function startSession() {
  const v = await call("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: app } } } });
  return v.sessionId;
}

class Page {
  constructor(sid) { this.s = `/session/${sid}`; }
  async el(sel) {
    const v = await call("POST", `${this.s}/element`, { using: "css selector", value: sel });
    return Object.values(v)[0];
  }
  async click(sel) { const e = await this.el(sel); await call("POST", `${this.s}/element/${e}/click`, {}); }
  async type(sel, text) {
    const e = await this.el(sel);
    await call("POST", `${this.s}/element/${e}/clear`, {});
    await call("POST", `${this.s}/element/${e}/value`, { text });
    await call("POST", `${this.s}/element/${e}/value`, { text: "\uE004" }); // Tab: commits 'change'
  }
  async js(script, args = []) { return call("POST", `${this.s}/execute/sync`, { script, args }); }
  async waitFor(script, args = [], ms = 60000) {
    const start = Date.now();
    while (Date.now() - start < ms) { if (await this.js(script, args)) return true; await sleep(300); }
    fail(`timed out waiting for: ${script}`);
  }
  async shot(name) { const b64 = await call("GET", `${this.s}/screenshot`); await writeFile(join(work, name), Buffer.from(b64, "base64")); }
  async close(sid) { await call("DELETE", `/session/${sid}`); }
}

async function main() {
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const driver = spawn("tauri-driver", ["--port", String(PORT)], { stdio: ["ignore", "ignore", "pipe"] });
  driver.stderr.on("data", () => {});
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(BASE + "/status"); break; } catch { await sleep(200); } }

    // Session 1: create, import, move, save.
    let sid = await startSession();
    let p = new Page(sid);
    await p.waitFor("return !!document.getElementById('btnNew') && window.__TAURI__ !== undefined");
    await p.type("#projPath", projectDir);
    await p.type("#projName", "E2EGame");
    await p.click("#btnNew");
    await p.waitFor("return document.getElementById('sProject').textContent === 'Project: E2EGame'");
    check(existsSync(join(projectDir, "winter.project.json")), "project created on disk");

    await p.type("#importPath", glb);
    await p.click("#btnImport");
    await p.waitFor("return document.querySelectorAll('#tree li').length === 1");
    check(existsSync(join(projectDir, "assets", "two-tris.glb")), "GLB copied into project assets");

    await p.waitFor("return /Drawn: [1-9]/.test(document.getElementById('sDrawn').textContent)", [], 120000);
    check(true, "engine drew the imported model (status shows a nonzero Drawn count)");
    await p.shot("after-import.png");

    await p.type("#px", "2.5");
    await p.click("#btnSave");
    await p.waitFor("return document.getElementById('sDirty').textContent === 'Saved'");
    const saved = JSON.parse(await readFile(join(projectDir, "scenes", "main.scene.json"), "utf8"));
    check(saved.entities.length === 1 && saved.entities[0].transform.position[0] === 2.5, "saved scene has entity at x=2.5");
    await p.close(sid);

    // Session 2: relaunch and reopen.
    sid = await startSession();
    p = new Page(sid);
    await p.waitFor("return !!document.getElementById('btnOpen')");
    await p.type("#projPath", projectDir);
    await p.click("#btnOpen");
    await p.waitFor("return document.querySelectorAll('#tree li').length === 1");
    await p.click("#tree li");
    await p.waitFor("return document.getElementById('px').value === '2.5'");
    check(true, "reopened project restores entity and x=2.5");
    await p.waitFor("return /Drawn: [1-9]/.test(document.getElementById('sDrawn').textContent)", [], 120000);
    check(true, "model draws again after reopen");
    await p.shot("after-reopen.png");

    const errors = await p.js("return document.getElementById('console').textContent");
    check(!/Unexpected error|Could not load/.test(errors), "console has no errors");
    await p.close(sid);
    console.log("\nALL END-TO-END CHECKS PASSED. Screenshots in", work);
  } finally {
    driver.kill();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
