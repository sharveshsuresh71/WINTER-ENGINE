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
    // Empty the field with Backspace presses (clear() did not reliably empty these inputs in WebKit),
    // then type the new value and commit it with Tab.
    const e = await this.el(sel);
    const current = String(await this.js("return document.querySelector(arguments[0]).value", [sel]) ?? "");
    if (current.length) await call("POST", `${this.s}/element/${e}/value`, { text: "\uE003".repeat(current.length) });
    await call("POST", `${this.s}/element/${e}/value`, { text });
    await call("POST", `${this.s}/element/${e}/value`, { text: "\uE004" }); // Tab: commits 'change'
  }
  async keyHold(key, ms) {
    await call("POST", `${this.s}/actions`, { actions: [{ type: "key", id: "kb", actions: [
      { type: "keyDown", value: key }, { type: "pause", duration: ms }, { type: "keyUp", value: key }] }] });
  }
  async tapKey(key) { await this.keyHold(key, 10); }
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
    await p.waitFor("return window.winterEditor !== undefined"); // set at the end of app.js: handlers are attached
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
    await sleep(2000); // let the previous app instance exit before the next session starts

    // Session 2: relaunch and reopen.
    sid = await startSession();
    p = new Page(sid);
    await p.waitFor("return window.winterEditor !== undefined");
    await p.type("#projPath", projectDir);
    await p.click("#btnOpen");
    await p.waitFor("return document.querySelectorAll('#tree li').length === 1");
    await p.click("#tree li");
    await p.waitFor("return document.getElementById('px').value === '2.5'");
    check(true, "reopened project restores entity and x=2.5");
    await p.waitFor("return /Drawn: [1-9]/.test(document.getElementById('sDrawn').textContent)", [], 120000);
    check(true, "model draws again after reopen");
    await p.shot("after-reopen.png");

    // Session 3: physics. Floor (static box), Crate (dynamic box) and Hero (player character).
    const pick = (name) => p.js(`const li=[...document.querySelectorAll('#tree li')].find(l=>l.textContent.trim()===arguments[0]); if(li){li.click();} return !!li;`, [name]);
    // Choose a dropdown option with the keyboard: focus the select, press Home, then Down to the
    // option's index, then Tab to commit. Real key events, no direct value assignment.
    const setSelect = async (id, value) => {
      const index = await p.js(`return [...document.getElementById(arguments[0]).options].findIndex(o => o.value === arguments[1]);`, [id, value]);
      if (index < 0) throw new Error(`no option ${value} in ${id}`);
      const e = await p.el(`#${id}`);
      await p.js(`document.getElementById(arguments[0]).focus();`, [id]);
      await call("POST", `${p.s}/element/${e}/value`, { text: "\uE011" + "\uE015".repeat(index) + "\uE004" });
      await sleep(300);
      return p.js(`return document.getElementById(arguments[0]).value === arguments[1];`, [id, value]);
    };
    const addNamed = async (name) => {
      await p.click("#btnAdd");
      await p.waitFor("return !!document.querySelector('#tree li.sel')");
      await p.type("#fName", name);
    };
    await addNamed("Floor");
    await p.type("#sx", "5"); await p.type("#sz", "5");
    check(await setSelect("bMotion", "static"), "body motion set to static with the keyboard");
    await p.waitFor("return document.getElementById('bShape').disabled === false");
    await p.type("#b1", "1"); await p.type("#b2", "0.5"); await p.type("#b3", "1");

    await addNamed("Crate");
    await p.type("#py", "4");
    check(await setSelect("bMotion", "dynamic"), "body motion set to dynamic with the keyboard");
    await p.type("#b1", "0.5"); await p.type("#b2", "0.5"); await p.type("#b3", "0.5");

    await addNamed("Hero");
    await p.type("#px", "-3"); await p.type("#py", "2");
    await p.click("#cOn");
    await p.waitFor("return document.getElementById('cR').value === '0.4'");
    await p.click("#btnSave");
    await p.waitFor("return document.getElementById('sDirty').textContent === 'Saved'");

    await p.click("#btnPlay");
    await p.waitFor("return document.body.dataset.mode === 'play'", [], 60000);
    await sleep(3500);
    let st = await p.js("return window.winterEditor.playState()");
    const crateY = st.bodies.Crate[1];
    check(Math.abs(crateY - 1.0) < 0.1, `dynamic crate landed on floor (y=${crateY.toFixed(3)}, expected about 1.0)`);
    check(Math.abs(st.bodies.Crate[0]) < 0.2, "crate stayed centred on the floor");
    check(st.grounded === true, "hero is standing on the floor");
    const heroY0 = st.character[1];
    check(Math.abs(heroY0 - 1.8) < 0.15, `hero rests at capsule centre y=${heroY0.toFixed(3)} (expected about 1.8)`);

    const heroX0 = st.character[0];
    await p.keyHold("d", 1000);
    await sleep(300);
    st = await p.js("return window.winterEditor.playState()");
    check(st.character[0] > heroX0 + 0.5, `D moves the hero (x ${heroX0.toFixed(2)} -> ${st.character[0].toFixed(2)})`);

    await p.tapKey(" ");
    await sleep(150);
    st = await p.js("return window.winterEditor.playState()");
    check(st.character[1] > heroY0 + 0.2, `Space makes the hero jump (y ${st.character[1].toFixed(2)})`);
    await sleep(2500);
    await p.shot("play-running.png");

    await p.tapKey("\uE00C"); // Escape
    await p.waitFor("return document.body.dataset.mode === 'edit'");
    const restored = await p.js("return document.querySelectorAll('#tree li').length");
    check(restored === 4, "Stop restores all four entities");
    await pick("Crate");
    check((await p.js("return document.getElementById('py').value")) === "4", "Stop restores the crate to its saved y=4");
    const onDisk = JSON.parse(await readFile(join(projectDir, "scenes", "main.scene.json"), "utf8"));
    check(onDisk.entities.some((e) => e.name === "Hero" && e.character), "scene on disk keeps the character component");
    await p.shot("after-stop.png");

    const errors = await p.js("return document.getElementById('console').textContent");
    check(!/Unexpected error|Could not load/.test(errors), "console has no errors");
    await p.close(sid);
    console.log("\nALL END-TO-END CHECKS PASSED. Screenshots in", work);
  } finally {
    driver.kill();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
