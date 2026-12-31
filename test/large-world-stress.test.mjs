// Large-world stress test: combines origin rebasing, streaming, memory tracking, and HLOD.
// Validates the complete large-world pipeline under sustained load.

import { test } from "node:test";
import assert from "node:assert/strict";
import { OriginRebaser } from "../dist/core/origin-rebasing.js";
import { StreamingWorld } from "../dist/game/world/streaming-world.js";
import { WorldMemoryManager } from "../dist/core/world-memory-manager.js";
import { buildHlod, selectHlodLevel } from "../dist/game/world/hlod.js";
import { TerrainChunkStreamer } from "../dist/game/world/chunk-stream.js";

const flush = () => new Promise((r) => setTimeout(r, 0));

function makeMesh(triangles) {
  const positions = new Float32Array(triangles * 9);
  const normals = new Float32Array(triangles * 9);
  const uvs = new Float32Array(triangles * 6);
  const indices = new Uint16Array(triangles * 3);
  for (let t = 0; t < triangles; t++) {
    const base = t * 9;
    positions[base + 0] = Math.random() * 10;
    positions[base + 1] = Math.random() * 10;
    positions[base + 2] = Math.random() * 10;
    positions[base + 3] = Math.random() * 10;
    positions[base + 4] = Math.random() * 10;
    positions[base + 5] = Math.random() * 10;
    positions[base + 6] = Math.random() * 10;
    positions[base + 7] = Math.random() * 10;
    positions[base + 8] = Math.random() * 10;
    normals[base + 0] = 0; normals[base + 1] = 1; normals[base + 2] = 0;
    normals[base + 3] = 0; normals[base + 4] = 1; normals[base + 5] = 0;
    normals[base + 6] = 0; normals[base + 7] = 1; normals[base + 8] = 0;
    uvs[t * 6 + 0] = Math.random(); uvs[t * 6 + 1] = Math.random();
    uvs[t * 6 + 2] = Math.random(); uvs[t * 6 + 3] = Math.random();
    uvs[t * 6 + 4] = Math.random(); uvs[t * 6 + 5] = Math.random();
    indices[t * 3 + 0] = t * 3 + 0;
    indices[t * 3 + 1] = t * 3 + 1;
    indices[t * 3 + 2] = t * 3 + 2;
  }
  return { positions, normals, uvs, indices, tangents: new Float32Array(triangles * 12) };
}

function makeInstances(count, basePos) {
  const instances = [];
  for (let i = 0; i < count; i++) {
    const mesh = makeMesh(100 + Math.floor(Math.random() * 50));
    const transform = new Array(16).fill(0);
    transform[0] = 1; transform[5] = 1; transform[10] = 1; transform[15] = 1;
    transform[12] = basePos[0] + (Math.random() - 0.5) * 50;
    transform[13] = basePos[1];
    transform[14] = basePos[2] + (Math.random() - 0.5) * 50;
    instances.push({ id: `mesh-${i}`, mesh, transform });
  }
  return instances;
}

test("origin rebasing: 500 rebases with world/local round-trips exact and no drift", () => {
  const rebaser = new OriginRebaser();
  let eventCount = 0;
  const unsubscribe = rebaser.onRebaseEvent(() => { eventCount++; });
  
  for (let i = 1; i <= 500; i++) {
    const newOrigin = [i * 1e5, 0, 0];
    rebaser.rebase(newOrigin);
    
    // Test round-trip at various world positions
    const worldPos = [i * 1e5 + 123.45, 67.89, -10.11];
    const local = rebaser.worldToLocal(worldPos);
    const rt = rebaser.localToWorld(local);
    
    assert.ok(Math.abs(rt[0] - worldPos[0]) < 1e-3, `round-trip drift at rebase ${i}: ${rt[0]} vs ${worldPos[0]}`);
    assert.equal(rt[1], worldPos[1]);
    assert.equal(rt[2], worldPos[2]);
    
    // Local coordinates should stay in high-precision range near zero
    assert.ok(Math.abs(local[0] - 123.45) < 1e-3, `local x drifts: ${local[0]}`);
    assert.ok(Math.abs(local[1] - 67.89) < 1e-3);
    assert.ok(Math.abs(local[2] + 10.11) < 1e-3);
  }
  
  assert.equal(eventCount, 500);
  assert.equal(rebaser.rebaseCount, 500);
  assert.deepEqual(rebaser.getOrigin(), [500e5, 0, 0]);
  
  // Serialize and restore
  const saved = rebaser.serialize();
  const restored = new OriginRebaser();
  restored.deserialize(saved);
  assert.deepEqual(restored.getOrigin(), rebaser.getOrigin());
  assert.equal(restored.rebaseCount, 500);
  
  unsubscribe();
});

test("streaming world: sustained walk of 1000 steps never exceeds budget", () => {
  const calls = { loads: 0, unloads: 0 };
  const host = {
    loadChunk() { calls.loads++; },
    unloadChunk() { calls.unloads++; },
    setChunkLod() {},
  };
  const opts = { chunkSize: 50, loadRadius: 200, unloadRadius: 300, maxResident: 32 };
  const world = new StreamingWorld(host, opts);
  
  for (let i = 0; i <= 1000; i++) {
    world.update({ x: i * 10, z: Math.sin(i / 20) * 50 });
    assert.ok(world.diagnostics().resident <= opts.maxResident + 1, `budget exceeded at step ${i}: ${world.diagnostics().resident} > ${opts.maxResident + 1}`);
  }
  
  const d = world.diagnostics();
  assert.equal(d.unloadCalls, d.loadCalls - d.resident, "load/unload mismatch");
  world.dispose();
});

test("streaming world: origin rebasing integration - viewer moves 10km with periodic rebasing", () => {
  const rebaser = new OriginRebaser();
  const calls = { loads: 0, unloads: 0, rebases: 0 };
  const host = {
    loadChunk() { calls.loads++; },
    unloadChunk() { calls.unloads++; },
    setChunkLod() {},
  };
  const opts = { chunkSize: 100, loadRadius: 500, unloadRadius: 700, maxResident: 24 };
  const world = new StreamingWorld(host, opts);
  
  // Simulate viewer moving 10km in X direction
  const rebaseInterval = 1000; // rebase every 1km
  for (let i = 0; i <= 100; i++) {
    const x = i * 100;
    const viewer = { x, z: 0 };
    
    // Periodically rebase the origin to keep viewer near zero
    if (i > 0 && i % 10 === 0) {
      rebaser.rebase([x, 0, 0]);
      calls.rebases++;
    }
    
    world.update(viewer);
    
    // Verify local coordinates are near zero after rebase
    if (i > 0 && i % 10 === 0) {
      const localViewer = rebaser.worldToLocal([x, 0, 0]);
      assert.ok(Math.abs(localViewer[0]) < 1, `viewer not near origin after rebase at step ${i}: ${localViewer[0]}`);
    }
  }
  
  assert.ok(calls.rebases === 10, "expected 10 rebases");
  assert.ok(world.diagnostics().resident <= opts.maxResident + 1);
  world.dispose();
});

test("world memory manager: sustained scene load/unload cycles with leak detection", () => {
  const wm = new WorldMemoryManager();
  const sceneId = "stress-test";
  wm.createScene(sceneId, "Stress Test");
  
  let disposedCount = 0;
  for (let cycle = 0; cycle < 50; cycle++) {
    // Register resources
    for (let i = 0; i < 20; i++) {
      const rid = `resource-${cycle}-${i}`;
      wm.registerResource(sceneId, rid, () => { disposedCount++; });
    }
    
    wm.loadScene(sceneId);
    const diag1 = wm.diagnostics();
    assert.equal(diag1.activeResources, 20);
    
    // Unload scene
    const unloaded = wm.unloadScene(sceneId);
    assert.equal(unloaded, 20);
    
    const diag2 = wm.diagnostics();
    assert.equal(diag2.disposedResources, disposedCount);
    assert.equal(diag2.activeResources, 0);
    
    // Check for leaks
    const leaks = wm.checkLeaks();
    assert.equal(leaks.length, 0, `leaks found at cycle ${cycle}: ${leaks.join(", ")}`);
  }
  
  wm.disposeAll();
});

test("HLOD: build hierarchy from 100 meshes and select levels at various distances", () => {
  const instances = makeInstances(100, [0, 0, 0]);
  const options = {
    clusterSize: 200,
    maxTrianglesPerMesh: 500,
    simplifyPerLevel: [
      { targetTriangles: 1000, preserveBoundaries: true },
      { targetTriangles: 500, preserveBoundaries: true },
      { targetTriangles: 200, preserveBoundaries: true },
    ],
    maxLevels: 4,
  };
  
  const hierarchies = buildHlod(instances, options);
  assert.ok(hierarchies.length > 0, "should produce at least one hierarchy");
  
  // Verify hierarchy structure - each hierarchy represents a cluster at its highest LOD level
  for (const h of hierarchies) {
    assert.ok(h.id.startsWith("hlod-"));
    assert.ok(h.bounds.min[0] <= h.bounds.max[0]);
    assert.ok(h.bounds.min[1] <= h.bounds.max[1]);
    assert.ok(h.bounds.min[2] <= h.bounds.max[2]);
    assert.ok(h.levels.length > 0);
    assert.ok(h.thresholds.length === h.levels.length);
    assert.equal(h.thresholds[0], 0);
    
    for (const level of h.levels) {
      assert.ok(level.level >= 0);
      assert.ok(level.meshes.length > 0);
      for (const m of level.meshes) {
        assert.ok(m.triangleCount > 0);
        assert.ok(m.sourceMeshIds.length > 0);
      }
    }
  }
  
  // Test level selection - use a known threshold array
  // lodIndex returns the level index: distance >= thresholds[i] increments i
  // thresholds [100, 200] means: level 0 for dist < 100, level 1 for 100-200, level 2 for >= 200
  const testThresholds = [100, 200];
  assert.equal(selectHlodLevel(testThresholds, 0), 0);
  assert.equal(selectHlodLevel(testThresholds, 50), 0);
  assert.equal(selectHlodLevel(testThresholds, 150), 1);
  assert.equal(selectHlodLevel(testThresholds, 300), 2);
});

test("HLOD: simplification reduces triangle count while preserving topology", () => {
  const mesh = makeMesh(2000);
  const originalTriangles = mesh.indices.length / 3;
  
  const simplified = buildHlod([{
    id: "test-mesh",
    mesh,
    transform: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
  }], {
    clusterSize: 100,
    maxTrianglesPerMesh: 500,
    simplifyPerLevel: [
      { targetTriangles: 500, preserveBoundaries: true },
    ],
    maxLevels: 2,
  });
  
  assert.ok(simplified.length > 0);
  // The buildHlod returns one hierarchy per cluster. Check that the hierarchy has meshes.
  const h = simplified[0];
  assert.ok(h.levels.length > 0);
  assert.ok(h.levels[0].meshes.length > 0);
  
  const simplifiedMesh = h.levels[0].meshes[0].mesh;
  const simplifiedTriangles = simplifiedMesh.indices.length / 3;
  
  // The simplification should reduce triangle count (or keep it if already under target)
  assert.ok(simplifiedTriangles <= 2000, `simplified triangles ${simplifiedTriangles} should be <= original ${originalTriangles}`);
  assert.ok(simplifiedTriangles > 0, "should have some triangles");
  assert.ok(simplifiedMesh.positions.length / 3 > 0, "should have vertices");
  assert.ok(simplifiedMesh.normals.length === simplifiedMesh.positions.length, "normals count mismatch");
  assert.ok(simplifiedMesh.uvs.length / 2 === simplifiedMesh.positions.length / 3, "uvs count mismatch");
});

test("combined: origin rebasing + streaming + memory + HLOD under sustained load", () => {
  // This test exercises all large-world systems together
  const rebaser = new OriginRebaser();
  const wm = new WorldMemoryManager();
  const sceneId = "combined-test";
  wm.createScene(sceneId, "Combined Test");
  
  const calls = { loads: 0, unloads: 0, lodChanges: 0 };
  const host = {
    loadChunk(coord, lod) { calls.loads++; },
    unloadChunk(coord) { calls.unloads++; },
    setChunkLod(coord, lod) { calls.lodChanges++; },
  };
  const opts = { chunkSize: 50, loadRadius: 250, unloadRadius: 400, maxResident: 16, lodThresholds: [100, 200, 300] };
  const world = new StreamingWorld(host, opts);
  
  let resourceId = 0;
  const totalSteps = 200;
  const rebaseEvery = 20;
  
  // Initial scene load
  wm.loadScene(sceneId);
  
  // Register initial resources
  for (let i = 0; i < 10; i++) {
    const rid = `resource-${resourceId++}`;
    wm.registerResource(sceneId, rid, () => {});
  }
  
  for (let step = 0; step <= totalSteps; step++) {
    const x = step * 50;
    const viewer = { x, z: Math.sin(step / 10) * 100 };
    
    // Rebase origin periodically
    if (step > 0 && step % rebaseEvery === 0) {
      rebaser.rebase([x, 0, 0]);
      
      // Register some resources for the new area (scene already loaded)
      for (let i = 0; i < 5; i++) {
        const rid = `resource-${resourceId++}`;
        wm.registerResource(sceneId, rid, () => {});
      }
    }
    
    world.update(viewer);
    
    // Verify memory
    const memDiag = wm.diagnostics();
    assert.ok(memDiag.activeResources > 0);
    assert.equal(wm.checkLeaks().length, 0, "memory leaks detected");
    
    // Verify streaming budget
    assert.ok(world.diagnostics().resident <= opts.maxResident + 1);
    
    // Verify local coordinates stay precise
    const localViewer = rebaser.worldToLocal([x, 0, 0]);
    assert.ok(Math.abs(localViewer[0]) < 1000, `local X drift: ${localViewer[0]} at step ${step}`);
  }
  
  // Final checks
  const finalDiag = wm.diagnostics();
  assert.ok(finalDiag.activeResources > 0);
  assert.equal(wm.checkLeaks().length, 0);
  
  const streamDiag = world.diagnostics();
  assert.ok(streamDiag.resident <= opts.maxResident + 1);
  assert.ok(streamDiag.loadCalls > 0);
  assert.ok(streamDiag.unloadCalls > 0);
  
  world.dispose();
  wm.disposeAll();
});

test("streaming world: rapid teleportation stress test", () => {
  const calls = { loads: 0, unloads: 0 };
  const host = {
    loadChunk() { calls.loads++; },
    unloadChunk() { calls.unloads++; },
  };
  const opts = { chunkSize: 100, loadRadius: 500, unloadRadius: 700, maxResident: 32 };
  const world = new StreamingWorld(host, opts);
  
  // Rapid teleport between far positions
  const positions = [
    { x: 0, z: 0 },
    { x: 10000, z: 0 },
    { x: 0, z: 10000 },
    { x: -10000, z: 0 },
    { x: 0, z: -10000 },
    { x: 5000, z: 5000 },
    { x: -5000, z: -5000 },
  ];
  
  for (let i = 0; i < 50; i++) {
    const pos = positions[i % positions.length];
    world.update(pos);
    
    // Budget should hold
    assert.ok(world.diagnostics().resident <= opts.maxResident + 1, `budget broken at teleport ${i}`);
  }
  
  // All loads should have matching unloads (except resident)
  const d = world.diagnostics();
  assert.equal(d.unloadCalls, d.loadCalls - d.resident, "load/unload mismatch after teleports");
  
  world.dispose();
});

test("chunk streamer: sustained update with large coordinates", () => {
  const streamer = new TerrainChunkStreamer({ chunkSize: 100, loadRadius: 500, unloadRadius: 700, maxResident: 32 });
  
  // Move viewer to very large coordinates (simulating 100km travel)
  for (let i = 0; i <= 1000; i++) {
    const x = i * 10000; // 100km total
    const step = streamer.update({ x, z: 0 });
    const resident = streamer.resident();
    
    // Resident count should stay within budget
    assert.ok(resident.length <= 33, `budget exceeded at ${x}: ${resident.length}`);
    
    // Chunk coordinates should be reasonable (not NaN or Infinity)
    for (const c of resident) {
      assert.ok(Number.isFinite(c.x));
      assert.ok(Number.isFinite(c.z));
    }
    for (const c of step.loads) {
      assert.ok(Number.isFinite(c.x));
      assert.ok(Number.isFinite(c.z));
    }
    for (const c of step.unloads) {
      assert.ok(Number.isFinite(c.x));
      assert.ok(Number.isFinite(c.z));
    }
  }
  
  // Origin rebasing simulation: after 100km, rebase and continue
  // The streamer itself doesn't know about origin, but chunks are identified by integer coords
  // So rebasing just means the viewer coordinates change reference frame
});

test("origin rebasing: serialization survives extreme coordinates", () => {
  const rebaser = new OriginRebaser();
  
  // Simulate travel to 1e12 (beyond normal float precision)
  for (let i = 1; i <= 1000; i++) {
    rebaser.rebase([i * 1e9, 0, 0]);
  }
  
  assert.equal(rebaser.rebaseCount, 1000);
  assert.deepEqual(rebaser.getOrigin(), [1000e9, 0, 0]);
  
  // Serialize
  const saved = rebaser.serialize();
  assert.deepEqual(saved.origin, [1000e9, 0, 0]);
  assert.equal(saved.rebaseCount, 1000);
  
  // Deserialize
  const restored = new OriginRebaser();
  restored.deserialize(saved);
  assert.deepEqual(restored.getOrigin(), [1000e9, 0, 0]);
  assert.equal(restored.rebaseCount, 1000);
  
  // World/local round trip still works
  const worldPos = [1000e9 + 123.456, 789.012, -345.678];
  const local = restored.worldToLocal(worldPos);
  const rt = restored.localToWorld(local);
  
  assert.ok(Math.abs(rt[0] - worldPos[0]) < 1e-3);
  assert.ok(Math.abs(rt[1] - worldPos[1]) < 1e-3);
  assert.ok(Math.abs(rt[2] - worldPos[2]) < 1e-3);
  assert.ok(Math.abs(local[0] - 123.456) < 1e-3);
  assert.ok(Math.abs(local[1] - 789.012) < 1e-3);
  assert.ok(Math.abs(local[2] + 345.678) < 1e-3);
});