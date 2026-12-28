// IPC boundary validation (batch 2, item 28): command names and argument shapes are enforced before
// a handler runs, dialog options are whitelisted, and every path-like command argument is checked.
// Plain Node, no Electron — the sanitizers and the invoker are ordinary modules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { sanitizeInvokeArgs, sanitizeDialogOptions, requirePath } = require("../desktop-electron/backend/sanitize.cjs");
const { createInvoker, PATH_ARGS } = require("../desktop-electron/backend/commands.cjs");

const memorySecrets = () => ({ save: () => {}, load: () => null, has: () => false });
const invoker = createInvoker({
  settingsPath: join(mkdtempSync(join(tmpdir(), "winter-ipcv-")), "ai-settings.json"),
  secrets: memorySecrets(),
});

test("command names and argument shapes are enforced", () => {
  assert.throws(() => sanitizeInvokeArgs(42, {}), /invalid command/);
  assert.throws(() => sanitizeInvokeArgs("", {}), /invalid command/);
  assert.throws(() => sanitizeInvokeArgs("x".repeat(101), {}), /invalid command/);
  assert.throws(() => sanitizeInvokeArgs("scene_load", "nope"), /must be an object/);
  assert.throws(() => sanitizeInvokeArgs("scene_load", [1, 2]), /must be an object/);
  assert.throws(() => sanitizeInvokeArgs("scene_load", 7), /must be an object/);
  assert.deepEqual(sanitizeInvokeArgs("scene_load", undefined), {});
  assert.deepEqual(sanitizeInvokeArgs("scene_load", null), {});
  assert.deepEqual(sanitizeInvokeArgs("scene_load", { path: "/x", scene: "main.json" }), { path: "/x", scene: "main.json" });
  assert.throws(() => sanitizeInvokeArgs("x", { bad: () => {} }), /unsupported argument type/);
  assert.throws(() => sanitizeInvokeArgs("x", { bad: Symbol("s") }), /unsupported argument type/);
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => sanitizeInvokeArgs("x", { cyclic }), /cyclic/);
});

test("dialog options are whitelisted", () => {
  const out = sanitizeDialogOptions({
    title: "Open",
    defaultPath: "C:/games",
    properties: ["openDirectory", "launchWhatever", 42],
    message: "pick one",
    buttonLabel: "Go",
    filters: [{ name: "Projects", extensions: ["json", "bin", 9] }, { nope: true }],
    evil: { nested: true },
  });
  assert.deepEqual(out, {
    title: "Open",
    defaultPath: "C:/games",
    properties: ["openDirectory"],
    message: "pick one",
    buttonLabel: "Go",
    filters: [{ name: "Projects", extensions: ["json", "bin"] }],
  });
  assert.deepEqual(sanitizeDialogOptions(undefined), {});
  assert.deepEqual(sanitizeDialogOptions(null), {});
  assert.deepEqual(sanitizeDialogOptions({ properties: "openDirectory" }), {}, "a string is not a list of properties");
  assert.throws(() => sanitizeDialogOptions(42), /must be an object/);
  // Long values are bounded, not truncated into something else.
  const long = sanitizeDialogOptions({ title: "t".repeat(500), defaultPath: "p".repeat(9000) });
  assert.equal(long.title.length, 200);
  assert.equal(long.defaultPath.length, 4000);
});

test("requirePath refuses wrong types, empty strings and NUL", () => {
  assert.equal(requirePath("/some/path", "path"), "/some/path");
  assert.throws(() => requirePath(42, "path"), /path must be a path/);
  assert.throws(() => requirePath("", "path"), /path must be a path/);
  assert.throws(() => requirePath(undefined, "path"), /path must be a path/);
  assert.throws(() => requirePath("a\0b", "path"), /NUL/);
  assert.throws(() => requirePath("p".repeat(4001), "path"), /too long/);
});

test("the path-argument table covers the project commands", () => {
  for (const cmd of ["project_create", "project_open", "scene_load", "scene_save", "asset_read", "asset_import", "editor_doc_save", "project_backup", "project_restore", "session_begin", "recovery_write", "terrain_add", "gameplay_save_list"]) {
    assert.ok(PATH_ARGS[cmd], `${cmd} should validate its path arguments`);
    assert.ok(PATH_ARGS[cmd].length >= 1);
  }
  assert.ok(Object.keys(PATH_ARGS).length >= 35, "the table covers the whole command set");
});

test("every path-taking command rejects a wrong-typed path before the handler runs", () => {
  for (const [cmd, keys] of Object.entries(PATH_ARGS)) {
    for (const key of keys) {
      const bad = {};
      for (const k of keys) bad[k] = k === key ? 12345 : "x"; // one wrong type, the rest plausible
      assert.throws(() => invoker(cmd, bad), new RegExp(`${key} must be a path`), `${cmd}.${key}`);
    }
  }
});

test("a valid path reaches the handler and fails for a real reason, not a type reason", () => {
  const missing = join(mkdtempSync(join(tmpdir(), "winter-ipcv-")), "no-such-project");
  assert.throws(() => invoker("project_open", { path: missing }), /not a WINTER project/);
  assert.throws(() => invoker("scene_load", { path: missing, scene: "x.json" }), /ENOENT|not a WINTER project|no such/i);
  assert.throws(() => invoker("unknown_command", {}), /unknown command/);
});