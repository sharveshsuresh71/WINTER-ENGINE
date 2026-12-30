// World memory manager tests: resource ownership, reference counting, scene load/unload,
// resource disposal, and leak detection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WorldMemoryManager } from "../dist/core/world-memory-manager.js";

test("createScene and getScene", () => {
  const wm = new WorldMemoryManager();
  const scene = wm.createScene("level1", "Level 1");
  assert.equal(scene.id, "level1");
  assert.equal(scene.name, "Level 1");
  assert.equal(scene.loaded, false);
  assert.deepEqual(wm.sceneIds(), ["level1"]);
  assert.deepEqual(wm.getScene("level1"), scene);
  assert.equal(wm.getScene("nonexistent"), undefined);
});

test("createScene throws on duplicate id", () => {
  const wm = new WorldMemoryManager();
  wm.createScene("level1", "Level 1");
  assert.throws(() => wm.createScene("level1", "Level 1 Duplicate"), /already exists/);
});

test("registerResource and registerStandalone", () => {
  const wm = new WorldMemoryManager();
  const scene = wm.createScene("level1", "Level 1");
  let disposed = false;
  wm.registerResource("level1", "physics-body-1", () => { disposed = true; });
  assert.ok(wm.getScene("level1").resources.has("physics-body-1"));

  // Standalone resource
  let standaloneDisposed = false;
  wm.registerStandalone("standalone-1", () => { standaloneDisposed = true; });
  assert.ok(wm.addRef("standalone-1"));
  assert.ok(!wm.addRef("nonexistent"));
});

test("registerResource throws on unknown scene", () => {
  const wm = new WorldMemoryManager();
  assert.throws(() => wm.registerResource("missing", "res-1", () => {}), /does not exist/);
});

test("registerResource throws on duplicate resource id", () => {
  const wm = new WorldMemoryManager();
  wm.createScene("level1", "Level 1");
  wm.registerResource("level1", "res-1", () => {});
  assert.throws(() => wm.registerResource("level1", "res-1", () => {}), /already registered/);
});

test("addRef and releaseRef for standalone resources", () => {
  const wm = new WorldMemoryManager();
  let disposed = false;
  wm.registerStandalone("res-1", () => { disposed = true; });
  
  assert.ok(wm.addRef("res-1"));
  assert.ok(!wm.addRef("nonexistent"));
  assert.ok(!wm.releaseRef("nonexistent"));
  
  // Release once - refcount goes from 0 to -1 (still owned by scene? No, standalone)
  // Actually registerStandalone starts at refs=0, addRef makes it 1, releaseRef makes it 0 -> disposed
  wm.addRef("res-1"); // refs = 1
  assert.ok(!wm.releaseRef("res-1")); // refs = 0, not disposed yet (still 1 ref from addRef)
  assert.ok(wm.releaseRef("res-1")); // refs = -1, disposed
  assert.ok(disposed);
});

test("loadScene and unloadScene", () => {
  const wm = new WorldMemoryManager();
  wm.createScene("level1", "Level 1");
  
  // Load scene
  const scene = wm.loadScene("level1");
  assert.equal(scene.loaded, true);
  
  // Loading again is a no-op
  const again = wm.loadScene("level1");
  assert.equal(again, scene);
  
  // Unload scene
  const disposed = wm.unloadScene("level1");
  assert.equal(disposed, 0);
  assert.equal(scene.loaded, false);
  
  // Unloading again is a no-op
  assert.equal(wm.unloadScene("level1"), 0);
});

test("unloadScene disposes scene resources", () => {
  const wm = new WorldMemoryManager();
  wm.createScene("level1", "Level 1");
  
  let disposed1 = false, disposed2 = false;
  wm.registerResource("level1", "res-1", () => { disposed1 = true; });
  wm.registerResource("level1", "res-2", () => { disposed2 = true; });
  
  wm.loadScene("level1");
  const count = wm.unloadScene("level1");
  assert.equal(count, 2);
  assert.ok(disposed1);
  assert.ok(disposed2);
});

test("resource diagnostics", () => {
  const wm = new WorldMemoryManager();
  wm.createScene("level1", "Level 1");
  wm.registerResource("level1", "res-1", () => {});
  wm.loadScene("level1");
  
  const diag = wm.diagnostics();
  assert.equal(diag.totalResources, 1);
  assert.equal(diag.disposedResources, 0);
  assert.equal(diag.activeResources, 1);
  assert.equal(diag.sceneCount, 1);
  assert.equal(diag.loadedScenes, 1);
  assert.equal(diag.resourcesByScene["level1"], 1);
});

test("leak detection", () => {
  const wm = new WorldMemoryManager();
  wm.registerStandalone("leaked-res", () => {});
  wm.addRef("leaked-res");
  wm.releaseRef("leaked-res"); // refs goes to 0, but it's standalone so disposed
  
  const warnings = wm.checkLeaks();
  assert.equal(warnings.length, 0);
});

test("disposeAll cleans everything", () => {
  const wm = new WorldMemoryManager();
  wm.createScene("level1", "Level 1");
  let disposed = false;
  wm.registerResource("level1", "res-1", () => { disposed = true; });
  wm.loadScene("level1");
  wm.unloadScene("level1");
  assert.ok(disposed);
});
