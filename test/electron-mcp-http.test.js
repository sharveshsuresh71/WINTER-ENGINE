// HTTP transport tests: real HTTP requests against the WINTER MCP server, with auth and the
// same tools as the stdio transport.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "winter-mcp-http-allowed-"));
process.env.WINTER_MCP_ROOTS = root;
const require = createRequire(import.meta.url);
const { createHttpServer } = require("../desktop-electron/mcp/http.cjs");

const TOKEN = "test-token-0123456789abcdef";

async function start() {
  const srv = createHttpServer({ token: TOKEN });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, url: `http://127.0.0.1:${srv.address().port}/mcp` };
}
const post = (url, body, headers = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const authed = { authorization: `Bearer ${TOKEN}` };

test("requests without the bearer token are refused", async () => {
  const { srv, url } = await start();
  try {
    const res = await post(url, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate"), /Bearer/);
    const wrong = await post(url, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { authorization: "Bearer nope-nope-nope-nope" });
    assert.equal(wrong.status, 401);
  } finally {
    srv.close();
  }
});

test("the server refuses to start with a short token", () => {
  assert.throws(() => createHttpServer({ token: "short" }), /at least 16/);
});

test("initialize, tools/list and tools/call work over HTTP with the token", async () => {
  const { srv, url } = await start();
  try {
    const init = await (await post(url, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, authed)).json();
    assert.equal(init.result.serverInfo.name, "winter-engine");
    // Remote HTTP is read-only by design: write tools are hidden from the list and refused when called.
    const list = await (await post(url, { jsonrpc: "2.0", id: 2, method: "tools/list" }, authed)).json();
    assert.ok(list.result.tools.some((t) => t.name === "winter_open_project"), "read tools are listed");
    assert.equal(list.result.tools.some((t) => t.name === "winter_create_project"), false, "write tools are not listed");
    const dir = join(root, "http-game");
    const created = await (await post(url, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "winter_create_project", arguments: { path: dir, name: "Over HTTP" } } }, authed)).json();
    assert.equal(created.result.isError, true, "a write call is refused over HTTP");
    assert.equal(existsSync(join(dir, "winter.project.json")), false, "nothing is written");
  } finally {
    srv.close();
  }
});

test("notifications get 202 with no body, and batches get an array back", async () => {
  const { srv, url } = await start();
  try {
    const note = await post(url, { jsonrpc: "2.0", method: "notifications/initialized" }, authed);
    assert.equal(note.status, 202);
    const batch = await (await post(url, [{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: 2, method: "ping" }], authed)).json();
    assert.equal(Array.isArray(batch), true);
    assert.equal(batch.length, 2);
  } finally {
    srv.close();
  }
});

test("bad JSON, unknown methods and wrong paths get clear errors", async () => {
  const { srv, url } = await start();
  try {
    const bad = await post(url, "{not json", authed);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, -32700);
    const unknown = await (await post(url, { jsonrpc: "2.0", id: 9, method: "resources/list" }, authed)).json();
    assert.equal(unknown.error.code, -32601);
    const wrongPath = await fetch(url.replace("/mcp", "/other"), { method: "POST", headers: authed });
    assert.equal(wrongPath.status, 404);
    const getRes = await fetch(url, { headers: authed });
    assert.equal(getRes.status, 405);
  } finally {
    srv.close();
  }
});
