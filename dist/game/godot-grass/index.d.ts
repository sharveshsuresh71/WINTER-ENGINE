export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
export interface GrassOptions {
    count: number;
    area: {
        width: number;
        depth: number;
    };
    seed?: number;
    minScale?: number;
    maxScale?: number;
    maxSlopeDegrees?: number;
    sampleHeight?: (x: number, z: number) => number;
    sampleNormal?: (x: number, z: number) => Vec3;
}
export interface GrassInstance {
    position: Vec3;
    scale: number;
    yaw: number;
}
export declare function generateGrass(o: GrassOptions): GrassInstance[];
export declare function chunkGrass(instances: GrassInstance[], chunkSize: number): Map<string, GrassInstance[]>;
