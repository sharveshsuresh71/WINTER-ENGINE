// Tests for the Three.js ("summer") project path: manifest fallback and the local preview server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const project = require("../desktop-electron/backend/project.cjs");
const preview = require("../desktop-electron/backend/preview.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-preview-${tag}-`));
function summerProject() {
  const root = join(tempDir("summer"), "scene-app");
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(root, "summer.json"), JSON.stringify({ name: "Scene App", defaultScene: "index.html", engineVersion: "summer" }));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>Scene</title>");
  writeFileSync(join(root, "assets", "app.js"), "console.log('hi');");
  writeFileSync(join(root, ".secret"), "do not serve");
  return root;
}

test("open reads summer.json and returns the fields the editor needs", () => {
  const root = summerProject();
  const m = project.openProject(root);
  assert.deepEqual(m, { name: "Scene App", defaultScene: "index.html", engineVersion: "summer" });
});

test("a folder with a winter manifest still opens as a WINTER project", () => {
  const root = join(tempDir("winter"), "game");
  project.createProject(root, "Demo");
  assert.equal(project.openProject(root).formatVersion, 1);
});

test("the preview serves index.html and assets with the right types, and nothing else", async () => {
  const root = summerProject();
  const url = await preview.startPreview(root);
  try {
    const home = await fetch(url);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type"), /text\/html/);
    assert.match(await home.text(), /<title>Scene<\/title>/);
    const js = await fetch(`${url}assets/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type"), /javascript/);
    assert.equal((await fetch(`${url}.secret`)).status, 404);
    assert.equal((await fetch(`${url}assets/..%2F..%2Fetc%2Fpasswd`)).status, 404);
    assert.equal((await fetch(`${url}missing.png`)).status, 404);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
  } finally {
    preview.stopPreview();
  }
});

test("the preview refuses a folder that is not a Three.js project", async () => {
  const root = join(tempDir("notsummer"), "game");
  project.createProject(root, "Demo");
  await assert.rejects(preview.startPreview(root), /not a Three.js project/);
});

test("a second launch replaces the first preview, and the first stops answering", async () => {
  const root = summerProject();
  const first = await preview.startPreview(root);
  const second = await preview.startPreview(root);
  assert.notEqual(first, second);
  assert.equal(preview.previewUrl(), second);
  preview.stopPreview();
  assert.equal(preview.previewUrl(), null);
});

test("the preview returns only localhost URLs, which the desktop shell is allowed to open", async () => {
  const url = await preview.startPreview(summerProject());
  try {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  } finally {
    preview.stopPreview();
  }
});

test("the preview refuses to serve through a symlink", async (t) => {
  const root = summerProject();
  const outside = tempDir("outside-preview");
  writeFileSync(join(outside, "secret.txt"), "x");
  try {
    symlinkSync(outside, join(root, "linked"), "dir");
  } catch (e) {
    if (e.code === "EPERM" || e.code === "EACCES") return t.skip("symlinks need Developer Mode or admin rights on this Windows install");
    throw e;
  }
  const url = await preview.startPreview(root);
  try {
    assert.equal((await fetch(`${url}linked/secret.txt`)).status, 404);
  } finally {
    preview.stopPreview();
  }
});

test("the project_threejs_launch command starts the preview and returns its URL", async () => {
  const invoke = createInvoker({ settingsPath: join(tempDir("cmd"), "s.json"), secrets: { save() {}, load: () => null, has: () => false } });
  const url = await invoke("project_threejs_launch", { path: summerProject() });
  try {
    assert.match(url, /^http:\/\/127\.0\.0\.1:/);
    assert.equal((await fetch(url)).status, 200);
  } finally {
    preview.stopPreview();
  }
});
