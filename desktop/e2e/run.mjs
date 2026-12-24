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

<<<<<<< HEAD
// A real 1-second 440 Hz mono WAV (8 kHz, 16-bit), written so the import path sees a valid file.
function makeWav() {
  const rate = 8000, n = rate, data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8);
  h.write("fmt ", 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

=======
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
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
<<<<<<< HEAD
  async chord(modifier, key) {
    await call("POST", `${this.s}/actions`, { actions: [{ type: "key", id: "kb", actions: [
      { type: "keyDown", value: modifier }, { type: "keyDown", value: key },
      { type: "keyUp", value: key }, { type: "keyUp", value: modifier }] }] });
  }
=======
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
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
<<<<<<< HEAD

    // Audio: import a real WAV through the import field; it becomes an entity with an audio component.
    const wavPath = join(work, "tone.wav");
    await writeFile(wavPath, makeWav());
    await p.type("#importPath", wavPath);
    await p.click("#btnImport");
    await p.waitFor("return document.querySelectorAll('#tree li').length === 5");
    check(existsSync(join(projectDir, "assets", "tone.wav")), "WAV copied into project assets");
    check((await p.js("return document.getElementById('aAsset').value")) === "assets/tone.wav", "imported sound is set on its entity");
=======
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    await p.click("#btnSave");
    await p.waitFor("return document.getElementById('sDirty').textContent === 'Saved'");

    await p.click("#btnPlay");
    await p.waitFor("return document.body.dataset.mode === 'play'", [], 60000);
<<<<<<< HEAD
    const audioNow = await p.js("return window.winterEditor.audio()");
    check(audioNow.voices.length === 1 && audioNow.voices[0].asset === "assets/tone.wav", `Play starts the sound (voices: ${audioNow.voices.length}, context: ${audioNow.contextState})`);
=======
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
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
<<<<<<< HEAD
    check(restored === 5, "Stop restores all five entities");
    check((await p.js("return window.winterEditor.audio().voices.length")) === 0, "Stop releases the sound");
=======
    check(restored === 4, "Stop restores all four entities");
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    await pick("Crate");
    check((await p.js("return document.getElementById('py').value")) === "4", "Stop restores the crate to its saved y=4");
    const onDisk = JSON.parse(await readFile(join(projectDir, "scenes", "main.scene.json"), "utf8"));
    check(onDisk.entities.some((e) => e.name === "Hero" && e.character), "scene on disk keeps the character component");
    await p.shot("after-stop.png");

<<<<<<< HEAD
    // Repeated Play/Stop cycles: each Play must start with exactly the scene's physics bodies (floor,
    // crate and hero's controller = 3), each Stop must release all of them, and the scene must come back.
    const heapSamples = [];
    for (let cycle = 1; cycle <= 3; cycle++) {
      await p.click("#btnPlay");
      await p.waitFor("return document.body.dataset.mode === 'play'", [], 60000);
      await sleep(2500);
      const live = await p.js("return window.winterEditor.bodies()");
      check(live === 3, `cycle ${cycle}: Play has exactly 3 physics bodies (got ${live})`);
      const cs = await p.js("return window.winterEditor.playState()");
      check(Math.abs(cs.bodies.Crate[1] - 1.0) < 0.1, `cycle ${cycle}: crate settled on the floor`);
      check(cs.grounded === true, `cycle ${cycle}: hero grounded`);
      heapSamples.push(await p.js("return window.winterEditor.wasmHeapBytes()"));
      await p.tapKey("\uE00C");
      await p.waitFor("return document.body.dataset.mode === 'edit'");
      check((await p.js("return window.winterEditor.bodies()")) === 0, `cycle ${cycle}: Stop leaves no physics bodies`);
      check((await p.js("return window.winterEditor.audio().voices.length")) === 0, `cycle ${cycle}: Stop leaves no sound voices`);
      check((await p.js("return document.querySelectorAll('#tree li').length")) === 5, `cycle ${cycle}: scene restored to five entities`);
    }
    console.log(`wasm heap bytes per Play cycle: ${heapSamples.join(", ")}`);
    check(heapSamples.every((h) => h > 0), "WASM heap was in use during every Play");

    // Undo and redo with real Ctrl+Z / Ctrl+Y. Focus must be off the inputs so the app handles the keys.
    await pick("Hero");
    await p.type("#px", "-1");
    await p.js("document.activeElement.blur()");
    await sleep(200);
    check((await p.js("return document.getElementById('px').value")) === "-1", "Hero x edited to -1");
    await p.chord("\uE009", "z");
    await sleep(300);
    check((await p.js("return document.getElementById('px').value")) === "-3", "Ctrl+Z restores Hero x to -3");
    await p.chord("\uE009", "y");
    await sleep(300);
    check((await p.js("return document.getElementById('px').value")) === "-1", "Ctrl+Y redoes the edit (x=-1)");
    await p.chord("\uE009", "z");
    await sleep(300);

=======
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    const errors = await p.js("return document.getElementById('console').textContent");
    check(!/Unexpected error|Could not load/.test(errors), "console has no errors");
    await p.close(sid);
    console.log("\nALL END-TO-END CHECKS PASSED. Screenshots in", work);
  } finally {
    driver.kill();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
