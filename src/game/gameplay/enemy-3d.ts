// 3D enemy for Play mode: line of sight from a Jolt raycast, A* pathing over a navmesh built from the
// scene's walkable surfaces, chase and melee through EnemyAI, and damage to a Health with the
// cone test from combat.ts. Position is on the ground plane; the enemy keeps its authored height.
import { EnemyAI, type EnemyState } from "./enemy-ai.js";
import { Health, meleeHit, type V3 } from "./combat.js";
import { arrive, type Vec2 } from "../ai/steering.js";
import { navMeshFromTriangles, type NavMesh, type Vec3 } from "../recast-navigation/index.js";
import type { World3D } from "../../physics/world3d.js";
import { profiler } from "../../engine/profiler.js";

export interface Enemy3DConfig {
  maxSpeed: number;        // m/s
  detectRange: number;     // m
  loseRange: number;       // m, must exceed detectRange
  attackRange: number;     // m, must be inside detectRange; also the melee reach
  attackCooldown: number;  // s between swings
  damage: number;          // per hit that lands
  patrolPoints: Vec2[];    // ground plane: x = world x, y = world z
  meleeArcDegrees?: number; // full cone, default 120
  eyeHeight?: number;       // m above the feet, default 1.2
  sightMemory?: number;     // s the enemy keeps tracking after losing sight, default 1.5
  pathRefresh?: number;     // s between A* replans, default 0.5
}

export interface Enemy3DStep {
  state: EnemyState;
  /** Clear line of sight to the target this step (a Jolt raycast). */
  visible: boolean;
  /** A swing started this step (cooldown was ready). */
  swung: boolean;
  /** The swing reached the target inside the melee cone. */
  hit: boolean;
  /** Damage the target took this step (0 when ignored by invulnerability frames). */
  damageApplied: number;
  /** True when the chase is following an A* path because the target is not visible. */
  pathing: boolean;
}

const AGENT_RADIUS = 0.4;
const WAYPOINT_RADIUS = 0.5;

export class Enemy3D {
  readonly ai: EnemyAI;
  readonly position: V3;
  readonly facing: V3 = [0, 0, 1];
  private velocity: Vec2 = { x: 0, y: 0 };
  private now = 0;
  private lastSeen = -Infinity;
  private path: V3[] = [];
  private pathClock = -Infinity;
  private waypoint = 1;

  constructor(private readonly config: Enemy3DConfig, start: V3, private readonly nav: NavMesh | null) {
    this.position = [start[0], start[1], start[2]];
    this.ai = new EnemyAI({
      maxSpeed: config.maxSpeed,
      detectRange: config.detectRange,
      loseRange: config.loseRange,
      attackRange: config.attackRange,
      attackCooldown: config.attackCooldown,
      patrolPoints: config.patrolPoints,
      waypointRadius: WAYPOINT_RADIUS,
      agentRadius: AGENT_RADIUS,
      lookahead: 2,
    });
  }

  /** Advances the enemy by `dt` seconds against `target` (feet position) and the target's health. */
  step(dt: number, world: World3D, target: V3 | null, health: Health | null): Enemy3DStep {
    profiler.begin("enemy_step");
    const step = Math.max(0, Number.isFinite(dt) ? dt : 0);
    this.now += step;
    const eh = this.config.eyeHeight ?? 1.2;
    const heroAlive = health === null || !health.dead;
    const aim = target && heroAlive ? target : null;

    const visible = aim !== null && this.lineOfSight(world, [this.position[0], this.position[1] + eh, this.position[2]], [aim[0], aim[1] + eh, aim[2]]);
    if (visible) this.lastSeen = this.now;
    const canSee = visible || this.now - this.lastSeen <= (this.config.sightMemory ?? 1.5);

    const update = this.ai.update(
      { position: { x: this.position[0], y: this.position[2] }, velocity: this.velocity },
      aim ? { position: { x: aim[0], y: aim[2] }, velocity: { x: 0, y: 0 } } : null,
      canSee,
      [],
      step,
    );

    // Without a clear line the chase follows the navmesh; the AI's own steering is straight-line.
    const pathing = update.state === "chase" && !visible && aim !== null;
    let desired = pathing ? this.followPath(aim!) : update.desiredVelocity;
    if (update.state === "attack") desired = { x: 0, y: 0 };

    this.velocity = desired;
    this.position[0] += desired.x * step;
    this.position[2] += desired.y * step;
    if (Math.hypot(desired.x, desired.y) > 1e-3) {
      const n = Math.hypot(desired.x, desired.y);
      this.facing[0] = desired.x / n;
      this.facing[2] = desired.y / n;
    } else if (aim) {
      const dx = aim[0] - this.position[0], dz = aim[2] - this.position[2];
      const n = Math.hypot(dx, dz);
      if (n > 1e-6) { this.facing[0] = dx / n; this.facing[2] = dz / n; }
    }

    let hit = false, damageApplied = 0;
    if (update.attack && aim && health) {
      hit = meleeHit(
        { position: this.position, forward: this.facing },
        { position: aim, radius: 0.4 },
        this.config.attackRange,
        this.config.meleeArcDegrees ?? 120,
      );
      if (hit) damageApplied = health.damage(this.config.damage, this.now).applied;
    }
    const result = { state: update.state, visible, swung: update.attack, hit, damageApplied, pathing };
    profiler.end("enemy_step");
    return result;
  }

  /** True when no solid body lies between the two points (a Jolt raycast; the target itself is not a body). */
  lineOfSight(world: World3D, from: V3, to: V3): boolean {
    const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (len < 1e-6) return true;
    const dir: V3 = [d[0] / len, d[1] / len, d[2] / len];
    const hit = world.raycast(from, dir, len);
    return hit === null || hit.distance >= len - 0.05;
  }

  private followPath(goal: V3): Vec2 {
    const pos2 = { x: this.position[0], y: this.position[2] };
    if (!this.nav) return { x: 0, y: 0 };
    if (this.now - this.pathClock >= (this.config.pathRefresh ?? 0.5)) {
      const r = this.nav.findPath(
        { x: this.position[0], y: this.position[1], z: this.position[2] },
        { x: goal[0], y: goal[1], z: goal[2] },
      );
      this.path = r.success ? r.points.map((p) => [p.x, p.y, p.z] as V3) : [];
      this.waypoint = 1;
      this.pathClock = this.now;
    }
    while (this.waypoint < this.path.length) {
      const w = this.path[this.waypoint]!;
      if (Math.hypot(w[0] - this.position[0], w[2] - this.position[2]) >= WAYPOINT_RADIUS) break;
      this.waypoint++;
    }
    if (this.waypoint >= this.path.length) return { x: 0, y: 0 };
    const w = this.path[this.waypoint]!;
    return arrive(pos2, { x: w[0], y: w[2] }, this.config.maxSpeed, WAYPOINT_RADIUS * 2);
  }
}

/**
 * Navigation from walkable surfaces: the top face of each box, as two triangles, wound so the
 * normal points up. Boxes whose top is not within `maxHeight` of `groundY` are skipped, so walls
 * are not walked on. Shared edges link the polygons (see navMeshFromTriangles).
 */
export interface NavBox { center: V3; halfExtents: V3 }

export function navMeshFromTops(boxes: readonly NavBox[], groundY: number, maxHeight = 0.25): NavMesh {
  const tris: Vec3[][] = [];
  for (const b of boxes) {
    const top = b.center[1] + b.halfExtents[1];
    if (Math.abs(top - groundY) > maxHeight) continue;
    const x0 = b.center[0] - b.halfExtents[0], x1 = b.center[0] + b.halfExtents[0];
    const z0 = b.center[2] - b.halfExtents[2], z1 = b.center[2] + b.halfExtents[2];
    const v = (x: number, z: number): Vec3 => ({ x, y: top, z });
    tris.push([v(x0, z0), v(x0, z1), v(x1, z1)], [v(x0, z0), v(x1, z1), v(x1, z0)]);
  }
  return navMeshFromTriangles(tris);
}
