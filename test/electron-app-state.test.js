// Settings, recent projects, Save As, rename and the matching command handlers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { createAppState } = require("../desktop-electron/backend/app-state.cjs");
const project = require("../desktop-electron/backend/project.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-state-${tag}-`));
const fresh = (tag) => {
  const root = join(tempDir(tag), "game");
  project.createProject(root, "Demo");
  return root;
};

test("settings have defaults, persist across restarts, and reject unknown or bad values", () => {
  const dir = tempDir("settings");
  const a = createAppState({ dir });
  assert.deepEqual(a.settings(), { theme: "dark", recentLimit: 10, lastDirectory: "" });
  a.setSettings({ theme: "light", recentLimit: 5 });
  const b = createAppState({ dir }); // a restart
  assert.equal(b.settings().theme, "light");
  assert.equal(b.settings().recentLimit, 5);
  assert.throws(() => a.setSettings({ bogus: 1 }), /unknown setting/);
  assert.throws(() => a.setSettings(["nope"]), /must be an object/);
  a.setSettings({ theme: "neon", recentLimit: 999 }); // invalid values fall back to defaults
  assert.equal(a.settings().theme, "dark");
  assert.equal(a.settings().recentLimit, 10);
});

test("a damaged settings file is reset to defaults and reported, not fatal", () => {
  const dir = tempDir("damaged");
  writeFileSync(join(dir, "settings.json"), "{not json");
  const messages = [];
  const a = createAppState({ dir, onError: (m) => messages.push(m) });
  assert.equal(a.settings().theme, "dark");
  assert.match(messages[0], /settings.json is damaged/);
});

test("recent projects: newest first, no duplicates, capped by the limit, missing folders dropped", () => {
  const dir = tempDir("recent");
  const a = createAppState({ dir });
  const p1 = fresh("r1");
  const p2 = fresh("r2");
  const p3 = fresh("r3");
  a.addRecent(p1, "One");
  a.addRecent(p2, "Two");
  a.addRecent(p1, "One again");
  assert.deepEqual(a.recentProjects().map((r) => r.name), ["One again", "Two"]);
  a.setSettings({ recentLimit: 2 });
  a.addRecent(p3, "Three");
  assert.deepEqual(a.recentProjects().map((r) => r.name), ["Three", "One again"]);
  rmSync(p1, { recursive: true, force: true });
  assert.deepEqual(a.recentProjects().map((r) => r.name), ["Three"]);
  assert.deepEqual(createAppState({ dir }).recentProjects().map((r) => r.name), ["Three"]);
});

test("save as copies the whole project and leaves out links and temp files", () => {
  const root = fresh("saveas");
  writeFileSync(join(root, "assets", "note.txt"), "keep me");
  writeFileSync(join(root, "assets", "half.tmp"), "skip me");
  const outside = tempDir("outside");
  try {
    symlinkSync(outside, join(root, "link"), "dir");
  } catch (e) {
    if (e.code !== "EPERM" && e.code !== "EACCES") throw e;
  }
  const dest = join(tempDir("copy"), "Copy");
  const res = project.copyProjectTo(root, dest);
  assert.equal(res.path, dest);
  assert.equal(readFileSync(join(dest, "assets", "note.txt"), "utf8"), "keep me");
  assert.equal(existsSync(join(dest, "assets", "half.tmp")), false);
  assert.equal(existsSync(join(dest, "link")), false);
  // The copy opens as a project on its own.
  assert.equal(project.openProject(dest).name, "Demo");
});

test("save as refuses a destination inside the project, or a non-empty folder", () => {
  const root = fresh("saveas-bad");
  assert.throws(() => project.copyProjectTo(root, join(root, "inside")), /cannot be placed inside/);
  const busy = tempDir("busy");
  writeFileSync(join(busy, "x.txt"), "x");
  assert.throws(() => project.copyProjectTo(root, busy), /not empty/);
});

test("rename changes only the display name in the manifest", () => {
  const root = fresh("rename");
  const before = readFileSync(join(root, "scenes/main.scene.json"), "utf8");
  project.renameProject(root, "Renamed Game");
  assert.equal(project.openProject(root).name, "Renamed Game");
  assert.equal(readFileSync(join(root, "scenes/main.scene.json"), "utf8"), before);
  assert.throws(() => project.renameProject(root, "   "), /1 to 120/);
});

test("the editor commands expose settings, recent projects, save as and rename with validation", () => {
  const dir = tempDir("commands");
  const appState = createAppState({ dir });
  const invoke = createInvoker({
    settingsPath: join(dir, "ai.json"),
    secrets: { save() {}, load: () => null, has: () => false },
    appState,
  });
  invoke("app_settings_set", { patch: { theme: "light" } });
  assert.equal(invoke("app_settings_get", {}).theme, "light");
  const root = fresh("cmd");
  invoke("recent_add", { path: root, name: "Cmd" });
  assert.equal(invoke("recent_list", {})[0].name, "Cmd");
  invoke("project_rename", { path: root, name: "Command Game" });
  assert.equal(project.openProject(root).name, "Command Game");
  const copy = invoke("project_save_as", { path: root, dest: join(tempDir("cmd-copy"), "c") });
  assert.equal(copy.files, 2); // winter.project.json and the main scene
  assert.throws(() => invoke("project_rename", { path: root, name: 42 }), /name must be text/);
  assert.throws(() => invoke("recent_add", { path: 7 }), /path must be text/);
});
