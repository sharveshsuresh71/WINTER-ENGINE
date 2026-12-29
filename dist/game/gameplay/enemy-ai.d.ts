import { type Circle, type Vec2 } from '../ai/steering.js';
export type EnemyState = 'patrol' | 'chase' | 'attack' | 'return';
export interface EnemyConfig {
    maxSpeed: number;
    detectRange: number;
    /** Must be larger than detectRange, so the enemy does not give up at the edge of detection. */
    loseRange: number;
    attackRange: number;
    attackCooldown: number;
    patrolPoints: Vec2[];
    waypointRadius?: number;
    agentRadius?: number;
    /** How far ahead to look for obstacles. */
    lookahead?: number;
}
export interface EnemyBody {
    position: Vec2;
    velocity: Vec2;
}
export interface EnemyTarget {
    position: Vec2;
    velocity: Vec2;
}
export interface EnemyUpdate {
    state: EnemyState;
    desiredVelocity: Vec2;
    /** True on the frame an attack starts. The caller applies damage, so combat stays separate from AI. */
    attack: boolean;
}
export declare class EnemyAI {
    private readonly config;
    state: EnemyState;
    private waypoint;
    private cooldown;
    constructor(config: EnemyConfig);
    update(self: EnemyBody, target: EnemyTarget | null, canSeeTarget: boolean, obstacles: readonly Circle[], dt: number): EnemyUpdate;
    private seekWaypoint;
    private nearestPatrolPoint;
    private indexOf;
}
