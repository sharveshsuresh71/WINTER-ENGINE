// Run control: valid transitions, rejection of invalid ones, and approval for destructive actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RunControl } from "../dist/game/runtime/run-control.js";

test("the normal lifecycle works: start, pause, resume, stop", () => {
  const rc = new RunControl();
  assert.equal(rc.apply("start"), "running");
  assert.equal(rc.apply("pause"), "paused");
  assert.equal(rc.apply("resume"), "running");
  assert.equal(rc.apply("stop", { approved: true }), "stopped");
});

test("an invalid transition throws and leaves the state unchanged", () => {
  const rc = new RunControl();
  assert.throws(() => rc.apply("pause"), /cannot pause while stopped/);
  assert.equal(rc.current, "stopped");
});

test("stop and restart need approval; without it nothing changes", () => {
  const rc = new RunControl();
  rc.apply("start");
  assert.throws(() => rc.apply("stop"), (e) => e.code === "not_approved");
  assert.equal(rc.current, "running");
  assert.throws(() => rc.apply("restart"), (e) => e.code === "not_approved");
  assert.equal(rc.restartCount, 0);
});

test("an approved restart counts and keeps the game running", () => {
  const rc = new RunControl();
  rc.apply("start");
  assert.equal(rc.apply("restart", { approved: true }), "running");
  assert.equal(rc.restartCount, 1);
});

test("listeners hear every change, and unsubscribing stops them", () => {
  const rc = new RunControl();
  const seen = [];
  const off = rc.onChange((s, a) => seen.push(`${a}:${s}`));
  rc.apply("start");
  off();
  rc.apply("pause");
  assert.deepEqual(seen, ["start:running"]);
});

test("inspection of the state does not change it", () => {
  const rc = new RunControl();
  rc.apply("start");
  const before = rc.current;
  void rc.isDestructive("stop");
  assert.equal(rc.current, before);
});
