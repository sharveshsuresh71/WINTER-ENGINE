// 3D enemy on the real Jolt world (raycasts) and the real navmesh (A*). No mocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld3D } from "../dist/physics/world3d.js";
import { Enemy3D, navMeshFromTops } from "../dist/game/gameplay/enemy-3d.js";
import { Health } from "../dist/game/gameplay/combat.js";

const DT = 1 / 60;
const CONFIG = {
  maxSpeed: 3,
  detectRange: 12,
  loseRange: 25,
  attackRange: 1.6,
  attackCooldown: 1.0,
  damage: 10,
  patrolPoints: [{ x: 0, y: -8 }, { x: 0, y: -6 }],
};

const floorBox = (x0, x1, z0, z1) => ({ center: [(x0 + x1) / 2, -0.5, (z0 + z1) / 2], halfExtents: [(x1 - x0) / 2, 0.5, (z1 - z0) / 2] });

function distXZ(a, b) { return Math.hypot(a[0] - b[0], a[2] - b[2]); }

test("navigation: floor tops become walkable polygons with shared edges; tall walls are skipped", () => {
  const nav = navMeshFromTops([floorBox(-10, 10, -10, 10), { center: [0, 1, 0], halfExtents: [1, 1, 1] }], 0);
  assert.equal(nav.polygons().length, 2, "one quad = two triangles; the 2 m wall top is not walkable ground");
  const [a, b] = nav.polygons();
  assert.ok(a.neighbors.includes(b.id) && b.neighbors.includes(a.id), "the two triangles of the quad share the diagonal");
  const r = nav.findPath({ x: -5, y: 0, z: -5 }, { x: 5, y: 0, z: 5 });
  assert.ok(r.success, "path across the floor exists");
  assert.deepEqual([r.points[0].x, r.points[0].z], [-5, -5]);
  assert.deepEqual([r.points.at(-1).x, r.points.at(-1).z], [5, 5]);
});

test("line of sight: a Jolt raycast sees the target in the open and is blocked by a solid wall", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const enemy = new Enemy3D(CONFIG, [0, 0, -6], null);
  const open = enemy.lineOfSight(w, [0, 1.2, -6], [0, 1.2, 0]);
  assert.equal(open, true, "clear line in the open");
  w.addBody({ shape: "box", halfExtents: [2, 1, 0.3], position: [0, 1, -3], dynamic: false });
  assert.equal(enemy.lineOfSight(w, [0, 1.2, -6], [0, 1.2, 0]), false, "the wall blocks the line");
  w.destroy();
});

test("chase: an enemy that sees the target in range moves toward it and reaches attack state", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const hero = [0, 0, 0];
  const enemy = new Enemy3D(CONFIG, [0, 0, -7], null);
  const health = new Health(100, 0);
  const start = distXZ(enemy.position, hero);
  let sawChase = false, sawAttack = false;
  for (let i = 0; i < 240; i++) {
    const s = enemy.step(DT, w, hero, health);
    if (s.state === "chase") sawChase = true;
    if (s.state === "attack") sawAttack = true;
    assert.equal(s.pathing, false, "direct line: no path needed");
  }
  assert.ok(sawChase && sawAttack, "chase then attack");
  assert.ok(distXZ(enemy.position, hero) < start && distXZ(enemy.position, hero) <= CONFIG.attackRange + 0.2, "closed to melee range");
  w.destroy();
});

test("A* detour: a wall appears between the enemy and its target; it follows the navmesh around the wall and reaches the target", async () => {
  const w = await createWorld3D();
  // Floor in five tiles that share whole edges (navmesh links need full shared edges). The hole x in
  // [-2, 2], z < 5 is where the wall will stand, so the only ground round it is the northern strip.
  const floor = [
    floorBox(-10, -2, -10, 5), floorBox(-10, -2, 5, 10), floorBox(-2, 2, 5, 10),
    floorBox(2, 10, 5, 10), floorBox(2, 10, -10, 5),
  ];
  for (const f of floor) w.addBody({ shape: "box", halfExtents: f.halfExtents, position: f.center, dynamic: false });
  const nav = navMeshFromTops(floor, 0);
  const hero = [6, 0, -8];
  const enemy = new Enemy3D({ ...CONFIG, detectRange: 20, loseRange: 40, sightMemory: 60, patrolPoints: [{ x: -6, y: -8 }] }, [-6, 0, -8], nav);
  const health = new Health(100, 0);
  // Phase 1: nothing in the way, so the enemy sees the target and chases straight.
  let state = "";
  for (let i = 0; i < 60; i++) state = enemy.step(DT, w, hero, health).state;
  assert.equal(state, "chase", "chases while it can see the target");
  // Phase 2: the wall goes up (x in [-2, 2], z in [-10, 4]). Line of sight breaks; the chase must path.
  w.addBody({ shape: "box", halfExtents: [2, 1, 7], position: [0, 1, -3], dynamic: false });
  let sawPathing = false;
  const inWall = (p) => Math.abs(p[0]) < 2 && p[2] > -10 && p[2] < 4;
  for (let i = 0; i < 60 * 60 && distXZ(enemy.position, hero) > CONFIG.attackRange; i++) {
    const s = enemy.step(DT, w, hero, health);
    if (s.pathing) sawPathing = true;
    assert.ok(!inWall(enemy.position), `never walks into the wall at ${enemy.position}`);
  }
  assert.ok(sawPathing, "the chase used the navmesh once the wall blocked the line");
  assert.ok(distXZ(enemy.position, hero) <= CONFIG.attackRange + 0.2, `reached the target around the wall (at ${enemy.position})`);
  w.destroy();
});

test("melee: a swing inside reach and cone damages the target, and the cooldown spaces the swings", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const hero = [0, 0, 0];
  const enemy = new Enemy3D({ ...CONFIG, attackRange: 1.6, damage: 5 }, [0, 0, -1.2], null);
  const health = new Health(100, 0);
  let swings = 0, hits = 0, damage = 0;
  const seconds = 3.2;
  for (let i = 0; i < seconds / DT; i++) {
    const s = enemy.step(DT, w, hero, health);
    if (s.swung) swings++;
    if (s.hit) hits++;
    damage += s.damageApplied;
  }
  assert.ok(hits > 0, "at least one swing landed");
  assert.equal(damage, hits * 5, "each landed hit does the configured damage");
  assert.equal(health.value, 100 - damage);
  // With a 1.0 s cooldown in 3.2 s there are at most 4 swings (t=0,1,2,3) and at least 3.
  assert.ok(swings >= 3 && swings <= 4, `swings ${swings} respect the 1 s cooldown`);
  w.destroy();
});

test("a dead target is no longer engaged: no swings and no damage", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const hero = [0, 0, 0];
  const enemy = new Enemy3D({ ...CONFIG, damage: 100 }, [0, 0, -1], null);
  const health = new Health(100, 0);
  enemy.step(DT, w, hero, health);
  enemy.step(DT, w, hero, health);
  assert.ok(health.dead, "one hit of 100 kills");
  const after = enemy.step(DT, w, hero, health);
  assert.equal(after.swung, false);
  assert.equal(after.damageApplied, 0);
  w.destroy();
});

test("the enemy's sight is memory-based: it keeps tracking briefly after the line breaks, then gives up", async () => {
  const w = await createWorld3D();
  w.addBody({ shape: "box", halfExtents: [20, 0.5, 20], position: [0, -0.5, 0], dynamic: false });
  const enemy = new Enemy3D({ ...CONFIG, detectRange: 12, loseRange: 25, sightMemory: 0.5, patrolPoints: [{ x: -15, y: -6 }] }, [0, 0, -6], null);
  enemy.step(DT, w, [0, 0, 0], new Health(100, 0));
  assert.equal(enemy.ai.state, "chase");
  // Put a wall between them: the line breaks, memory keeps the chase for 0.5 s.
  w.addBody({ shape: "box", halfExtents: [4, 1, 0.3], position: [0, 1, -3], dynamic: false });
  let state = "";
  for (let i = 0; i < 10; i++) state = enemy.step(DT, w, [0, 0, 0], new Health(100, 0)).state;
  assert.notEqual(state, "return", "still tracking within the memory window");
  for (let i = 0; i < 60; i++) state = enemy.step(DT, w, [0, 0, 0], new Health(100, 0)).state;
  assert.equal(state, "return", "gives up after the memory expires");
  w.destroy();
});
