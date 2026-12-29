// AI game creation and repair through the shared registry. No live model is needed: the deterministic
// planner and injected planners/proposers drive real registry calls (permissions, approval, versions,
// undo, persistence rollback).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SceneStore, ToolRegistry } from "../dist/ai/registry.js";
import { sceneTools } from "../dist/ai/scene-tools.js";
import {
  assetKind, selectAssets, planGame, createGame, diagnoseFailures, analyzePerformance,
  diagnoseRuntime, repairLoop, assistDebugging,
} from "../dist/ai/game-builder.js";

const emptyScene = () => ({ formatVersion: 1, nextId: 1, entities: [] });
const local = (extra = {}) => ({ id: "test-editor", scopes: ["read", "write"], ...extra });

function setup(scene = emptyScene(), opts = {}) {
  const persisted = [];
  const store = new SceneStore(scene, opts.persist ?? ((doc, meta) => persisted.push({ doc, meta })));
  const approvals = [];
  const approve = opts.approve ?? ((req) => { approvals.push(req); return true; });
  const registry = new ToolRegistry(store, approve);
  for (const tool of sceneTools) registry.register(tool);
  return { store, registry, approvals, persisted };
}

// ---- Asset selection ----

test("asset selection ranks name and tag matches and ignores unrelated files", () => {
  const assets = [
    { path: "assets/hero.glb" },
    { path: "assets/rock.glb", tags: ["environment"] },
    { path: "assets/theme.ogg" },
    { path: "assets/old_hero_backup.glb" },
  ];
  const picked = selectAssets("Place a hero character and a rock in the scene", assets);
  assert.deepEqual(picked.map((a) => a.path), ["assets/hero.glb", "assets/rock.glb", "assets/old_hero_backup.glb"]);
  assert.deepEqual(selectAssets("make a car", assets), []);
  assert.equal(assetKind("assets/a.glb"), "model");
  assert.equal(assetKind("assets/a.png"), "image");
  assert.equal(assetKind("assets/a.ogg"), "audio");
  assert.equal(assetKind("assets/a.txt"), null);
});

// ---- Natural language plan ----

test("the deterministic planner reads a request into shared-registry steps", () => {
  const plan = planGame("Make a small level with a floor, a player and a crate, light it with the sun and add hero.glb", [
    { path: "assets/hero.glb" },
    { path: "assets/theme.ogg" },
  ]);
  const tools = plan.steps.map((s) => s.tool);
  assert.ok(tools.includes("entity_create"));
  assert.ok(tools.includes("entity_set_physics"));
  assert.ok(tools.includes("asset_place"));
  const placed = plan.steps.filter((s) => s.tool === "asset_place").map((s) => s.input.path);
  assert.deepEqual(placed, ["assets/hero.glb"], "audio is not placed as a scene entity");
  const names = plan.steps.filter((s) => s.tool === "entity_create").map((s) => s.input.name);
  assert.deepEqual(names, ["Ground", "Sun", "Player", "Crate"]);
  // A request with no recognised words still builds a ground and a player.
  const fallback = planGame("surprise me", []);
  assert.deepEqual(fallback.steps.filter((s) => s.tool === "entity_create").map((s) => s.input.name), ["Ground", "Player"]);
});

// ---- createGame ----

test("createGame applies a natural-language request through the registry with approval on every write", async () => {
  const { registry, approvals } = setup();
  const result = await createGame("Make a level with a floor, a player, a crate and hero.glb", {
    registry, client: local(), assets: [{ path: "assets/hero.glb" }],
  });
  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.equal(result.rolledBack, 0);
  const { scene } = registry.read();
  const byName = Object.fromEntries(scene.entities.map((e) => [e.name, e]));
  assert.ok(byName.Ground && byName.Player && byName.Crate && byName.hero);
  // The scene schema stores components as TOP-LEVEL entity fields, which is what project.cjs
  // validates and what play-session.ts and the exported player read. Nothing reads a `components` map.
  assert.deepEqual(byName.Ground.body, { motion: "static", shape: "box", mass: 1, halfExtents: [10, 0.5, 10] });
  assert.deepEqual(byName.Player.body, { motion: "dynamic", shape: "capsule", mass: 70, radius: 0.4, halfHeight: 0.5 });
  assert.equal(byName.Player.character.moveSpeed, 4);
  assert.equal(byName.Player.character.jumpSpeed, 6);
  assert.deepEqual(byName.Crate.body, { motion: "dynamic", shape: "box", mass: 2, halfExtents: [0.5, 0.5, 0.5] });
  assert.equal(byName.hero.mesh, "assets/hero.glb");
  for (const e of scene.entities) {
    assert.equal("components" in e, false, `entity ${e.name} must not carry a components map the engine never reads`);
  }
  assert.equal(byName.Player.parent, null);
  assert.equal(approvals.length, result.steps.length, "each write asked the approver");
  assert.ok(approvals.every((a) => a.opHash && a.version >= 1));
});

test("createGame accepts an injected model planner and refuses unknown tools without partial commits", async () => {
  const { registry } = setup();
  const planner = async () => [
    { tool: "entity_create", input: { name: "Tower", position: [0, 2, 0] } },
    { tool: "entity_set_physics", input: { id: "$entity:Tower", shape: "box", motion: "static", halfExtents: [1, 1, 1] } },
  ];
  const ok = await createGame("build a tower", { registry, client: local(), planner });
  assert.equal(ok.ok, true);
  assert.equal(registry.read().scene.entities[0].name, "Tower");

  const versionBefore = registry.read().version;
  const bad = await createGame("do something unsafe", {
    registry, client: local(),
    planner: () => [{ tool: "shell_exec", input: { cmd: "rm -rf /" } }],
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.steps[0].code, "unknown_tool");
  assert.equal(registry.read().version, versionBefore, "nothing was committed");
});

test("a refused approval or failed step rolls back the steps already committed in this run", async () => {
  let calls = 0;
  const { registry } = setup(emptyScene(), { approve: () => ++calls <= 3 });
  const before = registry.read().scene;
  const result = await createGame("Make a floor, a player and a crate", { registry, client: local() });
  assert.equal(result.ok, false);
  assert.equal(result.steps.at(-1).code, "not_approved");
  assert.equal(result.rolledBack, 3, "the three approved writes were undone");
  assert.deepEqual(registry.read().scene, before, "scene is back to its starting state");
  assert.equal(registry.read().version, 1 + 3 + 3, "each commit and undo advanced the version");
});

test("a read-only client cannot create a game", async () => {
  const { registry } = setup();
  const result = await createGame("Make a floor and a player", { registry, client: { id: "chatgpt-remote", scopes: ["read"] } });
  assert.equal(result.ok, false);
  assert.equal(result.steps[0].code, "denied");
  assert.equal(registry.read().scene.entities.length, 0);
});

test("an unknown entity reference stops the plan and rolls back earlier steps", async () => {
  const { registry } = setup();
  const result = await createGame("x", {
    registry, client: local(),
    planner: () => [
      { tool: "entity_create", input: { name: "Box", position: [0, 0, 0] } },
      { tool: "entity_set_physics", input: { id: "$entity:Missing", shape: "box", dynamic: true } },
    ],
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /does not exist/);
  assert.equal(result.rolledBack, 1);
  assert.equal(registry.read().scene.entities.length, 0);
});

// ---- Diagnosis ----

test("failures are classified into categories with a suggestion", () => {
  const issues = diagnoseFailures({
    errors: [
      "entity 3: asset assets/missing.glb not found",
      "error TS2322: Type 'number' is not assignable to type 'string'",
      "entity 4 does not exist",
      "physics body limit of 4096 reached",
      "HTTP 503 from Ollama",
    ],
    diagnostics: [{ scriptId: "door", phase: "update", message: "Cannot read properties of undefined (reading 'x')" }],
  });
  assert.deepEqual(issues.map((i) => i.category), ["missing_asset", "build", "scene", "physics", "network", "script"]);
  assert.match(issues[0].suggestion, /assets\//);
  assert.match(issues[5].message, /script "door" \(update\)/);
  const unknown = diagnoseFailures({ errors: ["something odd happened"] });
  assert.equal(unknown[0].category, "unknown");
});

// ---- Performance and runtime ----

test("performance analysis reports percentiles and budget issues with suggestions", () => {
  const frameTimesMs = [...Array(95).fill(8), ...Array(4).fill(20), 70];
  const report = analyzePerformance({ frameTimesMs, drawCalls: 1500, triangles: 3_000_000, bodies: 2500, memoryMb: 2000, gpuMs: [5, 22] });
  assert.equal(report.metrics.frames, 100);
  assert.equal(report.metrics.p95FrameMs, 8, "95th percentile (nearest rank) lands on the 95th of 100 frames");
  assert.equal(report.metrics.p99FrameMs, 20);
  assert.equal(report.metrics.maxFrameMs, 70);
  // Average is 9.1 ms -> about 110 fps; the 99th percentile (20 ms) puts the low-1% figure near 50 fps.
  assert.ok(report.metrics.fps > 100 && report.metrics.fps < 120, `fps ${report.metrics.fps}`);
  assert.ok(report.metrics.low1Fps > 45 && report.metrics.low1Fps < 55, `low1Fps ${report.metrics.low1Fps}`);
  const messages = report.issues.map((i) => i.message).join("\n");
  assert.match(messages, /70 ms|p95/);
  assert.match(messages, /draw calls/);
  assert.match(messages, /triangles/);
  assert.match(messages, /physics bodies/);
  assert.match(messages, /memory/);
  assert.match(messages, /GPU frame time/);
  assert.ok(report.issues.every((i) => i.suggestion.length > 10));

  const fine = analyzePerformance({ frameTimesMs: [16, 16.5, 15.8], drawCalls: 300 });
  assert.equal(fine.issues.length, 0);
  assert.equal(analyzePerformance({}).metrics.frames, 0);
});

test("runtime diagnosis combines errors, missing assets, script diagnostics and performance", () => {
  const { issues } = diagnoseRuntime({
    frameTimesMs: [40, 45, 50],
    drawCalls: 1500,
    missingAssets: ["assets/hero.glb"],
    scriptDiagnostics: [{ scriptId: "ai", phase: "start", message: "boom" }],
    errors: ["physics body limit of 16 reached"],
  });
  const cats = issues.map((i) => i.category);
  assert.ok(cats.includes("missing_asset"));
  assert.ok(cats.includes("script"));
  assert.ok(cats.includes("physics"));
  assert.ok(cats.includes("performance"));
  assert.equal(issues[0].severity, "error", "errors are listed before warnings");
  const brief = assistDebugging({ missingAssets: ["assets/hero.glb"], frameTimesMs: [60, 60] });
  assert.match(brief.summary, /assets\/hero\.glb/);
  assert.ok(brief.nextSteps.length > 0);
});

// ---- Repair loop ----

test("repair applies an approved fix and succeeds when verification passes", async () => {
  const scene = { formatVersion: 1, nextId: 2, entities: [{ id: 1, name: "Broken", parent: null, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: { mesh: "assets/missing.glb" } }] };
  const { registry, approvals } = setup(scene);
  const result = await repairLoop({
    registry, client: local(),
    verify: (ctx) => ctx.round === 1
      ? { ok: false, errors: ["entity 1: asset assets/missing.glb not found"] }
      : { ok: true },
    propose: () => [{ tool: "entity_set_transform", input: { id: 1, position: [1, 0, 0] } }],
  });
  assert.equal(result.ok, true);
  assert.equal(result.rounds, 2);
  assert.deepEqual(result.applied, [{ tool: "entity_set_transform", round: 1 }]);
  assert.equal(result.rolledBack, 0);
  assert.equal(approvals.length, 1, "the fix needed approval");
  assert.equal(registry.read().scene.entities[0].transform.position[0], 1);
});

test("a repair that never verifies rolls every applied fix back", async () => {
  const scene = { formatVersion: 1, nextId: 2, entities: [{ id: 1, name: "Broken", parent: null, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: {} }] };
  const { registry } = setup(scene);
  const start = registry.read();
  let round = 0;
  const result = await repairLoop({
    registry, client: local(),
    verify: () => ({ ok: false, errors: ["entity 1 does not exist in the navmesh: still broken"] }),
    propose: () => [{ tool: "entity_set_transform", input: { id: 1, position: [++round, 0, 0] } }],
    maxRounds: 3,
  });
  assert.equal(result.ok, false);
  assert.equal(result.rounds, 3);
  assert.equal(result.applied.length, 3);
  assert.equal(result.rolledBack, 3);
  assert.deepEqual(registry.read().scene, start.scene, "scene is restored after the failed repair");
  assert.equal(result.issues[0].category, "scene");
});

test("a declined fix stops the repair with declined: true and rolls back earlier fixes", async () => {
  let n = 0;
  const { registry } = setup(emptyScene(), { approve: () => (++n <= 1) });
  const result = await repairLoop({
    registry, client: local(),
    verify: (ctx) => ctx.round === 1 ? { ok: false, errors: ["something odd"] } : { ok: false, errors: ["still odd"] },
    propose: (issues, ctx) => [
      { tool: "entity_create", input: { name: `Patch${ctx.round}`, position: [0, 0, 0] } },
      { tool: "entity_create", input: { name: `Patch2_${ctx.round}`, position: [0, 0, 0] } },
    ],
    maxRounds: 2,
  });
  assert.equal(result.ok, false);
  assert.equal(result.declined, true);
  assert.match(result.error, /not approved/);
  assert.equal(result.applied.length, 1);
  assert.equal(result.rolledBack, 1);
  assert.equal(registry.read().scene.entities.length, 0);
});

test("no proposed fix ends the repair without changing the scene", async () => {
  const { registry } = setup();
  const result = await repairLoop({
    registry, client: local(),
    verify: () => ({ ok: false, errors: ["unrecognised failure text"] }),
    propose: () => [],
  });
  assert.equal(result.ok, false);
  assert.equal(result.rounds, 1);
  assert.equal(result.error, "no fix was proposed");
  assert.equal(registry.read().scene.entities.length, 0);
});
