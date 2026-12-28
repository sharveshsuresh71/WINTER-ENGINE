// The winter:// editor file resolver (batch 2, items 24 and 28): what may be served from the editor
// folder, and what is refused. The editor is served from a custom scheme instead of file:// so its
// ES modules, the Jolt WASM and the Ozz WASM all load; this module decides what that scheme exposes.
// Plain Node, no Electron.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve as presolve, sep } from "node:path";

const require = createRequire(import.meta.url);
const { createUiResolver, MIME, HOST } = require("../desktop-electron/backend/static-server.cjs");

function setup() {
  const root = mkdtempSync(join(tmpdir(), "winter-static-"));
  mkdirSync(join(root, "engine", "physics"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<!doctype html>");
  writeFileSync(join(root, "engine", "physics", "world3d.js"), "// engine");
  mkdirSync(join(root, "engine", "vendor", "jolt"), { recursive: true });
  writeFileSync(join(root, "engine", "vendor", "jolt", "jolt-physics.js"), "// jolt");
  writeFileSync(join(root, ".hidden"), "secret");
  mkdirSync(join(root, ".git"), { recursive: true });
  writeFileSync(join(root, ".git", "config"), "x");
  return root;
}

test("serves editor files with the right content type", () => {
  const root = setup();
  const resolve = createUiResolver({ rootDir: root });
  const html = resolve("winter://ui/index.html");
  assert.equal(html.type, MIME[".html"]);
  assert.equal(presolve(html.file), presolve(join(root, "index.html")));
  const js = resolve("winter://ui/engine/physics/world3d.js");
  assert.equal(js.type, "text/javascript; charset=utf-8");
  const wasm = resolve("winter://ui/engine/vendor/jolt/jolt-physics.js");
  assert.equal(wasm.type, "text/javascript; charset=utf-8");
  assert.equal(resolve("winter://ui/").type, MIME[".html"], "the root serves index.html");
  assert.equal(resolve("winter://ui/engine/physics/world3d.js?v=2").type, "text/javascript; charset=utf-8", "query strings are ignored");
  assert.equal(resolve("winter://ui/engine/physics/world3d.js#x").type, "text/javascript; charset=utf-8");
});

test("refuses traversal, absolute paths, wrong hosts, missing files and directories", () => {
  const root = setup();
  const resolve = createUiResolver({ rootDir: root });
  assert.equal(resolve("winter://ui/../secret.txt"), null, "the URL parser collapses dot segments; the file does not exist");
  assert.equal(resolve("winter://ui/%2e%2e/%2e%2e/etc/passwd"), null, "encoded traversal is refused");
  assert.equal(resolve("winter://ui/engine/../../outside.js"), null);
  assert.equal(resolve("winter://ui/C:/windows/win.ini"), null, "drive letters are refused");
  assert.equal(resolve("winter://ui/\\windows\\win.ini"), null);
  assert.equal(resolve("winter://evil/index.html"), null, "only the ui host is served");
  assert.equal(resolve("http://ui/index.html"), null, "only the winter scheme is served");
  assert.equal(resolve("winter://ui/missing.js"), null, "missing files are 404");
  assert.equal(resolve("winter://ui/engine"), null, "directories are not files");
  assert.equal(resolve("winter://ui/.hidden"), null, "dot files are not served");
  assert.equal(resolve("winter://ui/.git/config"), null);
  assert.equal(resolve("not a url at all"), null);
  assert.equal(resolve(""), null);
});

test("a resolved path always stays inside the editor folder", () => {
  const root = setup();
  const resolve = createUiResolver({ rootDir: root });
  const cases = [
    "winter://ui/index.html",
    "winter://ui/engine/physics/world3d.js",
    "winter://ui/engine/vendor/jolt/jolt-physics.js",
    "winter://ui/",
  ];
  for (const url of cases) {
    const r = resolve(url);
    assert.ok(r, `${url} should resolve`);
    const full = presolve(r.file);
    assert.ok(full.startsWith(presolve(root) + sep) || full === presolve(root), `${url} resolved outside the editor folder: ${full}`);
  }
});

test("the MIME table covers every file type the editor loads", () => {
  for (const ext of [".html", ".js", ".css", ".json", ".wasm", ".png", ".jpg", ".webp", ".glb", ".ozz", ".ktx2", ".wav", ".ogg", ".mp3", ".svg", ".ico"]) {
    assert.ok(MIME[ext], `missing content type for ${ext}`);
  }
  assert.equal(HOST, "ui");
});