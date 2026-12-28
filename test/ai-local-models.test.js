// Local model adapters against MOCK HTTP servers. These tests do not prove that Ollama, LM Studio or
// llama.cpp is installed or working on this machine. They prove the adapter speaks the HTTP shape those
// servers use, and that unreachable servers are reported, not faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { discover, requestToolCalls, parseToolCalls } from "../dist/ai/local-models.js";

function mockServer(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, "127.0.0.1", () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}/v1` }));
  });
}
const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

test("mock server: discovery lists models from /v1/models", async () => {
  const { srv, base } = await mockServer((req, res) => {
    if (req.url === "/v1/models") return json(res, 200, { data: [{ id: "qwen-coder" }, { id: "llama-3" }] });
    json(res, 404, {});
  });
  try {
    const d = await discover("lm-studio", { baseURL: base });
    assert.equal(d.reachable, true);
    assert.deepEqual(d.models, ["qwen-coder", "llama-3"]);
  } finally { srv.close(); }
});

test("an unreachable server is reported as unreachable with a reason, not as working", async () => {
  const d = await discover("ollama", { baseURL: "http://127.0.0.1:1/v1", timeoutMs: 500 });
  assert.equal(d.reachable, false);
  assert.deepEqual(d.models, []);
  assert.match(d.error, /not reachable/);
});

test("mock server: a native tool call is parsed from the chat response", async () => {
  const { srv, base } = await mockServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      const sent = JSON.parse(body);
      assert.ok(sent.tools.some((t) => t.function.name === "entity_create"), "the tool list is sent");
      json(res, 200, { choices: [{ message: { content: null, tool_calls: [{ function: { name: "entity_create", arguments: "{\"name\":\"Crate\"}" } }] } }] });
    });
  });
  try {
    const r = await requestToolCalls("llama.cpp", "m", "add a crate", [{ name: "entity_create", description: "make an entity" }], { baseURL: base });
    assert.equal(r.ok, true);
    assert.deepEqual(r.calls, [{ name: "entity_create", arguments: { name: "Crate" } }]);
  } finally { srv.close(); }
});

test("a model that answers with a JSON tool object in its text is still understood", () => {
  const calls = parseToolCalls({ choices: [{ message: { content: 'Sure. {"tool":"scene_read","input":{}}' } }] });
  assert.deepEqual(calls, [{ name: "scene_read", arguments: {} }]);
});

test("unparsable tool arguments are flagged, not executed as valid input", () => {
  const calls = parseToolCalls({ choices: [{ message: { tool_calls: [{ function: { name: "entity_create", arguments: "{bad" } }] } }] });
  assert.deepEqual(calls[0].arguments, { __unparsable: true });
});

test("a server error status is reported as a failed request", async () => {
  const { srv, base } = await mockServer((req, res) => json(res, 500, { error: "boom" }));
  try {
    const r = await requestToolCalls("ollama", "m", "x", [], { baseURL: base });
    assert.equal(r.ok, false);
    assert.match(r.error, /HTTP 500/);
  } finally { srv.close(); }
});
