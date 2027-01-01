// Tests for the Electron AI backend: settings, key handling, provider client against a fake fetch,
// and the two ported tools with their approval gate and rollback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const ai = require("../desktop-electron/backend/ai.cjs");
const project = require("../desktop-electron/backend/project.cjs");
const { createInvoker } = require("../desktop-electron/backend/commands.cjs");

const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-ai-${tag}-`));
const memorySecrets = () => {
  const store = new Map();
  return {
    save: (p, k) => store.set(p, k),
    load: (p) => (store.has(p) ? store.get(p) : null),
    has: (p) => store.has(p),
    _store: store,
  };
};
const okFetch = (text, seen = []) => async (url, init) => {
  seen.push({ url, init });
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
};
const fresh = (tag) => {
  const root = join(tempDir(tag), "game");
  project.createProject(root, "Demo");
  return root;
};

test("settings save and load round-trip, and keys never appear in the settings file", () => {
  const dir = tempDir("settings");
  const settingsPath = join(dir, "ai-settings.json");
  const secrets = memorySecrets();
  const invoke = createInvoker({ settingsPath, secrets, fetchImpl: okFetch("x") });
  const name = invoke("ai_save_api_key", { provider: "openai", key: "sk-secret-123" });
  assert.equal(name, "winter-openai");
  invoke("ai_save_settings", { provider: "openai", model_id: "gpt-x", key_credential_name: name, base_url: "https://api.example.com/v1", headers: {} });
  const loaded = JSON.parse(invoke("ai_load_settings", {}));
  assert.equal(loaded.model_id, "gpt-x");
  assert.equal(invoke("ai_has_api_key", { provider: "openai" }), true);
  assert.equal(readFileSync(settingsPath, "utf8").includes("sk-secret-123"), false);
});

test("settings reject a bad provider name and an empty key", () => {
  const invoke = createInvoker({ settingsPath: join(tempDir("bad"), "s.json"), secrets: memorySecrets() });
  assert.throws(() => invoke("ai_save_settings", { provider: "../evil", model_id: "m", base_url: "https://x" }), /provider name/);
  assert.throws(() => invoke("ai_save_api_key", { provider: "openai", key: "   " }), /empty/);
});

test("connection test sends the key as a bearer token and returns the reply", async () => {
  const seen = [];
  const secrets = memorySecrets();
  const settingsPath = join(tempDir("conn"), "s.json");
  const invoke = createInvoker({ settingsPath, secrets, fetchImpl: okFetch("OK", seen) });
  const name = invoke("ai_save_api_key", { provider: "openai", key: "sk-abc" });
  invoke("ai_save_settings", { provider: "openai", model_id: "m1", key_credential_name: name, base_url: "https://api.example.com/v1" });
  const reply = await invoke("ai_test_connection", {});
  assert.equal(reply, "OK");
  assert.equal(seen[0].url, "https://api.example.com/v1/chat/completions");
  assert.equal(seen[0].init.headers.authorization, "Bearer sk-abc");
});

test("provider errors redact the key and surface the HTTP status", async () => {
  const secrets = memorySecrets();
  const settingsPath = join(tempDir("err"), "s.json");
  const failing = async () => new Response("bad key sk-leak-999 rejected", { status: 401 });
  const invoke = createInvoker({ settingsPath, secrets, fetchImpl: failing });
  const name = invoke("ai_save_api_key", { provider: "openai", key: "sk-leak-999" });
  invoke("ai_save_settings", { provider: "openai", model_id: "m1", key_credential_name: name, base_url: "https://api.example.com/v1" });
  await assert.rejects(invoke("ai_test_connection", {}), (e) => {
    assert.match(e.message, /HTTP 401/);
    assert.equal(e.message.includes("sk-leak-999"), false);
    return true;
  });
});

test("chat rejects bad message lists and returns the model text", async () => {
  const secrets = memorySecrets();
  const settingsPath = join(tempDir("chat"), "s.json");
  const invoke = createInvoker({ settingsPath, secrets, fetchImpl: okFetch("hello there") });
  invoke("ai_save_settings", { provider: "openai", model_id: "m1", base_url: "https://api.example.com/v1" });
  await assert.rejects(invoke("ai_chat", { messages: JSON.stringify([{ role: "robot", content: "x" }]) }), /valid role/);
  await assert.rejects(invoke("ai_chat", { messages: "[]" }), /1 to 200/);
  assert.equal(await invoke("ai_chat", { messages: JSON.stringify([{ role: "user", content: "hi" }]) }), "hello there");
});

test("validateConfig requires an http(s) URL and a model", () => {
  assert.throws(() => ai.validateConfig({ baseUrl: "ftp://x", model: "m" }), /http or https/);
  assert.throws(() => ai.validateConfig({ baseUrl: "https://x", model: "  " }), /model is required/);
  assert.throws(() => ai.validateConfig({ baseUrl: "not a url", model: "m" }), /valid URL/);
});

test("tool list shows read-only and approval-required permissions the editor expects", () => {
  const invoke = createInvoker({ settingsPath: join(tempDir("tools"), "s.json"), secrets: memorySecrets() });
  const tools = JSON.parse(invoke("ai_list_tools_cmd", {}));
  assert.equal(tools.find((t) => t.name === "read_project_file").permission, "read-only");
  assert.equal(tools.find((t) => t.name === "write_project_file").permission, "approval-required");
});

test("read tool returns file content inside the project and refuses paths that leave it", () => {
  const root = fresh("read");
  writeFileSync(join(root, "assets/notes.txt"), "hello");
  const invoke = createInvoker({ settingsPath: join(tempDir("r"), "s.json"), secrets: memorySecrets() });
  const ok = JSON.parse(invoke("ai_execute_tool", { project_root: root, tool_name: "read_project_file", arguments: JSON.stringify({ path: "assets/notes.txt" }), approved: false }));
  assert.equal(ok.ok, true);
  assert.equal(ok.result.content, "hello");
  const bad = JSON.parse(invoke("ai_execute_tool", { project_root: root, tool_name: "read_project_file", arguments: JSON.stringify({ path: "../outside.txt" }), approved: false }));
  assert.equal(bad.ok, false);
});

test("write tool needs approval, writes all files, and rolls back when a later write fails", () => {
  const root = fresh("write");
  writeFileSync(join(root, "keep.txt"), "original");
  // Without approval nothing is written.
  const denied = ai.executeTool(root, "write_project_file", JSON.stringify({ files: [{ path: "keep.txt", content: "changed" }] }), false);
  assert.equal(denied.ok, false);
  assert.equal(readFileSync(join(root, "keep.txt"), "utf8"), "original");
  // With approval, both files are written.
  const done = ai.executeTool(root, "write_project_file", JSON.stringify({ files: [{ path: "keep.txt", content: "changed" }, { path: "new/a.txt", content: "a" }] }), true);
  assert.equal(done.ok, true);
  assert.equal(readFileSync(join(root, "keep.txt"), "utf8"), "changed");
  // A later file that cannot be written (its folder name is an existing file) rolls back the first.
  writeFileSync(join(root, "blocked"), "i am a file");
  const failed = ai.executeTool(root, "write_project_file", JSON.stringify({ files: [{ path: "keep.txt", content: "again" }, { path: "blocked/x.txt", content: "x" }] }), true);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /rolled back/);
  assert.equal(readFileSync(join(root, "keep.txt"), "utf8"), "changed");
});

test("write tool refuses duplicate paths and symlink escapes", (t) => {
  const root = fresh("write2");
  const dup = ai.executeTool(root, "write_project_file", JSON.stringify({ files: [{ path: "a.txt", content: "1" }, { path: "a.txt", content: "2" }] }), true);
  assert.equal(dup.ok, false);
  const outside = tempDir("outside");
  try {
    symlinkSync(outside, join(root, "link"), "dir");
  } catch (e) {
    if (e.code === "EPERM" || e.code === "EACCES") return t.skip("symlinks need Developer Mode or admin rights on this Windows install");
    throw e;
  }
  const esc = ai.executeTool(root, "write_project_file", JSON.stringify({ files: [{ path: "link/evil.txt", content: "x" }] }), true);
  assert.equal(esc.ok, false);
  assert.equal(existsSync(join(outside, "evil.txt")), false);
});

test("tools that are not ported yet say so clearly", () => {
  const r = ai.executeTool("/tmp", "nonexistent_tool", "{}", false);
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown tool/);
});

test("real AI engine tools inspect scenes, create entities, add terrain, and check missing assets", () => {
  const root = tempDir("ai-tools");
  project.createProject(root, "AiDemo");

  const toolsRes = ai.executeTool(root, "list_tools", "{}", false);
  assert.equal(toolsRes.ok, true);
  assert.ok(Array.isArray(toolsRes.result.tools));

  const denied = ai.executeTool(root, "create_entity", JSON.stringify({ scene: "scenes/main.scene.json", name: "Hero" }), false);
  assert.equal(denied.ok, false);
  assert.match(denied.error, /approval/i);

  const created = ai.executeTool(root, "create_entity", JSON.stringify({ scene: "scenes/main.scene.json", name: "Hero" }), true);
  assert.equal(created.ok, true);
  assert.equal(created.result.entity.name, "Hero");

  const terr = ai.executeTool(root, "add_terrain", JSON.stringify({ scene: "scenes/main.scene.json", name: "Ground" }), true);
  assert.equal(terr.ok, true);
  assert.ok(terr.result.entity.terrain);

  const inspected = ai.executeTool(root, "inspect_scene", JSON.stringify({ scene: "scenes/main.scene.json" }), false);
  assert.equal(inspected.ok, true);
  assert.ok(inspected.result.scene.entities.some((e) => e.name === "Hero"));
  assert.ok(inspected.result.scene.entities.some((e) => e.name === "Ground"));

  const missing = ai.executeTool(root, "check_missing_assets", JSON.stringify({ scene: "scenes/main.scene.json" }), false);
  assert.equal(missing.ok, true);
  assert.deepEqual(missing.result.missing, []);

  // Newly implemented tools
  const projRes = ai.executeTool(root, "inspect_project", "{}", false);
  assert.equal(projRes.ok, true);
  const scenesRes = ai.executeTool(root, "list_scenes", "{}", false);
  assert.equal(scenesRes.ok, true);
  assert.ok(scenesRes.result.scenes.includes("scenes/main.scene.json"));
  const findRes = ai.executeTool(root, "find_entities", JSON.stringify({ scene: "scenes/main.scene.json", query: "hero" }), false);
  assert.equal(findRes.ok, true);
  assert.equal(findRes.result.entities.length, 1);
  const heroId = findRes.result.entities[0].id;
  const oneRes = ai.executeTool(root, "inspect_entity", JSON.stringify({ scene: "scenes/main.scene.json", id: heroId }), false);
  assert.equal(oneRes.ok, true);
  assert.equal(oneRes.result.entity.name, "Hero");
  const validRes = ai.executeTool(root, "validate_scene", JSON.stringify({ scene: "scenes/main.scene.json" }), false);
  assert.equal(validRes.ok, true);
  const txRes = ai.executeTool(root, "set_transform", JSON.stringify({ scene: "scenes/main.scene.json", id: heroId, position: [1, 2, 3] }), true);
  assert.equal(txRes.ok, true);
  assert.deepEqual(txRes.result.entity.transform.position, [1, 2, 3]);
  const renRes = ai.executeTool(root, "rename_entity", JSON.stringify({ scene: "scenes/main.scene.json", id: heroId, name: "Player" }), true);
  assert.equal(renRes.ok, true);
  assert.equal(renRes.result.entity.name, "Player");
  const dupRes = ai.executeTool(root, "duplicate_entity", JSON.stringify({ scene: "scenes/main.scene.json", id: heroId }), true);
  assert.equal(dupRes.ok, true);
  assert.notEqual(dupRes.result.entity.id, heroId);
  const delRes = ai.executeTool(root, "delete_entity", JSON.stringify({ scene: "scenes/main.scene.json", id: dupRes.result.entity.id }), true);
  assert.equal(delRes.ok, true);
  assert.equal(ai.executeTool(root, "run_build", "{}", false).ok, false);
  assert.equal(ai.executeTool(root, "run_tests", "{}", false).ok, false);
  const diagRes = ai.executeTool(root, "get_diagnostics", "{}", false);
  assert.equal(diagRes.ok, true);
  assert.ok(diagRes.result.sceneCount >= 1);
  assert.equal(ai.executeTool(root, "overwrite_asset", JSON.stringify({ path: "assets/test.txt", content: "hi" }), false).ok, false);
  const assetRes = ai.executeTool(root, "overwrite_asset", JSON.stringify({ path: "assets/test.txt", content: "hi" }), true);
  assert.equal(assetRes.ok, true);
  assert.equal(assetRes.result.bytes, 2);
  const outsideAsset = ai.executeTool(root, "overwrite_asset", JSON.stringify({ path: "scenes/evil.txt", content: "hi" }), true);
  assert.equal(outsideAsset.ok, false);
  const cfgRes = ai.executeTool(root, "modify_project_config", JSON.stringify({ patch: { description: "Updated" } }), true);
  assert.equal(cfgRes.ok, true);
  assert.ok(cfgRes.result.updatedKeys.includes("description"));
});

test("actual ai.TOOLS registry has 29 tools with enforced permissions", () => {
  assert.equal(ai.TOOLS.length, 29);
  const readOnly = new Set([
    "read_project_file", "list_tools", "inspect_project", "list_scenes",
    "find_entities", "inspect_entity", "inspect_assets", "validate_scene",
    "inspect_scene", "check_missing_assets", "get_diagnostics",
    "inspect_assets_alias", "get_diagnostics_alias",
  ]);
  for (const tool of ai.TOOLS) {
    const expected = readOnly.has(tool.name) ? "read-only" : "approval-required";
    assert.equal(tool.permission, expected, `unexpected permission for ${tool.name}`);
  }
});

test("runtime enforcement: every approval-required tool rejects approved=false", async () => {
  const root = tempDir("ai-perm-enforce");
  project.createProject(root, "PermDemo");
  const sampleArgs = {
    write_project_file: { files: [{ path: "notes.txt", content: "x" }] },
    create_entity: { scene: "scenes/main.scene.json", name: "Denied" },
    add_terrain: { scene: "scenes/main.scene.json", name: "DeniedTerrain" },
    delete_entity: { scene: "scenes/main.scene.json", id: 1 },
    set_transform: { scene: "scenes/main.scene.json", id: 1, position: [0, 0, 0] },
    rename_entity: { scene: "scenes/main.scene.json", id: 1, name: "Denied" },
    duplicate_entity: { scene: "scenes/main.scene.json", id: 1 },
    set_component: { scene: "scenes/main.scene.json", id: 1, component: "tag", value: "x" },
    save_scene: { scene: "scenes/main.scene.json", data: { entities: [] } },
    run_build: {},
    run_tests: { testFile: "test/toolchain.test.js" },
    overwrite_asset: { path: "assets/x.txt", content: "x" },
    modify_project_config: { patch: { description: "x" } },
  };
  for (const tool of ai.TOOLS.filter((t) => t.permission === "approval-required")) {
    const args = JSON.stringify(sampleArgs[tool.name] ?? {});
    const res = await ai.executeToolAsync(root, tool.name, args, false);
    assert.equal(res.ok, false, `expected ${tool.name} to be denied without approval`);
  }
});
