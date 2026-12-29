/** Deterministic procedural scatter (from DSM). Engine-neutral: returns transforms; the renderer places meshes. */
export type Vec3 = readonly [number, number, number];
/** Optional terrain query. When given, the slope filter uses the surface normal at each sample. */
export interface ScatterTerrain {
    height(x: number, z: number): number;
    normal(x: number, z: number): Vec3;
}
export interface ScatterRule {
    count: number;
    seed?: number;
    area: {
        min: Vec3;
        max: Vec3;
    };
    scale?: {
        min: number;
        max: number;
    };
    rotationY?: boolean;
    /** Keep only surfaces whose slope (degrees from flat) lies in [minDegrees, maxDegrees]. Needs `terrain`. */
    slope?: {
        minDegrees: number;
        maxDegrees: number;
    };
    terrain?: ScatterTerrain;
}
export interface ScatterInstance {
    position: Vec3;
    scale: number;
    rotation: Vec3;
}
/**
 * Places up to `rule.count` instances. With a slope filter, rejected samples are retried
 * (up to 20 attempts per wanted instance), so the result can hold fewer than `count` items.
 */
export declare function generateScatter(rule: ScatterRule): ScatterInstance[];
