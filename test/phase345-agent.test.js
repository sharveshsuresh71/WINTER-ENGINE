// Phase 3-5 Node tests: engine ops, planner loop against a scripted provider, scene load.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { World } from "../dist/core/ecs.js";
import { loadWorldFromScene } from "../dist/core/scene.js";
import { applyOps } from "../dist/cli/ai/engine-ops.js";
import { runAgent, parseAction } from "../dist/cli/ai/agent.js";

const emptyScene = () => ({ format: "winter-scene", version: 1, entities: [] });

test("engine ops create, move and colour entities, and the result loads into the ECS", () => {
  const s = applyOps(emptyScene(), [
    { op: "create_entity", name: "Crate" },
    { op: "set_transform", id: 1, position: [1, 2, 3] },
    { op: "set_material", id: 1, color: [0.5, 0.25, 1] },
  ]);
  assert.equal(s.entities[0].components.Name.value, "Crate");
  assert.deepEqual(s.entities[0].components.Transform.position, [1, 2, 3]);
  assert.deepEqual(s.entities[0].components.Material.color, [0.5, 0.25, 1]);
  const world = new World();
  const map = loadWorldFromScene(world, s);
  assert.equal(map.size, 1);
});

test("engine ops reject unknown ops, missing entities and out-of-range colours", () => {
  assert.throws(() => applyOps(emptyScene(), [{ op: "delete_everything" }]));
  assert.throws(() => applyOps(emptyScene(), [{ op: "set_transform", id: 9, position: [0, 0, 0] }]), /no entity/);
  assert.throws(() => applyOps(emptyScene(), [{ op: "create_entity", name: "A" }, { op: "set_material", id: 1, color: [2, 0, 0] }]));
  assert.throws(() => applyOps(emptyScene(), [{ op: "create_entity", name: "A", extra: true }]));
});

test("engine ops do not mutate the input scene", () => {
  const before = emptyScene();
  applyOps(before, [{ op: "create_entity", name: "A" }]);
  assert.equal(before.entities.length, 0);
});

test("parseAction accepts fenced JSON and rejects prose", () => {
  assert.deepEqual(parseAction('```json\n{"done":"ok"}\n```'), { done: "ok" });
  assert.deepEqual(parseAction('{"tool":"read_file","input":{"path":"a"}}').tool, "read_file");
  assert.throws(() => parseAction("I will now create a crate."));
});

function scripted(replies) {
  let i = 0;
  const srv = http.createServer((req, res) => {
    req.resume(); req.on("end", () => {
      const text = replies[Math.min(i++, replies.length - 1)];
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
    });
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}/v1` })));
}

function projectWithScene() {
  const dir = mkdtempSync(join(tmpdir(), "winter-agent-"));
  writeFileSync(join(dir, "scene.json"), JSON.stringify(emptyScene()));
  return dir;
}

test("planner runs an approved scene change end to end", async () => {
  const { srv, url } = await scripted([
    '{"tool":"scene_ops","input":{"ops":[{"op":"create_entity","name":"Crate"}]}}',
    '{"done":"added a crate"}',
  ]);
  const project = projectWithScene();
  try {
    const run = await runAgent("add a crate", { provider: { baseUrl: url, model: "m" }, project, scenePath: "scene.json", approve: () => true });
    assert.equal(run.done, true);
    assert.equal(run.summary, "added a crate");
    const saved = JSON.parse(readFileSync(join(project, "scene.json"), "utf8"));
    assert.equal(saved.entities[0].components.Name.value, "Crate");
    assert.deepEqual(run.changed, ["scene.json"]);
  } finally { srv.close(); }
});

test("planner denied approval leaves the scene untouched", async () => {
  const { srv, url } = await scripted([
    '{"tool":"scene_ops","input":{"ops":[{"op":"create_entity","name":"Crate"}]}}',
    '{"done":"gave up"}',
  ]);
  const project = projectWithScene();
  try {
    await runAgent("add a crate", { provider: { baseUrl: url, model: "m" }, project, scenePath: "scene.json", approve: () => false });
    const saved = JSON.parse(readFileSync(join(project, "scene.json"), "utf8"));
    assert.equal(saved.entities.length, 0);
  } finally { srv.close(); }
});

test("planner recovers from a non-JSON reply and stops at the step limit", async () => {
  const { srv, url } = await scripted(["sure, here is my plan"]);
  try {
    const run = await runAgent("x", { provider: { baseUrl: url, model: "m" }, project: projectWithScene(), scenePath: "scene.json", approve: () => true, maxSteps: 3 });
    assert.equal(run.done, false);
    assert.equal(run.steps, 3);
  } finally { srv.close(); }
});
