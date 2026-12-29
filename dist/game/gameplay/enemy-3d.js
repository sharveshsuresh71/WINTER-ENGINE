// 3D enemy for Play mode: line of sight from a Jolt raycast, A* pathing over a navmesh built from the
// scene's walkable surfaces, chase and melee through EnemyAI, and damage to a Health with the
// cone test from combat.ts. Position is on the ground plane; the enemy keeps its authored height.
import { EnemyAI } from "./enemy-ai.js";
import { meleeHit } from "./combat.js";
import { arrive } from "../ai/steering.js";
import { navMeshFromTriangles } from "../recast-navigation/index.js";
import { profiler } from "../../engine/profiler.js";
const AGENT_RADIUS = 0.4;
const WAYPOINT_RADIUS = 0.5;
export class Enemy3D {
    constructor(config, start, nav) {
        this.config = config;
        this.nav = nav;
        this.facing = [0, 0, 1];
        this.velocity = { x: 0, y: 0 };
        this.now = 0;
        this.lastSeen = -Infinity;
        this.path = [];
        this.pathClock = -Infinity;
        this.waypoint = 1;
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
    step(dt, world, target, health) {
        profiler.begin("enemy_step");
        const step = Math.max(0, Number.isFinite(dt) ? dt : 0);
        this.now += step;
        const eh = this.config.eyeHeight ?? 1.2;
        const heroAlive = health === null || !health.dead;
        const aim = target && heroAlive ? target : null;
        const visible = aim !== null && this.lineOfSight(world, [this.position[0], this.position[1] + eh, this.position[2]], [aim[0], aim[1] + eh, aim[2]]);
        if (visible)
            this.lastSeen = this.now;
        const canSee = visible || this.now - this.lastSeen <= (this.config.sightMemory ?? 1.5);
        const update = this.ai.update({ position: { x: this.position[0], y: this.position[2] }, velocity: this.velocity }, aim ? { position: { x: aim[0], y: aim[2] }, velocity: { x: 0, y: 0 } } : null, canSee, [], step);
        // Without a clear line the chase follows the navmesh; the AI's own steering is straight-line.
        const pathing = update.state === "chase" && !visible && aim !== null;
        let desired = pathing ? this.followPath(aim) : update.desiredVelocity;
        if (update.state === "attack")
            desired = { x: 0, y: 0 };
        this.velocity = desired;
        this.position[0] += desired.x * step;
        this.position[2] += desired.y * step;
        if (Math.hypot(desired.x, desired.y) > 1e-3) {
            const n = Math.hypot(desired.x, desired.y);
            this.facing[0] = desired.x / n;
            this.facing[2] = desired.y / n;
        }
        else if (aim) {
            const dx = aim[0] - this.position[0], dz = aim[2] - this.position[2];
            const n = Math.hypot(dx, dz);
            if (n > 1e-6) {
                this.facing[0] = dx / n;
                this.facing[2] = dz / n;
            }
        }
        let hit = false, damageApplied = 0;
        if (update.attack && aim && health) {
            hit = meleeHit({ position: this.position, forward: this.facing }, { position: aim, radius: 0.4 }, this.config.attackRange, this.config.meleeArcDegrees ?? 120);
            if (hit)
                damageApplied = health.damage(this.config.damage, this.now).applied;
        }
        const result = { state: update.state, visible, swung: update.attack, hit, damageApplied, pathing };
        profiler.end("enemy_step");
        return result;
    }
    /** True when no solid body lies between the two points (a Jolt raycast; the target itself is not a body). */
    lineOfSight(world, from, to) {
        const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
        const len = Math.hypot(d[0], d[1], d[2]);
        if (len < 1e-6)
            return true;
        const dir = [d[0] / len, d[1] / len, d[2] / len];
        const hit = world.raycast(from, dir, len);
        return hit === null || hit.distance >= len - 0.05;
    }
    followPath(goal) {
        const pos2 = { x: this.position[0], y: this.position[2] };
        if (!this.nav)
            return { x: 0, y: 0 };
        if (this.now - this.pathClock >= (this.config.pathRefresh ?? 0.5)) {
            const r = this.nav.findPath({ x: this.position[0], y: this.position[1], z: this.position[2] }, { x: goal[0], y: goal[1], z: goal[2] });
            this.path = r.success ? r.points.map((p) => [p.x, p.y, p.z]) : [];
            this.waypoint = 1;
            this.pathClock = this.now;
        }
        while (this.waypoint < this.path.length) {
            const w = this.path[this.waypoint];
            if (Math.hypot(w[0] - this.position[0], w[2] - this.position[2]) >= WAYPOINT_RADIUS)
                break;
            this.waypoint++;
        }
        if (this.waypoint >= this.path.length)
            return { x: 0, y: 0 };
        const w = this.path[this.waypoint];
        return arrive(pos2, { x: w[0], y: w[2] }, this.config.maxSpeed, WAYPOINT_RADIUS * 2);
    }
}
export function navMeshFromTops(boxes, groundY, maxHeight = 0.25) {
    const tris = [];
    for (const b of boxes) {
        const top = b.center[1] + b.halfExtents[1];
        if (Math.abs(top - groundY) > maxHeight)
            continue;
        const x0 = b.center[0] - b.halfExtents[0], x1 = b.center[0] + b.halfExtents[0];
        const z0 = b.center[2] - b.halfExtents[2], z1 = b.center[2] + b.halfExtents[2];
        const v = (x, z) => ({ x, y: top, z });
        tris.push([v(x0, z0), v(x0, z1), v(x1, z1)], [v(x0, z0), v(x1, z1), v(x1, z0)]);
    }
    return navMeshFromTriangles(tris);
}
