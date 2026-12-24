// WINTER ENGINE application object: lifecycle, scheduling order, failure handling, disposal.
// Headless Node tests with the real Jolt solver for physics. Browser rendering is covered by
// test/engine.browser.test.mjs. No GPU or hardware claim is made here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEngine } from "../dist/engine/engine.js";

// Replaces requestAnimationFrame so start()/stop() can be checked without a browser.
function stubAnimationFrame(t) {
  const g = globalThis;
  const saved = { raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
  const requested = [];
  const cancelled = [];
  g.requestAnimationFrame = (cb) => { requested.push(cb); return requested.length; };
  g.cancelAnimationFrame = (id) => { cancelled.push(id); };
  t.after(() => { g.requestAnimationFrame = saved.raf; g.cancelAnimationFrame = saved.caf; });
  return { requested, cancelled };
}

test("options are validated", async () => {
  await assert.rejects(() => createEngine({ fixedTimestep: 0 }), /fixedTimestep/);
  await assert.rejects(() => createEngine({ fixedTimestep: NaN }), /fixedTimestep/);
  await assert.rejects(() => createEngine({ maxFrame: -1 }), /maxFrame/);
});

test("without physics the engine has no physics world", async () => {
  const e = await createEngine();
  assert.equal(e.physics, null);
  assert.ok(e.world, "ECS world exists");
  assert.equal(e.state, "created");
  e.destroy();
});

test("fixed steps: a 1/30 s tick runs two fixed steps and reports the frame time", async () => {
  const e = await createEngine();
  let steps = 0;
  const seen = [];
  e.onFixedUpdate(() => steps++);
  e.onRender((alpha, frameDt) => seen.push({ alpha, frameDt }));
  e.tick(1 / 30);
  assert.equal(steps, 2);
  assert.equal(seen.length, 1);
  assert.ok(Math.abs(seen[0].frameDt - 1 / 30) < 1e-12, "frame time reported");
  assert.ok(seen[0].alpha >= 0 && seen[0].alpha < 1, `alpha ${seen[0].alpha} in [0,1)`);
  e.destroy();
});

test("long frames are clamped to maxFrame, so the engine cannot spiral", async () => {
  const e = await createEngine({ maxFrame: 0.1 });
  let steps = 0;
  e.onFixedUpdate(() => steps++);
  e.tick(5);
  assert.equal(steps, 6, "0.1 s at 60 Hz is six steps");
  e.destroy();
});

test("per fixed step order: ECS systems, then fixed hooks, then physics", async () => {
  const e = await createEngine({ physics: true });
  const order = [];
  e.world.addSystem("probe", () => order.push("system"));
  e.onFixedUpdate(() => order.push("hook"));
  const floor = e.physics.addBody({ shape: "box", halfExtents: [5, 0.5, 5], position: [0, -0.5, 0], dynamic: false });
  const ball = e.physics.addBody({ shape: "sphere", radius: 0.5, position: [0, 3, 0] });
  e.onFixedUpdate(() => order.push(`hook-y=${e.physics.getPose(ball).position[1].toFixed(3)}`));
  e.tick(1 / 60);
  // Hooks see the ball at its start height: physics has not stepped yet on this tick.
  assert.deepEqual(order, ["system", "hook", "hook-y=3.000"]);
  assert.equal(typeof floor, "number");
  // The ball fell during the physics step that follows the hooks, so the hook saw the start height.
  const y = e.physics.getPose(ball).position[1];
  assert.ok(y < 3, `physics ran after the hooks (y=${y})`);
  e.destroy();
});

test("a hook can drive a character controller; physics then carries it", async () => {
  const e = await createEngine({ physics: true });
  e.physics.addBody({ shape: "box", halfExtents: [50, 0.5, 50], position: [0, -0.5, 0], dynamic: false });
  const hero = e.physics.createCharacterController({ position: [0, 2, 0] });
  e.onFixedUpdate(() => hero.move([1, 0], 3));
  for (let i = 0; i < 120; i++) e.tick(1 / 60);
  assert.equal(hero.isGrounded(), true, "grounded after settling");
  const x = hero.getPosition()[0];
  // The hook moves the hero on every tick, so it walks for the full two seconds at 3 m/s.
  assert.ok(Math.abs(x - 6) < 0.05, `walked 6 m in 2 s at 3 m/s, x=${x}`);
  e.destroy();
});

test("hooks can be removed; removal is idempotent", async () => {
  const e = await createEngine();
  let n = 0;
  const off = e.onFixedUpdate(() => n++);
  e.tick(1 / 60);
  off(); off();
  e.tick(1 / 60);
  assert.equal(n, 1);
  e.destroy();
});

test("start and stop schedule and cancel animation frames; repeated calls are harmless", async (t) => {
  const raf = stubAnimationFrame(t);
  const e = await createEngine();
  e.start();
  e.start();
  assert.equal(e.state, "running");
  assert.equal(raf.requested.length, 1, "one frame requested");
  e.stop();
  e.stop();
  assert.equal(e.state, "stopped");
  assert.equal(raf.cancelled.length, 1, "pending frame cancelled");
  e.start();
  assert.equal(e.state, "running");
  e.destroy();
  assert.equal(e.state, "destroyed");
});

test("tick is refused while the engine runs its own loop", async (t) => {
  stubAnimationFrame(t);
  const e = await createEngine();
  e.start();
  assert.throws(() => e.tick(1 / 60), /stop\(\) first/);
  e.destroy();
});

test("a failing hook stops the engine, reports once, and keeps the error", async () => {
  const reported = [];
  const e = await createEngine({ onError: (err) => reported.push(err) });
  const boom = new Error("hook failed");
  e.onFixedUpdate(() => { throw boom; });
  assert.throws(() => e.tick(1 / 60), (err) => err === boom);
  assert.equal(e.state, "error");
  assert.equal(e.error, boom);
  assert.deepEqual(reported, [boom]);
  assert.throws(() => e.tick(1 / 60), /engine failed/);
  e.destroy();
  assert.equal(e.state, "destroyed");
});

test("a throwing onError does not hide the original failure", async () => {
  const e = await createEngine({ onError: () => { throw new Error("handler broke"); } });
  e.onRender(() => { throw new Error("render failed"); });
  assert.throws(() => e.tick(1 / 60), /render failed/);
  assert.equal(e.error.message, "render failed");
  e.destroy();
});

test("own() rejects objects without dispose()", async () => {
  const e = await createEngine();
  assert.throws(() => e.own({}), TypeError);
  assert.throws(() => e.own(null), TypeError);
  e.destroy();
});

test("destroy disposes owned resources in reverse order and returns the same resource", async () => {
  const e = await createEngine();
  const order = [];
  const a = { dispose: () => order.push("a") };
  const b = { dispose: () => order.push("b") };
  assert.equal(e.own(a), a, "own() returns the same object");
  e.own(b);
  e.destroy();
  assert.deepEqual(order, ["b", "a"]);
});

test("destroy keeps going after a disposal failure and reports every failure", async () => {
  const e = await createEngine({ physics: true });
  const disposed = [];
  e.own({ dispose: () => disposed.push("first") });
  e.own({ dispose: () => { throw new Error("second failed"); } });
  e.own({ dispose: () => { throw new Error("third failed"); } });
  let caught;
  try { e.destroy(); } catch (err) { caught = err; }
  assert.ok(caught instanceof AggregateError, "AggregateError thrown");
  assert.equal(caught.errors.length, 2);
  assert.deepEqual(disposed, ["first"], "resources after a failure were still tried");
  assert.equal(e.state, "destroyed");
  assert.equal(e.physics, null, "physics world was still destroyed");
});

test("destroy is idempotent and a destroyed engine rejects every use", async () => {
  const e = await createEngine({ physics: true });
  const hero = e.physics.createCharacterController();
  e.destroy();
  assert.doesNotThrow(() => e.destroy());
  assert.equal(hero.isDisposed(), true, "physics and its controllers were released");
  assert.equal(e.world, null);
  assert.throws(() => e.tick(1 / 60), /destroyed/);
  assert.throws(() => e.start(), /destroyed/);
  assert.throws(() => e.onFixedUpdate(() => {}), /destroyed/);
  assert.throws(() => e.own({ dispose() {} }), /destroyed/);
  assert.throws(() => e.loadScene({ format: "winter-scene", version: 1, entities: [] }), /destroyed/);
});

test("destroy stops a running loop", async (t) => {
  const raf = stubAnimationFrame(t);
  const e = await createEngine();
  e.start();
  e.destroy();
  assert.equal(raf.cancelled.length, 1);
  assert.equal(e.state, "destroyed");
});

test("loadScene validates before changing the world", async () => {
  const e = await createEngine();
  const keep = e.world.createEntity("keep");
  assert.throws(() => e.loadScene({ format: "other", version: 1, entities: [] }), /Not a Winter scene/);
  assert.throws(() => e.loadScene({ format: "winter-scene", version: 1, entities: [{ id: 1, components: { Bogus: {} } }] }), /Unknown component "Bogus"/);
  assert.ok(e.world.alive.has(keep), "existing entities survive a rejected load");
  e.destroy();
});

test("loadScene replaces entities and serialize round-trips", async () => {
  const e = await createEngine();
  e.world.createEntity("old");
  const scene = {
    format: "winter-scene", version: 1,
    entities: [
      { id: 10, components: { Name: { name: "crate" }, Transform: { position: [1, 2, 3] } } },
      { id: 11, components: { Name: { name: "lamp" }, Light: { intensity: 2 } } },
    ],
  };
  const map = e.loadScene(scene);
  assert.equal(map.size, 2);
  assert.equal(e.world.alive.size, 2, "old entity was replaced");
  const out = e.serializeScene();
  assert.deepEqual(out.entities.map(x => x.components.Name.name).sort(), ["crate", "lamp"]);
  assert.deepEqual(out.entities.find(x => x.components.Name.name === "crate").components.Transform.position, [1, 2, 3]);
  e.destroy();
});

test("two engines are independent", async () => {
  const a = await createEngine({ physics: true });
  const b = await createEngine({ physics: true });
  const ea = a.world.createEntity("only-a");
  assert.equal(b.world.alive.has(ea), false, "entity not visible in the other engine");
  assert.notEqual(a.physics, b.physics);
  a.destroy();
  assert.equal(b.state, "created", "destroying one leaves the other usable");
  assert.doesNotThrow(() => b.tick(1 / 60));
  b.destroy();
});
