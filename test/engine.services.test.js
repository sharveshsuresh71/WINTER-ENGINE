// Service registry on the engine: registration rules, lookup, and disposal in destroy().
// Runs against the compiled engine in dist/ (npm run build:engine).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEngine } from "../dist/engine/engine.js";

test("services are registered, looked up, and listed in order", async (t) => {
  const engine = await createEngine();
  t.after(() => engine.destroy());
  const speech = { say: () => "hi" };
  assert.equal(engine.services.register("speech", speech), speech);
  engine.services.register("music", { play: () => "la" });
  assert.equal(engine.services.get("speech"), speech);
  assert.equal(engine.services.has("speech"), true);
  assert.equal(engine.services.has("missing"), false);
  assert.deepEqual(engine.services.names(), ["speech", "music"]);
});

test("registration rejects duplicate names, empty names, and null services", async (t) => {
  const engine = await createEngine();
  t.after(() => engine.destroy());
  engine.services.register("speech", {});
  assert.throws(() => engine.services.register("speech", {}), /already registered/);
  assert.throws(() => engine.services.register("  ", {}), /non-empty string/);
  assert.throws(() => engine.services.register("nothing", null), /must not be null/);
  assert.throws(() => engine.services.register("nothing", undefined), /must not be null/);
});

test("get throws for a name that was never registered", async (t) => {
  const engine = await createEngine();
  t.after(() => engine.destroy());
  assert.throws(() => engine.services.get("nope"), /no service named "nope"/);
});

test("destroy disposes services with dispose() in reverse registration order", async () => {
  const engine = await createEngine();
  const order = [];
  engine.services.register("first", { dispose: () => order.push("first") });
  engine.services.register("plain", { value: 1 });
  engine.services.register("last", { dispose: () => order.push("last") });
  engine.destroy();
  assert.deepEqual(order, ["last", "first"]);
});

test("destroy reports a failing service dispose() as an AggregateError", async () => {
  const engine = await createEngine();
  engine.services.register("bad", { dispose() { throw new Error("boom"); } });
  assert.throws(() => engine.destroy(), (err) => {
    assert.ok(err instanceof AggregateError);
    assert.equal(err.errors[0].message, "boom");
    return true;
  });
});

test("services cannot be registered after the engine is destroyed", async () => {
  const engine = await createEngine();
  const services = engine.services;
  engine.destroy();
  assert.throws(() => services.register("late", {}), /after the engine is destroyed/);
});

test("a host can keep a generation client in the registry", async (t) => {
  const engine = await createEngine();
  t.after(() => engine.destroy());
  const client = { synthesize: async () => new Uint8Array([1]) };
  engine.services.register("speech", client);
  const out = await engine.services.get("speech").synthesize();
  assert.deepEqual(Array.from(out), [1]);
});
