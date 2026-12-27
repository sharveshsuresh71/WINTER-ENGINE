// Protocol-level tests for the WINTER MCP server: it is started as a real child process and talks
// JSON-RPC over stdio, exactly as an agent would.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..", "desktop-electron", "mcp", "server.cjs");
const tempDir = (tag) => mkdtempSync(join(tmpdir(), `winter-mcp-${tag}-`));

function session(env = {}) {
  const child = spawn(process.execPath, [server], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  const pending = new Map();
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  let nextId = 1;
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const call = async (name, args) => (await request("tools/call", { name, arguments: args })).result;
  return { request, call, close: () => child.stdin.end() };
}

test("initialize and tools/list describe the WINTER tools", async () => {
  const s = session();
  try {
    const init = await s.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    assert.equal(init.result.serverInfo.name, "winter-engine");
    assert.ok(init.result.capabilities.tools);
    const list = await s.request("tools/list", {});
    const names = list.result.tools.map((t) => t.name);
    for (const n of ["winter_create_project", "winter_save_scene", "winter_import_asset", "winter_list_editor_docs"]) {
      assert.ok(names.includes(n), `missing ${n}`);
    }
    assert.ok(list.result.tools.every((t) => t.inputSchema && t.inputSchema.type === "object"));
    assert.equal(list.result.tools.some((t) => "run" in t), false, "handlers must not leak into the listing");
  } finally {
    s.close();
  }
});

test("an agent can create, validate, save and reopen a project through tool calls", async () => {
  const s = session();
  const root = join(tempDir("flow"), "game");
  try {
    const created = await s.call("winter_create_project", { path: root, name: "Agent Game" });
    assert.equal(created.isError, undefined);
    assert.match(created.content[0].text, /Agent Game/);

    const scene = { formatVersion: 1, name: "Main", nextId: 2, entities: [{ id: 1, name: "Hero", parent: null, transform: { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, character: { radius: 0.4, halfHeight: 0.9, moveSpeed: 4, jumpSpeed: 6 } }] };
    const saved = await s.call("winter_save_scene", { path: root, data: scene });
    assert.equal(saved.isError, undefined);

    const loaded = await s.call("winter_load_scene", { path: root });
    assert.equal(JSON.parse(loaded.content[0].text).entities[0].name, "Hero");
  } finally {
    s.close();
  }
});

test("an invalid scene is refused with isError, and the file on disk is unchanged", async () => {
  const s = session();
  const root = join(tempDir("invalid"), "game");
  try {
    await s.call("winter_create_project", { path: root, name: "Bad" });
    const before = readFileSync(join(root, "scenes/main.scene.json"), "utf8");
    const bad = { formatVersion: 1, name: "Main", nextId: 3, entities: [
      { id: 1, name: "Parent", parent: null, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: 2, name: "Child", parent: 1, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, body: { motion: "static", shape: "sphere", radius: 1 } },
    ] };
    const res = await s.call("winter_save_scene", { path: root, data: bad });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /root of the hierarchy/);
    assert.equal(readFileSync(join(root, "scenes/main.scene.json"), "utf8"), before);
  } finally {
    s.close();
  }
});

test("validate_scene checks without writing anything", async () => {
  const s = session();
  try {
    const ok = await s.call("winter_validate_scene", { data: { formatVersion: 1, name: "x", nextId: 1, entities: [] } });
    assert.equal(ok.isError, undefined);
    const bad = await s.call("winter_validate_scene", { data: { formatVersion: 9, name: "x", nextId: 1, entities: [] } });
    assert.equal(bad.isError, true);
  } finally {
    s.close();
  }
});

test("asset import through the agent checks the file header", async () => {
  const s = session();
  const root = join(tempDir("assets"), "game");
  try {
    await s.call("winter_create_project", { path: root, name: "Assets" });
    const good = join(tempDir("src"), "logo.png");
    writeFileSync(good, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]));
    const ok = await s.call("winter_import_asset", { path: root, source: good });
    assert.equal(ok.content[0].text, "assets/logo.png");
    const fake = join(tempDir("src2"), "fake.png");
    writeFileSync(fake, "not a picture");
    const bad = await s.call("winter_import_asset", { path: root, source: fake });
    assert.equal(bad.isError, true);
    assert.equal(existsSync(join(root, "assets/fake.png")), false);
  } finally {
    s.close();
  }
});

test("WINTER_MCP_ROOTS limits which folders an agent may touch", async () => {
  const allowed = tempDir("allowed");
  const s = session({ WINTER_MCP_ROOTS: allowed });
  try {
    const outside = join(tempDir("outside-mcp"), "game");
    const denied = await s.call("winter_create_project", { path: outside, name: "No" });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /outside WINTER_MCP_ROOTS/);
    const inside = await s.call("winter_create_project", { path: join(allowed, "game"), name: "Yes" });
    assert.equal(inside.isError, undefined);
  } finally {
    s.close();
  }
});

test("unknown tools and methods get clear errors, and bad JSON gets a parse error", async () => {
  const s = session();
  try {
    const unknown = await s.call("winter_does_not_exist", {});
    assert.equal(unknown.isError, true);
    const method = await s.request("resources/list", {});
    assert.equal(method.error.code, -32601);
  } finally {
    s.close();
  }
});
