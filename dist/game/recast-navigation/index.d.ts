export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
export interface NavPolygon {
    id: number;
    center: Vec3;
    vertices: Vec3[];
    neighbors: number[];
    area?: number;
    flags?: number;
}
export interface QueryFilter {
    includeFlags?: number;
    excludeFlags?: number;
    areaCosts?: Record<number, number>;
}
export interface PathResult {
    success: boolean;
    polygonPath: number[];
    points: Vec3[];
    cost: number;
}
export declare class NavMesh {
    private polys;
    addPolygon(p: NavPolygon): void;
    getPolygon(id: number): NavPolygon | undefined;
    polygons(): NavPolygon[];
    nearest(point: Vec3, maxDistance?: number, filter?: QueryFilter): NavPolygon | undefined;
    findPath(start: Vec3, end: Vec3, filter?: QueryFilter): PathResult;
}
export interface TriangleNavOptions {
    maxSlopeDegrees?: number;
    area?: number;
    flags?: number;
}
export declare function buildNavPolygonsFromTriangles(triangles: Vec3[][], options?: TriangleNavOptions): NavPolygon[];
export declare function navMeshFromTriangles(triangles: Vec3[][], options?: TriangleNavOptions): NavMesh;
