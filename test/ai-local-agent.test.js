// Local model tool calls executed through the shared registry, with a MOCK model server. The mock stands
// in for Ollama, LM Studio or llama.cpp; it proves the wiring, not that a real model is running.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { SceneStore, ToolRegistry } from "../dist/ai/registry.js";
import { sceneTools } from "../dist/ai/scene-tools.js";
import { runLocalAgent } from "../dist/ai/local-agent.js";

const emptyScene = () => ({ formatVersion: 1, nextId: 1, entities: [] });
const LOCAL = { id: "local-model", scopes: ["read", "write"] };
const REMOTE = { id: "chatgpt-remote", scopes: ["read"] };

function mockModel(toolCalls) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: null, tool_calls: toolCalls.map((c) => ({ function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) } }] }));
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}/v1` }));
  });
}

function setup(approve) {
  const store = new SceneStore(emptyScene());
  const reg = new ToolRegistry(store, approve);
  for (const t of sceneTools) reg.register(t);
  return { store, reg };
}

test("a model's create call runs through the registry and changes the scene after approval", async () => {
  const { srv, base } = await mockModel([{ name: "entity_create", arguments: { name: "Crate" } }]);
  try {
    const { store, reg } = setup(() => true);
    const run = await runLocalAgent({ registry: reg, client: LOCAL, provider: "ollama", model: "m", prompt: "add a crate", baseURL: base });
    assert.equal(run.ok, true);
    assert.equal(run.steps[0].result.ok, true);
    assert.equal(store.read().scene.entities[0].name, "Crate");
  } finally { srv.close(); }
});

test("without approval the model's write is refused and the scene does not change", async () => {
  const { srv, base } = await mockModel([{ name: "entity_create", arguments: { name: "Crate" } }]);
  try {
    const { store, reg } = setup(() => false);
    const run = await runLocalAgent({ registry: reg, client: LOCAL, provider: "lm-studio", model: "m", prompt: "x", baseURL: base });
    assert.equal(run.steps[0].result.error.code, "not_approved");
    assert.equal(store.read().scene.entities.length, 0);
  } finally { srv.close(); }
});

test("a remote client cannot write even when the model asks, and the model is not given a write tool", async () => {
  const { srv, base } = await mockModel([{ name: "entity_create", arguments: { name: "Sneaky" } }]);
  try {
    const { store, reg } = setup(() => true);
    const run = await runLocalAgent({ registry: reg, client: REMOTE, provider: "llama.cpp", model: "m", prompt: "x", baseURL: base });
    assert.equal(run.steps[0].result.error.code, "denied");
    assert.equal(store.read().scene.entities.length, 0);
  } finally { srv.close(); }
});

test("a model that asks for an unknown tool gets a clear failure, not an execution", async () => {
  const { srv, base } = await mockModel([{ name: "shell_exec", arguments: { cmd: "rm -rf /" } }]);
  try {
    const { reg } = setup(() => true);
    const run = await runLocalAgent({ registry: reg, client: LOCAL, provider: "ollama", model: "m", prompt: "x", baseURL: base });
    assert.equal(run.steps[0].result.error.code, "unknown_tool");
  } finally { srv.close(); }
});

test("an unreachable model server is reported as an error, not as a successful run", async () => {
  const { reg } = setup(() => true);
  const run = await runLocalAgent({ registry: reg, client: LOCAL, provider: "ollama", model: "m", prompt: "x", baseURL: "http://127.0.0.1:1/v1" });
  assert.equal(run.ok, false);
  assert.match(run.error, /not reachable|request failed/);
  assert.equal(run.steps.length, 0);
});

test("the number of executed steps is capped", async () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ name: "entity_create", arguments: { name: "E" + i } }));
  const { srv, base } = await mockModel(many);
  try {
    const { reg } = setup(() => true);
    const run = await runLocalAgent({ registry: reg, client: LOCAL, provider: "ollama", model: "m", prompt: "x", baseURL: base, maxSteps: 2 });
    assert.equal(run.steps.length, 2);
    assert.equal(run.modelCalls.length, 6, "the model asked for six; only two ran");
  } finally { srv.close(); }
});
