export interface Vec2 {
    x: number;
    y: number;
}
export declare function normalize(v: Vec2): Vec2;
export declare function truncate(v: Vec2, max: number): Vec2;
export declare function seek(pos: Vec2, target: Vec2, maxSpeed: number): Vec2;
export declare function flee(pos: Vec2, threat: Vec2, maxSpeed: number): Vec2;
/** Seek that slows inside slowRadius and stops at the target. */
export declare function arrive(pos: Vec2, target: Vec2, maxSpeed: number, slowRadius: number): Vec2;
/** Aim at where the target will be, given its velocity, using a linear time-to-intercept estimate. */
export declare function pursue(pos: Vec2, targetPos: Vec2, targetVel: Vec2, maxSpeed: number): Vec2;
export declare function evade(pos: Vec2, threatPos: Vec2, threatVel: Vec2, maxSpeed: number): Vec2;
export interface Circle {
    x: number;
    y: number;
    r: number;
}
/**
 * Obstacle avoidance against circles. Looks ahead along the velocity; if the nearest
 * obstacle that would be hit is in the way, steers perpendicular to the obstacle.
 * Returns a zero vector when the path is clear.
 */
export declare function avoidCircles(pos: Vec2, vel: Vec2, circles: readonly Circle[], lookahead: number, agentRadius: number): Vec2;
