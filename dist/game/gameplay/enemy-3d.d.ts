import { EnemyAI, type EnemyState } from "./enemy-ai.js";
import { Health, type V3 } from "./combat.js";
import { type Vec2 } from "../ai/steering.js";
import { type NavMesh } from "../recast-navigation/index.js";
import type { World3D } from "../../physics/world3d.js";
export interface Enemy3DConfig {
    maxSpeed: number;
    detectRange: number;
    loseRange: number;
    attackRange: number;
    attackCooldown: number;
    damage: number;
    patrolPoints: Vec2[];
    meleeArcDegrees?: number;
    eyeHeight?: number;
    sightMemory?: number;
    pathRefresh?: number;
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
export declare class Enemy3D {
    private readonly config;
    private readonly nav;
    readonly ai: EnemyAI;
    readonly position: V3;
    readonly facing: V3;
    private velocity;
    private now;
    private lastSeen;
    private path;
    private pathClock;
    private waypoint;
    constructor(config: Enemy3DConfig, start: V3, nav: NavMesh | null);
    /** Advances the enemy by `dt` seconds against `target` (feet position) and the target's health. */
    step(dt: number, world: World3D, target: V3 | null, health: Health | null): Enemy3DStep;
    /** True when no solid body lies between the two points (a Jolt raycast; the target itself is not a body). */
    lineOfSight(world: World3D, from: V3, to: V3): boolean;
    private followPath;
}
/**
 * Navigation from walkable surfaces: the top face of each box, as two triangles, wound so the
 * normal points up. Boxes whose top is not within `maxHeight` of `groundY` are skipped, so walls
 * are not walked on. Shared edges link the polygons (see navMeshFromTriangles).
 */
export interface NavBox {
    center: V3;
    halfExtents: V3;
}
export declare function navMeshFromTops(boxes: readonly NavBox[], groundY: number, maxHeight?: number): NavMesh;
