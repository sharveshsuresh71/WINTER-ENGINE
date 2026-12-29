export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
export type Quat = {
    x: number;
    y: number;
    z: number;
    w: number;
};
export interface SurfaceHit {
    position: Vec3;
    normal: Vec3;
    surfaceId?: string;
}
export interface ScatterOptions {
    count: number;
    seed?: number;
    minSpacing?: number;
    alignToNormal?: boolean;
    maxSlopeDegrees?: number;
    scale?: [number, number];
    rotationJitter?: number;
    sample: (x: number, z: number) => SurfaceHit | undefined;
    bounds: {
        minX: number;
        maxX: number;
        minZ: number;
        maxZ: number;
    };
    maxAttempts?: number;
}
export interface PlantedInstance {
    position: Vec3;
    normal: Vec3;
    scale: number;
    yaw: number;
    surfaceId?: string;
}
export declare function scatterSurface(o: ScatterOptions): PlantedInstance[];
export declare class BrushSession {
    private options;
    private points;
    constructor(options: Omit<ScatterOptions, 'count'> & {
        countPerStroke: number;
    });
    stroke(samples: number): PlantedInstance[];
    undoLastStroke(): PlantedInstance[];
    all(): {
        position: {
            x: number;
            y: number;
            z: number;
        };
        normal: {
            x: number;
            y: number;
            z: number;
        };
        scale: number;
        yaw: number;
        surfaceId?: string;
    }[];
    clear(): void;
}
